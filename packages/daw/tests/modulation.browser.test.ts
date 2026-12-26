import { Clock, Timeline, createSongClock, renderTimeline } from "@audiorective/clock";
import { defineModule, jack, param } from "@audiorective/core";
import { Env, Lfo } from "@audiorective/synth";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  Project,
  Workspace,
  effectDeviceId,
  moduleEffect,
  openWorkspace,
  renderMixRange,
  saveWorkspace,
  type EffectSlot,
  type WorkspaceOptions,
} from "../src";
import { LiveCapture, played, sleep } from "./helpers/live-capture";

const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A stereo gain with a `gain` param from 0 to 4: a track insert whose parameter an edit moves straight into the level. */
const Amp = defineModule({
  type: "amp",
  title: "Amp",
  params: { gain: param.number({ default: 1, min: 0, max: 4, label: "Gain" }) },
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  build: ({ context, signals, jacks }) => {
    const g = new GainNode(context, { gain: 0 });
    signals.gain.connect(g.gain);
    jacks.in.connect(g).connect(jacks.out);
  },
});
const ampEffect = moduleEffect(Amp, { id: "amp" });

const noise = (seconds: number, seed = 7) => {
  let state = seed;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 2 ** 32 - 0.5) * 0.5;
  });
};
const sine = (seconds: number, hz = 220, level = 0.5) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));

const filter: EffectSlot = { id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 };
const options = (extra: Partial<WorkspaceOptions> = {}): WorkspaceOptions => ({ modules: [Lfo, Env], effects: [ampEffect], ...extra });

async function start(setup: (project: Project, trackId: string) => void, clip: Float32Array = noise(3), extra: Partial<WorkspaceOptions> = {}) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("A", "audio");
  project.addAudioClip(track.id, { sampleRate: RATE, channels: [clip, clip] }, 0);
  setup(project, track.id);
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, options(extra));
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  await workspace.flush();
  return { project, track, context, workspace };
}

async function render(workspace: Workspace, from = 0.1, to = 1) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: from, endSeconds: to },
    prerollSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels;
}

/** Plays live and calls `sample` every `every` ms for `ms`. */
async function watch(workspace: Workspace, ms: number, every: number, sample: (seconds: number) => void) {
  await workspace.context.resume();
  await workspace.play();
  const begin = performance.now();
  while (performance.now() - begin < ms) {
    sample((performance.now() - begin) / 1000);
    await sleep(every);
  }
  workspace.stop();
}

describe("the song-clock module", () => {
  test("the Workspace's catalog has it, on the Workspace's own transport", async () => {
    const { workspace } = await start(() => undefined);
    expect(workspace.moduleCatalog.get("song-clock")?.title).toBe("SongClock");
    expect(workspace.moduleCatalog.describe().find((type) => type.type === "song-clock")?.jacks).toHaveProperty("phase");
  });
});

describe("a synth Lfo set to Sync", () => {
  test("stays locked to the song clock's beat across a tempo change", async () => {
    let timeline!: Timeline;
    const buffer = await renderTimeline(
      {
        seconds: 8,
        channels: 2,
        sampleRate: RATE,
        actions: [{ at: 3.05, run: () => timeline.bpm.setValueAtTime(240, 3.05) }],
      },
      async (ctx, tickSource) => {
        timeline = new Timeline({ audioContext: ctx, bpm: 120 });
        const clock = new Clock({ timeline, tickSource });
        const SongClock = createSongClock(clock);
        await Lfo.load(ctx);
        const song = new SongClock(ctx, { id: "song" });
        const lfo = new Lfo(ctx, { id: "lfo", params: { sync: 1, rate: 2, level: 1 } });
        song.jack("x1")!.node.connect(lfo.jack("clock")!.node);
        const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
        song.jack("x1")!.node.connect(merger, 0, 0);
        lfo.jack("sin")!.node.connect(merger, 0, 1);
        merger.connect(ctx.destination);
        clock.start();
      },
    );
    const edges: number[] = [];
    const sin = buffer.getChannelData(1);
    const gate = buffer.getChannelData(0);
    for (let i = 0; i < gate.length; i++) if (gate[i]! > 0.5 && (i === 0 || gate[i - 1]! <= 0.5)) edges.push(i);
    const crossings: number[] = [];
    for (let i = 1; i < sin.length; i++) if (sin[i - 1]! < 0 && sin[i]! >= 0) crossings.push(i);
    // 120 bpm until 3.05 s, 240 bpm after (the clock's pulse rate doubles, and the Lfo keeps its one cycle per beat): beats are 0.5 s then 0.25 s long
    expect(edges.length).toBeGreaterThan(14);
    const beat = (k: number) => Math.round(timeline.beatToTime(k) * RATE);
    edges.forEach((frame, k) => expect(Math.abs(frame - beat(k))).toBeLessThanOrEqual(1));
    // every beat's edge is a rising zero crossing of the Lfo, before and after the change: it never drifts off the beat
    const later = edges.filter((frame) => frame > RATE * 0.1);
    for (const frame of later)
      expect(
        crossings.some((c) => Math.abs(c - frame) <= 2),
        `a crossing at the beat edge ${frame}`,
      ).toBe(true);
    // one cycle per beat once the new tempo is settled (a quarter beat is 62.5 ms): a quarter beat after an edge the sine is at its peak
    const settled = edges.filter((frame) => frame > beat(0) + RATE * 5);
    expect(settled.length).toBeGreaterThan(3);
    for (const frame of settled.slice(0, -1)) expect(sin[frame + Math.round(0.0625 * RATE)]).toBeGreaterThan(0.95);
  });
});

describe("modulation of a track's effects", () => {
  test("a route moves the filter cutoff's heard value while its base stays, and an automation lane on it moves only the base", async () => {
    const { project, track, workspace } = await start((p, id) => {
      p.setTrackEffects(id, [filter]);
      p.addTrackModulator(id, { type: "lfo", id: "wobble", params: { rate: 5, level: 1 } });
      p.addTrackModulationRoute(id, { from: "wobble.sin", to: "lp.frequency", depth: 0.2 });
    });
    expect(workspace.modulationProblems(track.id)).toEqual([]);
    const idle = workspace.effectModulation(track.id, "lp", "frequency")!;
    // not playing: the Lfo is still running, so the heard value may already be off the base; the range is fixed by the depth (0.2 of half the range 20..20000)
    expect(idle.base).toBeCloseTo(1000, 3);
    expect(idle.low).toBeCloseTo(20, 3);
    expect(idle.high).toBeCloseTo(1000 + 0.2 * 9990, 1);
    const heard: number[] = [];
    const bases: number[] = [];
    await watch(workspace, 700, 17, () => {
      const reading = workspace.effectModulation(track.id, "lp", "frequency")!;
      heard.push(reading.heard);
      bases.push(reading.base);
      expect(reading.heard).toBeGreaterThanOrEqual(reading.low - 1e-6);
      expect(reading.heard).toBeLessThanOrEqual(reading.high + 1e-6);
    });
    expect(Math.max(...bases) - Math.min(...bases)).toBeLessThan(1e-6);
    expect(Math.max(...heard) - Math.min(...heard)).toBeGreaterThan(800);
    // the song's value was never written
    expect((project.tracks[0].effects[0] as { frequency: number }).frequency).toBe(1000);
    // no route: heard is the base
    const q = workspace.effectModulation(track.id, "lp", "q")!;
    expect(q.heard).toBe(q.base);
    expect(workspace.effectModulation(track.id, "lp", "enabled")).toBeUndefined();
    expect(workspace.effectModulation(track.id, "ghost", "frequency")).toBeUndefined();

    // a lane on the same parameter moves the base; the route still adds to it and the song's value stays
    project.setParameterAutomation(effectDeviceId(track.id, "lp"), "frequency", [
      { time: 0, value: 500, shape: "linear" },
      { time: 2, value: 4000, shape: "linear" },
    ]);
    await workspace.flush();
    const laneBase: number[] = [];
    const laneHeard: number[] = [];
    await watch(workspace, 900, 17, () => {
      const reading = workspace.effectModulation(track.id, "lp", "frequency")!;
      laneBase.push(reading.base);
      laneHeard.push(reading.heard);
    });
    expect(Math.max(...laneBase) - Math.min(...laneBase)).toBeGreaterThan(300);
    expect(Math.max(...laneHeard.map((value, i) => Math.abs(value - laneBase[i]!)))).toBeGreaterThan(500);
    expect((project.tracks[0].effects[0] as { frequency: number }).frequency).toBe(1000);
    expect(project.tracks[0].modulation.routes).toHaveLength(1);
  });

  test("a route moves a rack-free module insert's parameter, a depth change is heard, and the base is the knob", async () => {
    const { project, track, workspace } = await start((p, id) => {
      p.setTrackEffects(id, [ampEffect.slot({ id: "a1" })]);
      p.addTrackModulator(id, { type: "song-clock", id: "clock" });
      p.addTrackModulationRoute(id, { from: "clock.run", to: "a1.gain", depth: 0.25 });
    }, sine(3));
    const read = () => workspace.effectModulation(track.id, "a1", "gain")!;
    expect(read()).toMatchObject({ base: 1, low: 0.5, high: 1.5 });
    await workspace.context.resume();
    await workspace.play();
    await played(workspace.context, 400);
    // the run gate is 1 while playing: 1 + 0.25 * 2
    expect(read().heard).toBeCloseTo(1.5, 2);
    project.setTrackModulationDepth(track.id, "clock.run", "a1.gain", 0.5);
    await played(workspace.context, 150);
    expect(read().heard).toBeCloseTo(2, 2);
    // the knob writes the base; the route adds on top
    project.setDeviceParameter(effectDeviceId(track.id, "a1"), "gain", 0.5);
    await played(workspace.context, 150);
    expect(read().base).toBeCloseTo(0.5, 3);
    expect(read().heard).toBeCloseTo(1.5, 2);
    workspace.stop();
    await played(workspace.context, 100);
    // stopped: the song clock's run gate is low, so nothing is added
    expect(read().heard).toBeCloseTo(0.5, 2);
  });

  test("a route from a jack that carries voices, an Env's, moves the parameter by their sum", async () => {
    const { track, workspace } = await start((p, id) => {
      p.setTrackEffects(id, [ampEffect.slot({ id: "a1" })]);
      p.addTrackModulator(id, { type: "song-clock", id: "clock" });
      p.addTrackModulator(id, { type: "env", id: "env", params: { attack: 0.001, decay: 0.01, sustain: 1 } });
      p.addTrackModulationRoute(id, { from: "env.env", to: "a1.gain", depth: 0.25 });
    }, sine(3));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    cleanups.push(() => warn.mockRestore());
    expect(workspace.modulationRack(track.id)!.connect({ from: "clock.run", to: "env.gate" })).toEqual({ ok: true });
    await workspace.context.resume();
    await workspace.play();
    await played(workspace.context, 400);
    // the envelope holds 1 while the gate is high: 1 + 0.25 * 2
    expect(workspace.effectModulation(track.id, "a1", "gain")!.heard).toBeCloseTo(1.5, 2);
    workspace.stop();
    const [left] = await render(workspace, 0.5, 1);
    // a sine of 0.5 through a gain of 1.5 instead of 1
    expect(left!.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0)).toBeCloseTo(0.75, 2);
    expect(workspace.modulationProblems()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  test("adding and removing a route while playing makes no click", async () => {
    const { project, track, workspace, context } = await start((p, id) => p.setTrackEffects(id, [ampEffect.slot({ id: "a1" })]), sine(3));
    project.addTrackModulator(track.id, { type: "song-clock", id: "clock" });
    await workspace.flush();
    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output);
    await workspace.play();
    const startTime = workspace.transport.timeline.beatToTime(0);
    await played(workspace.context, (startTime - context.currentTime + 0.5) * 1000);
    project.edit("Route", () => project.addTrackModulationRoute(track.id, { from: "clock.run", to: "a1.gain", depth: 0.25 }));
    await played(workspace.context, 700);
    project.edit("Unroute", () => project.removeTrackModulationRoute(track.id, "clock.run", "a1.gain"));
    await played(workspace.context, 700);
    workspace.stop();
    const { first, data, dropouts } = await capture.stop();
    expect(dropouts.filter((gap) => gap.endFrame > startTime * RATE).length).toBe(0);
    const left = data[0]!;
    // a steady sine has a tiny second difference; a step in the gain at any phase is a spike
    const spike = (x: ArrayLike<number>, from: number, to: number) => {
      let peak = 0;
      for (let i = from + 1; i < to - 1; i++) {
        const d = Math.abs(x[i + 1]! - 2 * x[i]! + x[i - 1]!);
        if (d > peak) {
          peak = d;
        }
      }
      return peak;
    };
    const measured = spike(left, Math.round(startTime * RATE) - first + 4800, left.length - 500);
    // the sine alone has a second difference under 6e-4; the 8 ms fade of a route adds a slope change (a kink, no step) of at most ~1e-2 here, while a step of the same 0.2 swing is 5e-2 and more
    expect(measured).toBeLessThan(2e-2);
    // the same metric sees a step: a gain that jumps by 0.25 at a zero-free phase
    const stepped = Float32Array.from({ length: 4800 }, (_, i) => (i < 2400 ? 1 : 1.25) * 0.4 * Math.sin((2 * Math.PI * 220 * (i + 273)) / RATE));
    expect(spike(stepped, 0, stepped.length)).toBeGreaterThan(5e-2);
    // and the route did sound: the level after the route is higher than before it
    const rms = (x: ArrayLike<number>, a: number, b: number) =>
      Math.sqrt(Array.from({ length: b - a }, (_, i) => x[a + i]! ** 2).reduce((s, v) => s + v, 0) / (b - a));
    const at = Math.round(startTime * RATE) - first;
    const quiet = rms(left, at + Math.round(0.2 * RATE), at + Math.round(0.45 * RATE));
    const loud = rms(left, at + Math.round(0.8 * RATE), at + Math.round(1.1 * RATE));
    expect(loud / quiet).toBeGreaterThan(1.3);
  });

  test("the offline render equals the realtime output with a song-clock route on the filter", async () => {
    const { workspace, context, track } = await start((p, id) => {
      p.setTrackEffects(id, [{ ...filter, frequency: 800 }]);
      p.addTrackModulator(id, { type: "song-clock", id: "clock", params: { division: "4 bars" } });
      p.addTrackModulationRoute(id, { from: "clock.phase", to: "lp.frequency", depth: 1 });
    });
    expect(workspace.modulationProblems(track.id)).toEqual([]);
    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output);
    // Live playback equals the render only when every scheduling window is written in time. While the page is stopped for longer than the
    // look-ahead (150 ms), nothing is scheduled and the filter really differs. The clock counts that as a miss, so play again until a pass
    // has none. A difference in a pass without a miss is a defect and fails below.
    let startTime = 0;
    let missed = Infinity;
    for (let pass = 0; pass < 6 && missed > 0; pass++) {
      const before = workspace.transport.misses.value;
      await workspace.play();
      startTime = workspace.transport.timeline.beatToTime(0);
      await played(workspace.context, (startTime - context.currentTime + 1.4) * 1000);
      missed = workspace.transport.misses.value - before;
      workspace.stop();
    }
    expect(missed, "every pass missed a scheduling window").toBe(0);
    const { first, data } = await capture.stop();
    const offset = Math.round(startTime * RATE) - first;
    const offline = await render(workspace, 0.1, 1.2);
    const from = Math.round(0.1 * RATE);
    let diff = 0;
    let peak = 0;
    let longest = 0;
    let burstStart = 0;
    let lastOff = -Infinity;
    for (let i = 0; i < offline[0].length; i++) {
      peak = Math.max(peak, Math.abs(offline[0]![i]!));
      // a render that starts at 0.1 s begins with an empty filter: its first 50 ms hold the filter's own settling, not the modulation
      if (i < 2400) continue;
      const d = Math.abs(data[0]![offset + from + i]! - offline[0]![i]!);
      diff = Math.max(diff, d);
      if (d <= 1e-5) continue;
      if (i - lastOff > 128) burstStart = i;
      lastOff = i;
      longest = Math.max(longest, i - burstStart + 1);
    }
    console.info(`[modulation offline-vs-live] max |diff| = ${diff.toExponential(3)}, longest ${longest} samples, peak ${peak.toFixed(4)}`);
    expect(peak).toBeGreaterThan(0.05);
    // a ramp that wraps would differ for one sample at the wrap (the live transport starts between samples, the render's on one): a long ramp has none
    // Chromium can hold an AudioParam for a render quantum (128 samples) when the page writes to it at that moment, also without this library.
    // Allow such a blip: two quanta and the filter's ring after them. A phase that is off, or late by 5 ms at the start (612 samples), lasts longer.
    expect(longest).toBeLessThanOrEqual(384);
    expect(diff).toBeLessThanOrEqual(1e-3);
    // and the route is in the render: without it the same song sounds different
    workspace.project.removeTrackModulationRoute(track.id, "clock.phase", "lp.frequency");
    await workspace.flush();
    const plain = await render(workspace, 0.1, 1.2);
    let apart = 0;
    for (let i = 0; i < plain[0].length; i++) apart = Math.max(apart, Math.abs(plain[0]![i]! - offline[0]![i]!));
    expect(apart).toBeGreaterThan(0.01);
  });

  test("a modulator cable that closes a delay-free loop is refused by the modulators' rack, and an unknown type is a problem", async () => {
    const { project, track, workspace } = await start((p, id) => {
      p.addTrackModulator(id, { type: "lfo", id: "a" });
      p.addTrackModulator(id, { type: "lfo", id: "b" });
    });
    const rack = workspace.modulationRack(track.id)!;
    expect(rack.hosted).toBe(true);
    expect(rack.connect({ from: "a.sin", to: "b.rate" })).toEqual({ ok: true });
    expect(project.cells.history.value.undo).toBe("Connect modulators a.sin to b.rate");
    await workspace.flush();
    const loop = rack.check({ from: "b.sin", to: "a.rate" });
    expect(loop).toMatchObject({ ok: false, reason: "delay-free-loop" });
    expect(rack.connect({ from: "b.sin", to: "a.rate" })).toMatchObject({ ok: false, reason: "delay-free-loop" });
    expect(project.tracks[0].modulation.patch.cables).toHaveLength(1);
    expect(rack.add("nope")).toMatchObject({ ok: false, reason: "unknown-type" });
    project.undo();
    expect(project.tracks[0].modulation.patch.cables).toEqual([]);
  });

  test("a modulator of a type the catalog lacks is reported, and its route does not play", async () => {
    const { track, workspace } = await start((p, id) => {
      p.setTrackEffects(id, [filter]);
      p.addTrackModulator(id, { type: "ghost", id: "g" });
      p.addTrackModulationRoute(id, { from: "g.out", to: "lp.frequency" });
    });
    expect(workspace.modulationProblems(track.id)).toEqual([expect.stringContaining('no modulator "g" running')]);
    expect(workspace.effectModulation(track.id, "lp", "frequency")).toMatchObject({ base: 1000, heard: 1000 });
  });

  test("modulation is built again for an offline render, undoes and redoes, and survives save and reopen", async () => {
    const { project, track, workspace } = await start((p, id) => p.setTrackEffects(id, [filter]));
    const rack = workspace.modulationRack(track.id)!;
    expect(rack.add("lfo", { id: "wobble", params: { rate: 3 } })).toEqual({ ok: true, id: "wobble" });
    project.edit("Route", () => project.addTrackModulationRoute(track.id, { from: "wobble.sin", to: "lp.frequency", depth: 0.5 }));
    await workspace.flush();
    expect(workspace.modulationRack(track.id)!.module("wobble")).toBeDefined();
    expect(workspace.effectModulation(track.id, "lp", "frequency")!.high).toBeGreaterThan(5000);
    project.undo();
    await workspace.flush();
    expect(workspace.effectModulation(track.id, "lp", "frequency")!.high).toBeCloseTo(1000, 3);
    project.undo();
    await workspace.flush();
    expect(workspace.modulationRack(track.id)!.module("wobble")).toBeUndefined();
    project.redo();
    project.redo();
    await workspace.flush();
    expect(workspace.modulationRack(track.id)!.module("wobble")).toBeDefined();
    expect(workspace.effectModulation(track.id, "lp", "frequency")!.high).toBeGreaterThan(5000);
    const saved = await saveWorkspace(workspace);
    const reopened = await openWorkspace(new AudioContext({ sampleRate: RATE }), saved, options());
    cleanups.push(() => reopened.dispose());
    await reopened.flush();
    expect(reopened.project.tracks[0].modulation).toEqual(project.tracks[0].modulation);
    expect(reopened.effectModulation(reopened.project.tracks[0].id, "lp", "frequency")!.high).toBeGreaterThan(5000);
  });
});
