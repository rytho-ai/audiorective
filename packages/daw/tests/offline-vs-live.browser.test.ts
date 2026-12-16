/**
 * Gate G1.1: the offline render and the realtime output of the same project are the same audio.
 *
 * Each case plays the Workspace live on a 48 kHz AudioContext, captures its output sample-accurately (`helpers/live-capture.ts`), and renders the same range
 * with `renderMixRange` (or `renderSession` for scenes). The live stream is aligned by the context frame of beat 0 (`timeline.beatToTime(0)`), then the
 * largest absolute sample difference is measured.
 */
import type { SoundFactory } from "@audiorective/core";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, renderMixRange, renderSession, sessionFor, type WorkspaceOptions } from "../src";
import { LiveCapture, sleep } from "./helpers/live-capture";
import { CLICK_BEAT, SRC_BPM, detectClicks, matchClicks } from "./helpers/warp-clicks";
import { addWarped } from "./helpers/warp-run";
import { fillSession } from "./session-slots";

const RATE = 48_000;
const TARGET = 1e-6;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A sine with a 5 ms attack and an exponential decay, at a pitch-dependent frequency. */
const tone: SoundFactory = (context, hit) => {
  const osc = new OscillatorNode(context, { frequency: 220 * 2 ** ((hit.pitch - 57) / 12) });
  const env = new GainNode(context, { gain: 0 });
  env.gain.setValueAtTime(0, hit.when);
  env.gain.linearRampToValueAtTime(0.3 * hit.velocity, hit.when + 0.005);
  env.gain.exponentialRampToValueAtTime(0.001, hit.when + 0.4);
  osc.connect(env);
  return { output: env, sources: [osc], duration: 0.4 };
};

const noise = (seconds: number, seed = 7) => {
  let state = seed;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 2 ** 32 - 0.5) * 0.5;
  });
};

type Result = { diff: number; peak: number; alignment: number; dropouts: number };

/** Play `project` live for `seconds`, capture the master, and return it from the frame of beat 0. */
async function live(project: Project, options: WorkspaceOptions, seconds: number, prepare?: (workspace: Workspace) => void) {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet, ...options });
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
  });
  expect(workspace.cells.warnings.value).toEqual([]);
  await context.resume();
  const capture = await LiveCapture.on(context, workspace.output);
  prepare?.(workspace);
  await workspace.play();
  const startTime = workspace.transport.timeline.beatToTime(0);
  await sleep((startTime - context.currentTime + seconds + 0.2) * 1000);
  workspace.stop();
  const { first, data, dropouts } = await capture.stop();
  const start = Math.round(startTime * RATE);
  // The warm-up before beat 0 can drop a quantum or two (the context starts while the graph is built); only a gap inside the compared range counts.
  const inRange = dropouts.filter((gap) => gap.endFrame > start);
  const offset = start - first;
  expect(offset).toBeGreaterThanOrEqual(0);
  const frames = Math.round(seconds * RATE);
  expect(data[0]!.length).toBeGreaterThanOrEqual(offset + frames);
  return {
    workspace,
    data: data.map((x) => x.subarray(offset, offset + frames)),
    alignment: startTime * RATE - start,
    dropouts: inRange.length,
    gaps: inRange.map((g) => `${g.startFrame - start}..${g.endFrame - start}`),
  };
}

const compare = (
  a: readonly ArrayLike<number>[],
  b: readonly ArrayLike<number>[],
  skip = 0,
): { diff: number; peak: number; at: number; over: number; first: number; last: number } => {
  let over = 0;
  let first = -1;
  let last = -1;
  let diff = 0;
  let peak = 0;
  let at = 0;
  for (let c = 0; c < a.length; c++)
    for (let i = skip; i < Math.min(a[c]!.length, b[c]!.length); i++) {
      peak = Math.max(peak, Math.abs(b[c]![i]!));
      const d = Math.abs(a[c]![i]! - b[c]![i]!);
      if (d > TARGET) {
        over++;
        if (first < 0) first = i;
        last = i;
      }
      if (d > diff) {
        diff = d;
        at = i;
      }
    }
  return { diff, peak, at, over, first, last };
};

const report = (name: string, result: Result & { at: number; over: number; first: number; last: number }) =>
  console.info(
    `[offline-vs-live ${name}] max |diff| = ${result.diff.toExponential(3)} at frame ${result.at}, peak ${result.peak.toFixed(4)}, ` +
      `start alignment ${result.alignment.toFixed(4)} frame, samples over ${TARGET}: ${result.over} (frames ${result.first}..${result.last}), dropouts ${result.dropouts} ${JSON.stringify((result as { gaps?: string[] }).gaps ?? [])}`,
  );

const midiTrackOptions = (project: Project): WorkspaceOptions => ({
  instruments: Object.fromEntries(project.tracks.filter((t) => t.kind === "midi").map((t) => [t.id, { sound: tone }])),
});

async function offline(workspace: Workspace, seconds: number) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0, endSeconds: seconds },
    prerollSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels;
}

describe("offline render equals the realtime output", () => {
  test("audio clips only", async () => {
    const project = new Project({ bpm: 120 });
    const a = project.addTrack("A", "audio", { volume: 0.8, pan: -0.4 });
    const b = project.addTrack("B", "audio", { volume: 0.6, pan: 0.5 });
    project.addAudioClip(a.id, { sampleRate: RATE, channels: [noise(1.2, 1), noise(1.2, 2)] }, 0);
    project.addAudioClip(b.id, { sampleRate: RATE, channels: [noise(1.5, 3)] }, 0.7);
    project.addAudioClip(a.id, { sampleRate: RATE, channels: [noise(0.6, 4)] }, 2.0);
    cleanups.push(() => project.dispose());
    const seconds = 3;
    const run = await live(project, {}, seconds);
    const rendered = await offline(run.workspace, seconds);
    const result = { ...compare(run.data, rendered), alignment: run.alignment, dropouts: run.dropouts, gaps: run.gaps };
    report("audio clips", result);
    expect(result.peak).toBeGreaterThan(0.1);
    expect(result.dropouts).toBe(0);
    expect(result.diff).toBeLessThanOrEqual(TARGET);
  }, 60_000);

  test("MIDI through an instrument", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi", { volume: 0.9, pan: 0.2 });
    project.addMidiClip(
      track.id,
      { duration: 8, notes: [0, 1, 2.5, 3, 4, 6].map((start, i) => ({ pitch: 57 + i * 2, velocity: 0.7 + i * 0.05, start, duration: 0.5 })) },
      0,
    );
    cleanups.push(() => project.dispose());
    const seconds = 4;
    const run = await live(project, midiTrackOptions(project), seconds);
    const rendered = await offline(run.workspace, seconds);
    const result = { ...compare(run.data, rendered), alignment: run.alignment, dropouts: run.dropouts, gaps: run.gaps };
    report("MIDI instrument", result);
    expect(result.peak).toBeGreaterThan(0.05);
    expect(result.dropouts).toBe(0);
    expect(result.diff).toBeLessThanOrEqual(TARGET);
  }, 60_000);

  test("filter and delay on a track with a send to an effect bus", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("FX", "audio", { volume: 0.7 });
    const bus = project.addTrack("Echo", "bus", { busRole: "effect", volume: 0.9 });
    project.addAudioClip(track.id, { sampleRate: RATE, channels: [noise(0.5, 9), noise(0.5, 10)] }, 0.2);
    project.setTrackEffects(track.id, [
      { id: "f", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1800, q: 2 },
      { id: "d", type: "delay", enabled: true, wet: 0.4, delayTime: 0.21, feedback: 0.35 },
    ]);
    project.setTrackEffects(bus.id, [{ id: "d2", type: "delay", enabled: true, wet: 1, delayTime: 0.33, feedback: 0.3 }]);
    project.setTrackRouting(track.id, { outputBusId: null, sends: [{ busId: bus.id, gain: 0.5 }] });
    cleanups.push(() => project.dispose());
    const seconds = 3;
    const run = await live(project, {}, seconds);
    const rendered = await offline(run.workspace, seconds);
    const result = { ...compare(run.data, rendered), alignment: run.alignment, dropouts: run.dropouts, gaps: run.gaps };
    report("effects and send", result);
    expect(result.peak).toBeGreaterThan(0.05);
    expect(result.dropouts).toBe(0);
    expect(result.diff).toBeLessThanOrEqual(TARGET);
  }, 60_000);

  test.each([
    ["MIDI clips", true, false],
    ["an audio clip", false, true],
    ["MIDI and audio clips", true, true],
  ])(
    "Session scenes with %s: live playChain equals renderSession",
    async (name, withMidi, withAudio) => {
      const project = new Project({ bpm: 120 });
      const keys = project.addTrack("Keys", "midi");
      const loop = project.addTrack("Loop", "audio", { volume: 0.5 });
      if (withMidi)
        fillSession(project, keys.id, [
          { duration: 4, notes: [0, 1, 2, 3].map((start, i) => ({ pitch: 57 + i, velocity: 0.8, start, duration: 0.4 })) },
          { duration: 4, notes: [0, 2].map((start, i) => ({ pitch: 64 + i, velocity: 0.9, start, duration: 1 })) },
        ]);
      if (withAudio) fillSession(project, loop.id, [{ sampleRate: RATE, channels: [noise(2, 5)] }, null]);
      if (!withMidi) sessionFor(project).addScene();
      const [a, b] = sessionFor(project).scenes.map((scene) => scene.id) as [string, string];
      cleanups.push(() => project.dispose());
      const seconds = 4;
      const run = await live(project, { ...midiTrackOptions(project), arrangement: false }, seconds, (workspace) =>
        workspace.cells.session.value.playChain([0, 1]),
      );
      const rendered = await renderSession(run.workspace, { scenes: [a, b], tailSeconds: 0 });
      if (rendered.status !== "rendered") throw new Error(rendered.status);
      const result = { ...compare(run.data, rendered.audio.channels), alignment: run.alignment, dropouts: run.dropouts, gaps: run.gaps };
      report(`session scenes, ${name}`, result);
      expect(result.peak).toBeGreaterThan(0.05);
      expect(result.dropouts).toBe(0);
      // Session MIDI notes reach the instrument through the same MIDI bytes as the Arrangement, so live and rendered levels agree. Before, live Session passed the raw
      // velocity (0.8) where the render used its MIDI byte (round(0.8 * 127) / 127 = 0.8031): a 0.4% level difference, 7.6e-4 on a 0.19 peak, not a timing offset.
      expect(result.diff).toBeLessThanOrEqual(TARGET);
    },
    60_000,
  );

  test("a Session clip with a sustain pedal and a pitch bend: live equals renderSession", async () => {
    const project = new Project({ bpm: 120 });
    const keys = project.addTrack("Keys", "midi", { volume: 0.9 });
    // Short notes: the pedal decides how long they ring (the sampler holds a note-off while CC64 is down). The pedal is still down at the end of the first pass, so
    // each pass releases it at the wrap. The bend and the mod wheel go to the device too, though a sampler does not respond to them.
    fillSession(project, keys.id, [
      {
        duration: 4,
        notes: [0, 1, 3].map((start, i) => ({ pitch: 57 + i * 3, velocity: 0.8, start, duration: 0.1 })),
        events: [
          { time: 0.5, data: Uint8Array.of(0xb0, 64, 127) },
          { time: 0.75, data: Uint8Array.of(0xb0, 1, 40) },
          { time: 1.5, data: Uint8Array.of(0xe0, 0, 96) },
          { time: 2.5, data: Uint8Array.of(0xb0, 64, 0) },
          { time: 3.25, data: Uint8Array.of(0xb0, 64, 127) },
        ],
      },
    ]);
    const [a] = sessionFor(project).scenes.map((scene) => scene.id) as [string];
    cleanups.push(() => project.dispose());
    const seconds = 3.5;
    const run = await live(project, { ...midiTrackOptions(project), arrangement: false }, seconds, (workspace) =>
      workspace.cells.session.value.launchScene(0),
    );
    const rendered = await renderSession(run.workspace, { scenes: [a, a], tailSeconds: 0 });
    if (rendered.status !== "rendered") throw new Error(rendered.status);
    const result = { ...compare(run.data, rendered.audio.channels), alignment: run.alignment, dropouts: run.dropouts, gaps: run.gaps };
    report("session pedal and bend", result);
    expect(result.peak).toBeGreaterThan(0.05);
    expect(result.dropouts).toBe(0);
    expect(result.diff).toBeLessThanOrEqual(TARGET);
  }, 60_000);
});

/**
 * Warped clips: the render follows the beat grid exactly as playback does. Two bars are held to the grid and to each other, since a stretcher's phase differs between
 * runs by a fraction of a millisecond: each of live and offline lands within 5 ms of the beat with none missing, the mean live minus offline onset difference is within 0.5 ms
 * (the largest single difference is reported), and the level of sustained material is within 0.5 dB.
 */
describe("a warped clip renders as it plays", () => {
  type Scenario = { name: string; project: Project; options?: WorkspaceOptions; seconds: number; beats: number[]; from?: number };
  const clicksOf = (first: number, last: number) => Array.from({ length: last - first }, (_, k) => first + k + CLICK_BEAT);
  const mean = (values: readonly number[]) => values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length);

  async function parity({ name, project, options = {}, seconds, beats, from = 0 }: Scenario) {
    cleanups.push(() => project.dispose());
    const run = await live(project, options, seconds);
    const map = project.tempoMap;
    // The same range as the capture, or its end when the render starts later.
    const rendered = await renderMixRange(run.workspace, {
      expectedVersion: run.workspace.project.cells.version.value,
      range: { startSeconds: from, endSeconds: seconds },
      prerollSeconds: 0,
    });
    if (rendered.status !== "rendered") throw new Error(rendered.status);
    const grid = beats.map((beat) => map.beatToSeconds(beat)).filter((t) => t > from + 0.05 && t < seconds - 0.2);
    // Only what sounds while the grid is checked counts, so a burst cut off by the end of the capture is not an extra.
    const inGrid = <T extends { t: number }>(clicks: T[]) => clicks.filter((click) => click.t > grid[0]! - 0.08 && click.t < grid.at(-1)! + 0.08);
    const heardLive = inGrid(detectClicks(run.data[0]!, 0));
    const heardOffline = inGrid(detectClicks(rendered.audio.channels[0]!, 0).map((click) => ({ ...click, t: click.t + from })));
    const live_ = matchClicks(grid, heardLive);
    const offline_ = matchClicks(grid, heardOffline);
    const pairs = grid.map((_, i) => [live_.matches[i]!, offline_.matches[i]!] as const).filter(([a, b]) => a.error !== null && b.error !== null);
    const difference = pairs.map(([a, b]) => a.error! - b.error!);
    const max = (matches: typeof live_.matches) => Math.max(...matches.filter((m) => m.error !== null).map((m) => Math.abs(m.error!)));
    const result = {
      onsets: grid.length,
      liveMax: max(live_.matches),
      offlineMax: max(offline_.matches),
      liveMissing: live_.matches.filter((m) => m.error === null).length,
      offlineMissing: offline_.matches.filter((m) => m.error === null).length,
      extras: live_.extras + offline_.extras,
      meanDifference: mean(difference),
      maxDifference: Math.max(...difference.map(Math.abs)),
    };
    console.info(
      `[offline-vs-live warped ${name}] ${result.onsets} onsets: live max |error| ${result.liveMax.toFixed(2)} ms, offline ${result.offlineMax.toFixed(2)} ms; missing live ${result.liveMissing} / offline ${result.offlineMissing}, extra ${result.extras}; ` +
        `live minus offline: mean ${result.meanDifference.toFixed(3)} ms, largest ${result.maxDifference.toFixed(2)} ms`,
    );
    expect(result.onsets).toBeGreaterThan(8);
    expect(result.liveMax).toBeLessThanOrEqual(5);
    expect(result.offlineMax).toBeLessThanOrEqual(5);
    expect(result.liveMissing).toBe(0);
    expect(result.offlineMissing).toBe(0);
    expect(result.extras).toBe(0);
    expect(Math.abs(result.meanDifference)).toBeLessThanOrEqual(0.5);
    return { ...result, warnings: rendered.warningEntries.map((entry) => entry.code) };
  }

  test.each([
    ["stretch", "stretch"],
    ["repitch", "repitch"],
  ] as const)(
    "%s, with a tempo step",
    async (name, mode) => {
      const project = new Project({ bpm: 120 });
      project.setTempoChanges([{ beat: 12, bpm: 150 }]);
      const track = project.addTrack("Clicks", "audio");
      addWarped(project, track.id, 4, 0, mode);
      await parity({ name: `${name} with a tempo step`, project, seconds: 11, beats: clicksOf(0, 32) });
    },
    60_000,
  );

  test("a clip that starts mid-song", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 3, 12);
    await parity({ name: "stretch, starts at beat 12", project, seconds: 11, beats: clicksOf(12, 36) });
  }, 60_000);

  test("a clip that starts mid-song, rendered from the middle of the clip", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 3, 4);
    await parity({ name: "stretch, rendered from second 5", project, seconds: 11, from: 5, beats: clicksOf(4, 28) });
  }, 60_000);

  test("a loop of the clip", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    const clip = addWarped(project, track.id, 1);
    project.setClipLoop(clip.id, { startBeat: 2, endBeat: 6 });
    project.resizeClip(clip.id, { end: 24 });
    // The loop repeats beats 2 to 6 (clicks at 2.25, 3.25, 4.25, 5.25) over the clip's 24 beats.
    const beats = [0.25, 1.25, ...Array.from({ length: 5 }, (_, pass) => [2, 3, 4, 5].map((k) => 2 + pass * 4 + (k - 2) + CLICK_BEAT)).flat()].filter(
      (beat) => beat < 24,
    );
    await parity({ name: "stretch, clip loop 2 to 6", project, seconds: 11, beats });
  }, 60_000);

  test("without Signalsmith both play by repitch", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 3, 4);
    const result = await parity({ name: "no engine", project, options: { warpStretch: false }, seconds: 10, beats: clicksOf(4, 28) });
    // Repitch plays the same samples in both, and the render says so once.
    expect(result.maxDifference).toBeLessThan(0.01);
    expect(result.warnings.filter((code) => code === "warp.stretch-unavailable")).toHaveLength(1);
  }, 60_000);

  test("the level of sustained material", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Texture", "audio");
    // Slowly modulated noise and two tones: a level that moves, unlike a pure tone, so a stretcher that smeared it would show.
    const seconds = (24 * 60) / SRC_BPM;
    const noiseSource = noise(seconds, 11);
    const source = Float32Array.from(noiseSource, (n, i) => {
      const t = i / RATE;
      return (
        (0.35 + 0.3 * Math.sin(2 * Math.PI * 0.7 * t)) * (0.5 * Math.sin(2 * Math.PI * 300 * t) + 0.3 * Math.sin(2 * Math.PI * 1100 * t) + 0.4 * n)
      );
    });
    project.addAudioClip(track.id, { sampleRate: RATE, channels: [source] }, 4, {
      warp: {
        mode: "stretch",
        markers: [
          { source: 0, beat: 0 },
          { source: seconds, beat: 24 },
        ],
      },
    });
    project.setTempoChanges([{ beat: 16, bpm: 140 }]);
    cleanups.push(() => project.dispose());
    const length = 10;
    const run = await live(project, {}, length);
    const rendered = await offline(run.workspace, length);
    const level = (x: ArrayLike<number>, from: number, to: number) => {
      let sum = 0;
      for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) sum += x[i]! ** 2;
      return Math.sqrt(sum / Math.round((to - from) * RATE));
    };
    // 1 s windows from a second after the clip starts (beat 4 is 2 s in) to a second before it ends.
    const diffs = [3.5, 4.5, 5.5, 6.5, 7.5].map((from) => 20 * Math.log10(level(rendered[0]!, from, from + 1) / level(run.data[0]!, from, from + 1)));
    console.info(`[offline-vs-live warped sustained] offline minus live level per 1 s window: ${diffs.map((d) => d.toFixed(3)).join(" ")} dB`);
    expect(level(run.data[0]!, 3.5, 4.5)).toBeGreaterThan(0.05);
    expect(Math.max(...diffs.map(Math.abs))).toBeLessThanOrEqual(0.5);
  }, 60_000);
});
