import { Clock, ManualTickSource, type MeterChange } from "@audiorective/clock";
import { describe, expect, test } from "vitest";
import { ClipLauncher } from "../src/ClipLauncher";
import { driveOffline } from "./offline";
import { r3, record, SR, tone } from "./helpers";

// 120 bpm, transport beat 0 at 0.1 s: a beat is 0.5 s. 4/4 to beat 8, 3/4 to beat 17, then 6/8 (three quarter beats a bar):
// bar lines at beats 0, 4, 8, 11, 14, 17, 20, 23 (bar numbers 0 to 7).
const SONG: readonly MeterChange[] = [
  { beat: 8, numerator: 3, denominator: 4 },
  { beat: 17, numerator: 6, denominator: 8 },
];
const timeOf = (beat: number) => 0.1 + beat / 2;
const start = (clock: Clock) => () => clock.start(0.1, 0);

function rig(seconds: number, meterChanges: readonly MeterChange[] = SONG) {
  const ctx = new OfflineAudioContext(1, Math.round(seconds * SR), SR);
  const ticks = new ManualTickSource();
  const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, meterChanges });
  return { ctx, ticks, clock };
}

describe("bar-based launches follow the clock's signature changes", () => {
  test('"1m" lands on the next bar line of the map, in each region', async () => {
    const { ctx, ticks, clock } = rig(11.5);
    const launcher = new ClipLauncher(
      { a: [{ buffer: tone(ctx, 200) }], b: [{ buffer: tone(ctx, 300) }], c: [{ buffer: tone(ctx, 400) }] },
      { context: ctx },
    );
    clock.attach(launcher);
    const log = record(launcher, ["started"]);
    const at = (beat: number) => timeOf(beat) + 0.001;
    await driveOffline(
      ctx,
      ticks,
      [
        { at: at(9.2), run: () => launcher.tracks.a!.clips[0]!.launch({ quantize: "1m" }) }, // inside 3/4 bar 8-11: next line 11
        { at: at(14.5), run: () => launcher.tracks.b!.clips[0]!.launch({ quantize: "1m" }) }, // inside the last 3/4 bar: next line 17
        { at: at(18.2), run: () => launcher.tracks.c!.clips[0]!.launch({ quantize: "1m" }) }, // inside 6/8 bar 17-20: next line 20
      ],
      start(clock),
    );
    expect(log.map((e) => [e.track, r3(e.when)])).toEqual([
      ["a", r3(timeOf(11))],
      ["b", r3(timeOf(17))],
      ["c", r3(timeOf(20))],
    ]);
    launcher.dispose();
  });

  test('"2m" lands on a bar whose number is a multiple of two', async () => {
    const { ctx, ticks, clock } = rig(9);
    const launcher = new ClipLauncher({ a: [{ buffer: tone(ctx, 200) }] }, { context: ctx });
    clock.attach(launcher);
    const log = record(launcher, ["started"]);
    // beat 9.2 is bar 2 (8-11); the next even bar line is bar 4 at beat 14, not beat 12 as fixed 3/4 or 4/4 arithmetic would give
    await driveOffline(ctx, ticks, [{ at: timeOf(9.2), run: () => launcher.tracks.a!.clips[0]!.launch({ quantize: "2m" }) }], start(clock));
    expect(r3(log[0]!.when)).toBe(r3(timeOf(14)));
    launcher.dispose();
  });

  test("a length in bars is resolved where the clip starts", async () => {
    const { ctx, ticks, clock } = rig(11.5);
    const spec = (base: number, length: "1m" | "2m") => [{ buffer: tone(ctx, base), length }];
    const launcher = new ClipLauncher(
      { a: spec(200, "1m"), b: spec(300, "1m"), c: spec(400, "1m"), d: spec(500, "1m"), e: spec(600, "2m") },
      { context: ctx },
    );
    clock.attach(launcher);
    const log = record(launcher, ["started", "ended"]);
    const go = (track: string, beat: number) => ({ at: 0.2, run: () => launcher.tracks[track]!.clips[0]!.launch({ at: beat }) });
    await driveOffline(ctx, ticks, [go("a", 4), go("b", 8), go("c", 14), go("d", 17), go("e", 4)], start(clock));
    const ended = Object.fromEntries(log.filter((e) => e.type === "ended").map((e) => [e.track, r3(e.when)]));
    expect(ended).toEqual({
      a: r3(timeOf(8)), // 4/4: four beats
      b: r3(timeOf(11)), // 3/4: three beats
      c: r3(timeOf(17)), // 3/4
      d: r3(timeOf(20)), // 6/8: three quarter beats
      e: r3(timeOf(11)), // two bars from beat 4: a 4/4 bar and a 3/4 bar
    });
    launcher.dispose();
  });

  test("a meter edit while playing moves the next bar line without a restart", async () => {
    const { ctx, ticks, clock } = rig(5, []);
    const launcher = new ClipLauncher({ a: [{ buffer: tone(ctx, 200) }], b: [{ buffer: tone(ctx, 300) }] }, { context: ctx });
    clock.attach(launcher);
    const log = record(launcher, ["started"]);
    await driveOffline(
      ctx,
      ticks,
      [
        { at: timeOf(1), run: () => launcher.tracks.a!.clips[0]!.launch({ quantize: "1m" }) }, // 4/4: beat 4
        { at: timeOf(3.8), run: () => (clock.meterChanges.value = [{ beat: 6, numerator: 3, denominator: 4 }]) }, // bar 1 is cut at 6
        { at: timeOf(5.2), run: () => launcher.tracks.b!.clips[0]!.launch({ quantize: "1m" }) }, // next line 6, not 8
      ],
      start(clock),
    );
    expect(log.map((e) => [e.track, r3(e.when)])).toEqual([
      ["a", r3(timeOf(4))],
      ["b", r3(timeOf(6))],
    ]);
    expect(clock.state.value).toBe("playing");
    launcher.dispose();
  });

  test("a clock with one signature quantizes exactly as before", async () => {
    const { ctx, ticks, clock } = rig(6, []);
    clock.meter.value = [3, 4];
    const launcher = new ClipLauncher({ a: [{ buffer: tone(ctx, 200) }], b: [{ buffer: tone(ctx, 300) }] }, { context: ctx });
    clock.attach(launcher);
    const log = record(launcher, ["started"]);
    await driveOffline(
      ctx,
      ticks,
      [
        { at: timeOf(0.5), run: () => launcher.tracks.a!.clips[0]!.launch({ quantize: "1m" }) },
        { at: timeOf(3.5), run: () => launcher.tracks.b!.clips[0]!.launch({ quantize: "2m" }) },
      ],
      start(clock),
    );
    expect(log.map((e) => [e.track, r3(e.when)])).toEqual([
      ["a", r3(timeOf(3))],
      ["b", r3(timeOf(6))],
    ]);
    launcher.dispose();
  });
});

describe("a queued launch follows a meter edit", () => {
  const queuedThenEdit = async (editAtBeat: number, edit: readonly MeterChange[], seconds: number) => {
    const { ctx, ticks, clock } = rig(seconds);
    const launcher = new ClipLauncher({ a: [{ buffer: tone(ctx, 200) }] }, { context: ctx });
    clock.attach(launcher);
    const log = record(launcher, ["started", "queued"]);
    await driveOffline(
      ctx,
      ticks,
      [
        // beat 9.2 is inside the 3/4 bar 8-11: the launch waits for the line at 11
        { at: timeOf(9.2), run: () => launcher.tracks.a!.clips[0]!.launch({ quantize: "1m" }) },
        { at: timeOf(editAtBeat), run: () => (clock.meterChanges.value = edit) },
      ],
      start(clock),
    );
    launcher.dispose();
    return log;
  };

  test("a later bar line takes the waiting launch with it", async () => {
    // 4/4 throughout: the bar lines are 4, 8, 12; from beat 9.2 the next one is 12
    const log = await queuedThenEdit(9.6, [], 7);
    expect(log.filter((e) => e.type === "queued").map((e) => r3(e.when))).toEqual([r3(timeOf(11)), r3(timeOf(12))]);
    expect(log.filter((e) => e.type === "started").map((e) => r3(e.when))).toEqual([r3(timeOf(12))]);
  });

  test("a bar line already behind the playhead moves to the next one after now", async () => {
    // 2/4 from beat 8: lines 8, 10, 12. The line after 9.2 is 10, but the edit comes at beat 10.4: the launch fires at 12
    const log = await queuedThenEdit(10.4, [{ beat: 8, numerator: 2, denominator: 4 }], 7);
    expect(log.filter((e) => e.type === "started").map((e) => r3(e.when))).toEqual([r3(timeOf(12))]);
  });

  test("an unrelated edit leaves the boundary alone", async () => {
    const log = await queuedThenEdit(9.6, [...SONG, { beat: 30, numerator: 4, denominator: 4 }], 7);
    expect(log.filter((e) => e.type === "started").map((e) => r3(e.when))).toEqual([r3(timeOf(11))]);
    expect(log.filter((e) => e.type === "queued")).toHaveLength(1);
  });
});
