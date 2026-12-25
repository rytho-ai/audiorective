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
import { LiveCapture, played } from "./helpers/live-capture";
import { SRC_BPM, detectClicks, matchClicks } from "./helpers/warp-clicks";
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
  await played(context, (startTime - context.currentTime + seconds + 0.2) * 1000);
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
 * A warped clip renders as it plays. One scenario holds what a render has to get right: a clip that starts mid-song, a clip loop, a tempo step, and a second, sustained warped clip
 * (slowly modulated tones) for the level. It is played live and rendered, and the bar is: each of live and offline within 5 ms of the grid with no onset missing, the mean live
 * minus offline onset difference within 0.5 ms (a stretcher's phase moves a click by up to about 2 ms between two runs, so the largest single difference is only reported), and
 * the level of the sustained material within 0.5 dB. A failure names the scenario and the time of the onset.
 */
test("a warped clip renders as it plays: a mid-song start, a clip loop, a tempo step and a sustained level", async () => {
  const project = new Project({ bpm: 120 });
  project.setTempoChanges([{ beat: 12, bpm: 150 }]);
  const clicks = project.addTrack("Clicks", "audio");
  const texture = project.addTrack("Texture", "audio");
  // One loop of the clip from beat 4, its beats 6 to 10 repeating until beat 20: a click on every beat from 4.25 to 19.25.
  const clip = addWarped(project, clicks.id, 1, 4);
  project.setClipLoop(clip.id, { startBeat: 6, endBeat: 10 });
  project.resizeClip(clip.id, { end: 20 });
  const beats = Array.from({ length: 16 }, (_, k) => 4.25 + k);
  // Two tones of 300 and 1100 Hz under a 0.7 Hz swell, quiet enough not to be taken for a click, over 18 beats from the start.
  const seconds = (18 * 60) / SRC_BPM;
  const swell = Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const t = i / RATE;
    return 0.06 * (0.35 + 0.3 * Math.sin(2 * Math.PI * 0.7 * t)) * (0.5 * Math.sin(2 * Math.PI * 300 * t) + 0.3 * Math.sin(2 * Math.PI * 1100 * t));
  });
  project.addAudioClip(texture.id, { sampleRate: RATE, channels: [swell] }, 0, {
    warp: {
      mode: "stretch",
      markers: [
        { source: 0, beat: 0 },
        { source: seconds, beat: 18 },
      ],
    },
  });
  cleanups.push(() => project.dispose());
  const length = 9.5;
  const run = await live(project, {}, length);
  const rendered = await offline(run.workspace, length);
  const map = project.tempoMap;
  const grid = beats.map((beat) => map.beatToSeconds(beat)).filter((t) => t < length - 0.2);
  const at = (t: number) => `${t.toFixed(2)} s`;
  const match = (x: ArrayLike<number>) =>
    matchClicks(
      grid,
      detectClicks(Float32Array.from(x), 0).filter((click) => click.t > grid[0]! - 0.08 && click.t < grid.at(-1)! + 0.08),
    );
  const heardLive = match(run.data[0]!);
  const heardOffline = match(rendered[0]!);
  const faults: string[] = [];
  for (const [name, result] of [
    ["live", heardLive],
    ["offline", heardOffline],
  ] as const) {
    result.matches.forEach((m) => {
      if (m.error === null) faults.push(`${name}: no onset at ${at(m.ideal)}`);
      else if (Math.abs(m.error) > 5) faults.push(`${name}: onset at ${at(m.ideal)} is ${m.error.toFixed(1)} ms off the grid`);
    });
    if (result.extras) faults.push(`${name}: ${result.extras} extra click(s)`);
  }
  const pairs = grid
    .map((_, i) => [heardLive.matches[i]!, heardOffline.matches[i]!] as const)
    .filter(([a, b]) => a.error !== null && b.error !== null);
  const difference = pairs.map(([a, b]) => a.error! - b.error!);
  const mean = difference.reduce((sum, d) => sum + d, 0) / Math.max(1, difference.length);
  const largest = Math.max(...difference.map(Math.abs));
  // Level: the 300 Hz part of the texture in 1 s windows while the clicks play, read blind to the clicks.
  const level = (x: ArrayLike<number>, from: number) => {
    let re = 0;
    let im = 0;
    const a = Math.round(from * RATE);
    for (let i = a; i < a + RATE; i++) {
      re += x[i]! * Math.cos((2 * Math.PI * 300 * i) / RATE);
      im += x[i]! * Math.sin((2 * Math.PI * 300 * i) / RATE);
    }
    return Math.hypot(re, im);
  };
  const diffs = [1.5, 2.5, 3.5, 4.5, 5.5, 6.5].map((from) => ({ from, db: 20 * Math.log10(level(rendered[0]!, from) / level(run.data[0]!, from)) }));
  console.info(
    `[offline-vs-live warped] ${grid.length} onsets: live max |error| ${Math.max(...heardLive.matches.map((m) => Math.abs(m.error ?? 0))).toFixed(2)} ms, offline ${Math.max(...heardOffline.matches.map((m) => Math.abs(m.error ?? 0))).toFixed(2)} ms; ` +
      `live minus offline: mean ${mean.toFixed(3)} ms, largest ${largest.toFixed(2)} ms; level offline minus live per 1 s window: ${diffs.map((d) => d.db.toFixed(3)).join(" ")} dB`,
  );
  const label = "warped render (clip from beat 4, loop 6 to 10 until beat 20, tempo step to 150 BPM at beat 12)";
  expect(grid.length, `${label}: too few onsets`).toBeGreaterThan(8);
  expect(faults, `${label}: ${faults.join("; ")}`).toEqual([]);
  expect(Math.abs(mean), `${label}: mean live minus offline onset difference ${mean.toFixed(2)} ms`).toBeLessThanOrEqual(0.5);
  expect(
    diffs.filter((d) => Math.abs(d.db) > 0.5).map((d) => `${at(d.from)}: ${d.db.toFixed(2)} dB`),
    `${label}: sustained level differs between live and offline`,
  ).toEqual([]);
}, 60_000);

/**
 * A warped Session slot clip renders as it plays. One scenario: scene A holds an 8-beat click loop recorded at 90 BPM (stretch) and scene B the same clip beside a 16-beat pad clip, so the
 * click clip wraps once inside B, with a tempo step to 150 BPM at beat 12. `playChain([0, 1])` plays it live (Arrangement off) and `renderSession` renders it. The bar is the arrangement's:
 * each of live and offline within 5 ms of the grid with no onset missing or extra, and the mean live minus offline onset difference within 0.5 ms. A failure names the scenario and the time.
 */
test("a warped Session slot clip renders as it plays: two scenes, a loop wrap and a tempo step", async () => {
  const project = new Project({ bpm: 120 });
  project.setTempoChanges([{ beat: 12, bpm: 150 }]);
  const clicks = project.addTrack("Clicks", "audio");
  const pad = project.addTrack("Pad", "audio");
  const grid = sessionFor(project);
  const [a, b] = [grid.addScene().id, grid.addScene().id] as const;
  const click = addWarped(project, clicks.id, 1);
  const quiet = project.addAudioClip(pad.id, { sampleRate: RATE, channels: [new Float32Array(Math.round((RATE * (16 * 60)) / SRC_BPM))] }, 0, {
    warp: {
      mode: "stretch",
      markers: [
        { source: 0, beat: 0 },
        { source: (16 * 60) / SRC_BPM, beat: 16 },
      ],
    },
  });
  grid.copyToSlot(click.id, { trackId: clicks.id, sceneId: a });
  grid.copyToSlot(click.id, { trackId: clicks.id, sceneId: b });
  grid.copyToSlot(quiet.id, { trackId: pad.id, sceneId: b });
  project.removeClip(click.id);
  project.removeClip(quiet.id);
  cleanups.push(() => project.dispose());
  const length = 10.2;
  const run = await live(project, { arrangement: false }, length, (workspace) => workspace.cells.session.value.playChain([0, 1]));
  const rendered = await renderSession(run.workspace, { scenes: [a, b], tailSeconds: 0 });
  if (rendered.status !== "rendered") throw new Error(rendered.status);
  // Scene A: clicks at beats 0.25 to 7.25. Scene B from beat 8, 16 beats long: its click clip plays beats 8.25 to 15.25, wraps at 16 and plays 16.25 to 23.25.
  const map = project.tempoMap;
  const times = Array.from({ length: 24 }, (_, k) => map.beatToSeconds(k + 0.25)).filter((t) => t < length - 0.3);
  const at = (t: number) => `${t.toFixed(2)} s`;
  const match = (x: ArrayLike<number>) =>
    matchClicks(
      times,
      detectClicks(Float32Array.from(x), 0).filter((c) => c.t > times[0]! - 0.08 && c.t < times.at(-1)! + 0.08),
    );
  const heardLive = match(run.data[0]!);
  const heardOffline = match(rendered.audio.channels[0]!);
  const faults: string[] = [];
  for (const [name, result] of [
    ["live", heardLive],
    ["offline", heardOffline],
  ] as const) {
    result.matches.forEach((m) => {
      if (m.error === null) faults.push(`${name}: no onset at ${at(m.ideal)}`);
      else if (Math.abs(m.error) > 5) faults.push(`${name}: onset at ${at(m.ideal)} is ${m.error.toFixed(1)} ms off the grid`);
    });
    if (result.extras) faults.push(`${name}: ${result.extras} extra click(s)`);
  }
  const pairs = times
    .map((_, i) => [heardLive.matches[i]!, heardOffline.matches[i]!] as const)
    .filter(([x, y]) => x.error !== null && y.error !== null);
  const difference = pairs.map(([x, y]) => x.error! - y.error!);
  const mean = difference.reduce((sum, d) => sum + d, 0) / Math.max(1, difference.length);
  console.info(
    `[offline-vs-live session warp] ${times.length} onsets: live max |error| ${Math.max(...heardLive.matches.map((m) => Math.abs(m.error ?? 0))).toFixed(2)} ms, offline ${Math.max(...heardOffline.matches.map((m) => Math.abs(m.error ?? 0))).toFixed(2)} ms; ` +
      `live minus offline: mean ${mean.toFixed(3)} ms, largest ${Math.max(...difference.map(Math.abs)).toFixed(2)} ms`,
  );
  const label = "warped Session clip (scene A, scene B with a loop wrap at beat 16, tempo step to 150 BPM at beat 12)";
  expect(times.length, `${label}: too few onsets`).toBeGreaterThan(16);
  expect(faults, `${label}: ${faults.join("; ")}`).toEqual([]);
  expect(Math.abs(mean), `${label}: mean live minus offline onset difference ${mean.toFixed(2)} ms`).toBeLessThanOrEqual(0.5);
}, 60_000);
