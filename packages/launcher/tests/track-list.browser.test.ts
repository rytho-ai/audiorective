import { effect } from "@audiorective/core";
import { describe, expect, test } from "vitest";
import { ClipLauncher } from "../src/ClipLauncher";
import { driveOffline } from "./offline";
import { freq, onset, r3, record, rig, rms, tone } from "./helpers";

// 120 bpm, transport beat 0 at 0.1 s: a beat is 0.5 s, a bar 2 s.
const start = (clock: { start(when?: number, offsetBeats?: number): void }) => () => clock.start(0.1, 0);

/** Track `a` loops from the first bar; `change` runs at 2.7 s, in the middle of a bar. Track `a` alone plays into the left channel. */
async function play(change?: (launcher: ClipLauncher, side: AudioNode, ctx: OfflineAudioContext) => void) {
  const { ctx, ticks, clock } = rig(8, 2);
  const sides = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  sides.connect(ctx.destination);
  const right = new GainNode(ctx);
  right.connect(sides, 0, 1);
  const launcher = new ClipLauncher({ a: [{ buffer: tone(ctx, 200), loop: true }], b: [{ buffer: tone(ctx, 300), loop: true }] }, { context: ctx });
  launcher.tracks.a!.connect(sides, 0, 0);
  launcher.tracks.b!.connect(right);
  clock.attach(launcher);
  const log = record(launcher, ["started", "ended"]);
  const steps = [{ at: 0.05, run: () => launcher.launchScene(0) }];
  if (change) steps.push({ at: 2.7, run: () => change(launcher, right, ctx) });
  const out = await driveOffline(ctx, ticks, steps, start(clock));
  return { out, left: out.getChannelData(0).slice(), log, launcher };
}

describe("addTrack and removeTrack", () => {
  test("a track added while others play leaves their sound the same sample for sample and launches on the next bar", async () => {
    const before = await play();
    const after = await play((launcher, side, ctx) => {
      const added = launcher.addTrack("c", [{ buffer: tone(ctx, 500), loop: true }]);
      added.connect(side);
      added.clips[0]!.launch();
    });
    expect(after.left).toEqual(before.left);
    expect(after.log.filter((e) => e.track !== "c")).toEqual(before.log);
    // 2.7 s is inside bar 2 (2.1 to 4.1 s): the new clip waits for bar 3.
    expect(after.log.filter((e) => e.track === "c").map((e) => [e.type, r3(e.when)])).toEqual([["started", 4.1]]);
    expect(after.launcher.playing.value.map((clip) => clip.track.name)).toEqual(["a", "b", "c"]);
    before.launcher.dispose();
    after.launcher.dispose();
  });

  test("a removed track falls silent at once and the others play on unchanged", async () => {
    const before = await play();
    const after = await play((launcher) => {
      expect(launcher.removeTrack("b")).toBe(true);
      expect(launcher.removeTrack("b")).toBe(false);
    });
    expect(after.left).toEqual(before.left);
    const right = after.out.getChannelData(1);
    expect(rms({ ...after.out, getChannelData: () => right, sampleRate: after.out.sampleRate } as unknown as AudioBuffer, 0.2, 2.6)).toBeGreaterThan(
      0.05,
    );
    expect(right.slice(Math.round(2.75 * after.out.sampleRate)).every((v) => v === 0)).toBe(true);
    expect(after.log.filter((e) => e.type === "ended").map((e) => e.track)).toEqual(["b"]);
    expect(Object.keys(after.launcher.tracks)).toEqual(["a"]);
    expect(after.launcher.playing.value.map((clip) => clip.track.name)).toEqual(["a"]);
    before.launcher.dispose();
    after.launcher.dispose();
  });

  test("a waiting launch goes with its track", async () => {
    const { ctx, ticks, clock } = rig(5);
    const launcher = new ClipLauncher({ a: [{ buffer: tone(ctx, 200), loop: true }] }, { context: ctx });
    clock.attach(launcher);
    const log = record(launcher, ["started", "cancelled"]);
    await driveOffline(
      ctx,
      ticks,
      [
        { at: 0.5, run: () => launcher.tracks.a!.clips[0]!.launch() },
        { at: 0.8, run: () => launcher.removeTrack("a") },
      ],
      start(clock),
    );
    expect(log.map((e) => e.type)).toEqual(["cancelled"]);
    expect(launcher.queued.value).toEqual([]);
    launcher.dispose();
  });

  test("missing slots are empty, extra clips add scenes, and later scene edits reach the new track", () => {
    const { ctx } = rig(1);
    const launcher = new ClipLauncher({ a: [null, null] }, { context: ctx });
    expect(launcher.addTrack("b").clips).toEqual([null, null]);
    const wide = launcher.addTrack("c", [null, null, { buffer: tone(ctx, 200) }]);
    expect(launcher.scenes).toHaveLength(3);
    expect(launcher.tracks.a!.clips).toHaveLength(3);
    expect(wide.clips[2]!.index).toBe(2);
    launcher.removeScene(0);
    expect(wide.clips.map((clip) => clip?.index ?? null)).toEqual([null, 1]);
    launcher.dispose();
  });

  test("a taken name throws and changes nothing; a bad clip leaves the track out", () => {
    const { ctx } = rig(1);
    const launcher = new ClipLauncher({ a: [null] }, { context: ctx });
    const tracks = launcher.tracks;
    expect(() => launcher.addTrack("a")).toThrow('addTrack: the launcher already has a track "a".');
    expect(() => launcher.addTrack("b", [{ buffer: tone(ctx, 200), chance: 2 }])).toThrow("chance");
    expect(launcher.tracks).toBe(tracks);
    launcher.dispose();
  });

  test("`tracks`, `playing` and `queued` are tracked reads of the track list, and the commands subscribe nobody", () => {
    const { ctx } = rig(1);
    const launcher = new ClipLauncher({ a: [null] }, { context: ctx });
    const seen: string[][] = [];
    let runs = 0;
    const stopNames = effect(() => void seen.push(Object.keys(launcher.tracks)));
    const stopCommand = effect(() => {
      runs++;
      if (runs === 1) launcher.addTrack("b", [{ buffer: tone(ctx, 200) }]);
    });
    launcher.addTrack("c");
    launcher.removeTrack("a");
    expect(seen).toEqual([["a"], ["a", "b"], ["a", "b", "c"], ["b", "c"]]);
    expect(runs).toBe(1);
    const queued: Array<string | null> = [];
    const stopQueued = effect(() => void queued.push(launcher.queued.value.map((change) => change.track.name).join() || null));
    launcher.tracks.b!.clips[0]!.launch();
    launcher.removeTrack("b");
    expect(queued).toEqual([null, "b", null]);
    stopQueued();
    stopNames();
    stopCommand();
    launcher.dispose();
  });
});

test("the helpers used above see the added clip's own tone", async () => {
  const { ctx, ticks, clock } = rig(5);
  const launcher = new ClipLauncher({}, { context: ctx });
  clock.attach(launcher);
  const out = await driveOffline(
    ctx,
    ticks,
    [{ at: 0.5, run: () => void launcher.addTrack("only", [{ buffer: tone(ctx, 500), loop: true }]).clips[0]!.launch() }],
    start(clock),
  );
  expect(r3(onset(out))).toBeCloseTo(2.1, 2);
  expect(freq(out, 2.15, 2.55)).toBeCloseTo(500, -1);
  launcher.dispose();
});
