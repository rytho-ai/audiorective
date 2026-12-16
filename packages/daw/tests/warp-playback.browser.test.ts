/**
 * Real-time playback of warped audio clips (issue 129, phase 2).
 *
 * A click loop authored at 90 BPM is warped onto the beat grid of a project at another tempo and played on a real 48 kHz AudioContext. The master is captured
 * sample-accurately; each burst is located by its energy centroid and compared with the context time the transport's own timeline gives for its beat, so the
 * error is how far the engine is from the grid every other clip follows. A run passes when every onset is within 5 ms, none is missing and the error does not
 * grow with time.
 */
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, type WorkspaceOptions } from "../src";
import { LiveCapture, sleep } from "./helpers/live-capture";
import {
  CLICK_BEAT,
  LOOP_BEATS,
  RATE,
  SRC_BPM,
  clickAudio,
  detectClicks,
  format,
  frequencyOf,
  matchClicks,
  stats,
  toneAudio,
  type Stats,
} from "./helpers/warp-clicks";

const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Seconds of source in `loops` repeats of the loop. */
const sourceSeconds = (loops: number) => (loops * LOOP_BEATS * 60) / SRC_BPM;

/** A warped clip of `loops` repeats of the click loop on `trackId`, starting at project beat `time`. */
function addWarped(project: Project, trackId: string, loops: number, time = 0, mode: "stretch" | "repitch" = "stretch") {
  return project.addAudioClip(trackId, { sampleRate: RATE, channels: [clickAudio(loops)] }, time, {
    warp: {
      mode,
      markers: [
        { source: 0, beat: 0 },
        { source: sourceSeconds(loops), beat: loops * LOOP_BEATS },
      ],
    },
  });
}

type Action = { at: number; run: (workspace: Workspace, project: Project) => void | Promise<void> };

type Run = {
  stats: Stats;
  matches: ReturnType<typeof matchClicks>["matches"];
  workspace: Workspace;
  warnings: readonly string[];
  states: string[];
  dropouts: number;
};

/**
 * Plays `project` for `seconds` and measures where the clicks of the warped clips are heard. `beats` are the project beats that hold a burst (one per
 * `1 + CLICK_BEAT` of each clip); the ideal time of one is what the transport's timeline says, read just before it sounds and again right after every action.
 */
async function play(
  project: Project,
  seconds: number,
  options: { actions?: Action[]; from?: number; beats: (beat: number) => boolean; workspace?: WorkspaceOptions; skip?: number },
): Promise<Run> {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet, ...options.workspace });
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
    project.dispose();
  });
  await context.resume();
  if (options.from !== undefined) workspace.seek(options.from);
  const capture = await LiveCapture.on(context, workspace.output, 1);
  await workspace.play();
  const timeline = workspace.transport.timeline;
  const clicks = new Map<number, number>();
  const horizon = 1.2;
  const refresh = () => {
    const now = context.currentTime;
    // What is still to come is read again every time, so an edit or a seek that lands a moment late is still what is measured against.
    for (const [beat, time] of clicks) if (time > now) clicks.delete(beat);
    const beatNow = timeline.timeToBeat(now);
    const beatEnd = timeline.timeToBeat(now + horizon);
    for (let beat = Math.floor(beatNow) + CLICK_BEAT - 1; beat <= beatEnd; beat++) {
      if (!options.beats(beat) || beat < beatNow) continue;
      clicks.set(beat, timeline.beatToTime(beat));
    }
  };
  const origin = context.currentTime;
  const pending = [...(options.actions ?? [])].sort((a, b) => a.at - b.at);
  const states: string[] = [];
  const started = performance.now();
  while ((performance.now() - started) / 1000 < seconds) {
    refresh();
    while (pending.length && (performance.now() - started) / 1000 >= pending[0]!.at) {
      const action = pending.shift()!;
      await action.run(workspace, project);
      refresh();
    }
    states.push(workspace.transport.state.value);
    await sleep(8);
  }
  const end = context.currentTime;
  workspace.stop();
  const { first, data, dropouts } = await capture.stop();
  const ideal = [...clicks.values()].filter((t) => t > origin - 1 + (options.skip ?? 0) && t < end - 0.1).sort((a, b) => a - b);
  // Only what sounds while the grid is being checked counts, so an onset cut off by the end of the run is not an extra.
  const heard = detectClicks(data[0]!, first).filter((click) => click.t > ideal[0]! - 0.08 && click.t < ideal.at(-1)! + 0.08);
  const { matches, extras } = matchClicks(ideal, heard);
  return { stats: stats(matches, extras), matches, workspace, warnings: workspace.cells.warnings.value, states, dropouts: dropouts.length };
}

/** A beat that holds a click: `n + 0.25`. */
const everyBeat = (beat: number) => Math.abs((beat % 1) - CLICK_BEAT) < 1e-6;

const report = (label: string, run: Run) => {
  console.info(`[warp] ${format(label, run.stats)}, dropouts ${run.dropouts}`);
  const origin = run.matches[0]?.ideal ?? 0;
  const missing = run.matches.filter((m) => m.error === null).map((m) => (m.ideal - origin).toFixed(2));
  if (missing.length) console.info(`[warp]   missing at +${missing.join("s, +")}s of the first onset`);
};

function expectOnGrid(run: Run, max = 5) {
  expect(run.stats.count).toBeGreaterThan(5);
  expect(run.stats.missing).toBe(0);
  expect(run.stats.extras).toBe(0);
  expect(run.stats.max).toBeLessThanOrEqual(max);
}

describe("warped playback keeps the grid", () => {
  test.each([120, 140])(
    "a 90 BPM loop at %i BPM",
    async (bpm) => {
      const project = new Project({ bpm });
      const track = project.addTrack("Clicks", "audio");
      addWarped(project, track.id, 4);
      const run = await play(project, 16, { beats: (beat) => beat < 32 && everyBeat(beat) });
      report(`90 to ${bpm}`, run);
      expectOnGrid(run);
      expect(Math.abs(run.stats.shift)).toBeLessThan(1.5);
      expect(run.warnings).toEqual([]);
    },
    60_000,
  );

  test("a tempo step in the middle of the song", async () => {
    const project = new Project({ bpm: 120 });
    project.setTempoChanges([{ beat: 12, bpm: 150 }]);
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 6);
    const run = await play(project, 16, { beats: (beat) => beat < 48 && everyBeat(beat) });
    report("step 120 to 150 at beat 12", run);
    expectOnGrid(run);
  }, 60_000);

  test("setTempoChanges while playing keeps the transport running", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 6);
    const positions: number[] = [];
    const run = await play(project, 18, {
      beats: (beat) => beat < 48 && everyBeat(beat),
      actions: [
        {
          at: 5,
          run: async (workspace, p) => {
            p.setTempoChanges([{ beat: 14, bpm: 100 }]);
            await workspace.flush();
            positions.push(workspace.position);
          },
        },
        {
          at: 9,
          run: async (workspace, p) => {
            p.setTempoChanges([
              { beat: 0, bpm: 135 },
              { beat: 30, bpm: 110 },
            ]);
            await workspace.flush();
            positions.push(workspace.position);
          },
        },
      ],
    });
    report("tempo edits while playing", run);
    expectOnGrid(run);
    expect(new Set(run.states)).toEqual(new Set(["playing"]));
    // The playhead carried on from where it was (in seconds) through both edits.
    expect(positions[0]).toBeGreaterThan(4);
    expect(positions[1]).toBeGreaterThan(positions[0]!);
  }, 60_000);

  test("seeks while playing", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 6);
    const run = await play(project, 16, {
      beats: (beat) => beat < 48 && everyBeat(beat),
      actions: [
        { at: 4, run: (workspace) => workspace.seek(9.3) },
        { at: 8, run: (workspace) => workspace.seek(3.7) },
        { at: 12, run: (workspace) => workspace.seek(15.1) },
      ],
    });
    report("seeks", run);
    expectOnGrid(run);
  }, 60_000);

  test("the loop of a clip wraps on the grid", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    const clip = addWarped(project, track.id, 1);
    project.setClipLoop(clip.id, { startBeat: 2, endBeat: 6 });
    project.resizeClip(clip.id, { end: 40 });
    const run = await play(project, 16, { beats: (beat) => beat < 40 && everyBeat(beat) });
    report("clip loop 2 to 6", run);
    expectOnGrid(run);
    expect(Math.abs(run.stats.shift)).toBeLessThan(1.5);
  }, 60_000);

  test("the arrangement loop wraps on the grid", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 4);
    const run = await play(project, 14, {
      beats: (beat) => everyBeat(beat),
      actions: [
        {
          at: 0.5,
          run: (workspace) => {
            workspace.loop.setRegion({ startBeat: 4, endBeat: 12 });
            workspace.loop.setEnabled(true);
          },
        },
      ],
    });
    report("arrangement loop 4 to 12", run);
    expectOnGrid(run);
  }, 60_000);

  test.each([
    ["on a clip boundary", 0],
    ["a quarter beat before a click", 10.0],
    ["just before a click", 10.2],
    ["well inside", 11.3],
  ])(
    "the transport starts %s",
    async (_name, beat) => {
      const project = new Project({ bpm: 120 });
      const track = project.addTrack("Clicks", "audio");
      addWarped(project, track.id, 4);
      const run = await play(project, 8, { from: beat / 2, beats: (b) => b < 32 && everyBeat(b) });
      report(`start at beat ${beat}`, run);
      expectOnGrid(run);
    },
    60_000,
  );

  test("two warped clips in a row swap their nodes", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    for (let i = 0; i < 4; i++) addWarped(project, track.id, 1, i * 8);
    const run = await play(project, 16, { beats: (beat) => beat < 32 && everyBeat(beat) });
    report("four clips on one track", run);
    expectOnGrid(run);
    expect(run.warnings).toEqual([]);
  }, 60_000);

  test("a warped clip and an unwarped clip on one track sound on the same grid", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 2);
    // The clip that is not warped holds clicks at the project tempo, placed in seconds where beat 16 is.
    project.addAudioClip(track.id, { sampleRate: RATE, channels: [clickAudio(2, 120)] }, project.tempoMap.beatToSeconds(16));
    const run = await play(project, 18, { beats: (beat) => beat < 32 && everyBeat(beat) });
    report("warped then unwarped", run);
    expectOnGrid(run);
    const warped = run.matches.filter((m) => m.error !== null && m.ideal < run.matches[0]!.ideal + 7.5);
    const plain = run.matches.filter((m) => m.error !== null && m.ideal > run.matches[0]!.ideal + 8.5);
    const mean = (list: typeof warped) => list.reduce((sum, m) => sum + m.error!, 0) / list.length;
    console.info(`[warp] warped mean ${mean(warped).toFixed(2)} ms, unwarped mean ${mean(plain).toFixed(2)} ms`);
    expect(warped.length).toBeGreaterThan(5);
    expect(plain.length).toBeGreaterThan(5);
    expect(Math.abs(mean(warped) - mean(plain))).toBeLessThanOrEqual(5);
  }, 60_000);
});

describe("modes and fallbacks", () => {
  test("repitch mode follows the grid", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 4, 0, "repitch");
    const run = await play(project, 12, { beats: (beat) => beat < 32 && everyBeat(beat) });
    report("repitch", run);
    expectOnGrid(run);
  }, 60_000);

  test.each([
    ["stretch", 1000],
    ["repitch", 1000 * (120 / 90)],
  ] as const)(
    "%s keeps or moves the pitch",
    async (mode, expected) => {
      const project = new Project({ bpm: 120 });
      const track = project.addTrack("Tone", "audio");
      // 12 beats of a 1 kHz tone recorded at 90 BPM.
      const seconds = (12 * 60) / SRC_BPM;
      project.addAudioClip(track.id, { sampleRate: RATE, channels: [toneAudio(1000, seconds)] }, 0, {
        warp: {
          mode,
          markers: [
            { source: 0, beat: 0 },
            { source: seconds, beat: 12 },
          ],
        },
      });
      const context = new AudioContext({ sampleRate: RATE });
      const workspace = await Workspace.create(context, project, { workletUrl: worklet });
      cleanups.push(async () => {
        workspace.dispose();
        await context.close();
        project.dispose();
      });
      await context.resume();
      const capture = await LiveCapture.on(context, workspace.output, 1);
      await workspace.play();
      const start = workspace.transport.timeline.beatToTime(0);
      await sleep(4500);
      workspace.stop();
      const { first, data } = await capture.stop();
      const from = start + 1.5 - first / RATE;
      const heard = frequencyOf(data[0]!, from, from + 2);
      console.info(`[warp] ${mode} tone: ${heard.toFixed(1)} Hz, expected ${expected.toFixed(1)} Hz`);
      expect(Math.abs(heard - expected) / expected).toBeLessThan(0.01);
    },
    60_000,
  );

  test("without Signalsmith a stretch clip plays by repitch and warns once", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 4);
    const run = await play(project, 10, { beats: (beat) => beat < 32 && everyBeat(beat), workspace: { warpStretch: false } });
    report("no engine", run);
    expectOnGrid(run);
    const entries = run.workspace.cells.warningEntries.value.filter((entry) => entry.code === "warp.stretch-unavailable");
    expect(entries).toHaveLength(1);
    expect(entries[0]!.severity).toBe("warning");
  }, 60_000);

  test("a third overlapping warped clip on one track plays by repitch and warns", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    for (let i = 0; i < 3; i++) addWarped(project, track.id, 2);
    const run = await play(project, 10, { beats: (beat) => beat < 16 && everyBeat(beat) });
    report("three overlapping clips", run);
    expectOnGrid(run);
    const entries = run.workspace.cells.warningEntries.value.filter((entry) => entry.code === "warp.voices");
    expect(entries).toHaveLength(1);
  }, 60_000);

  test("a warped clip of more than 10 minutes of audio warns about its memory", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Long", "audio");
    // 11 minutes of silence at 8 kHz (a small buffer) with one burst at its start; repitch holds a plain buffer, so the check costs little memory here.
    const seconds = 11 * 60;
    const channel = new Float32Array(seconds * 8000);
    channel[4000] = 0.5;
    project.addAudioClip(track.id, { sampleRate: 8000, channels: [channel] }, 0, {
      warp: {
        mode: "repitch",
        markers: [
          { source: 0, beat: 0 },
          { source: seconds, beat: seconds * 2 },
        ],
      },
    });
    const context = new AudioContext({ sampleRate: RATE });
    const workspace = await Workspace.create(context, project, { workletUrl: worklet });
    cleanups.push(async () => {
      workspace.dispose();
      await context.close();
      project.dispose();
    });
    await context.resume();
    await workspace.play();
    workspace.stop();
    const entries = workspace.cells.warningEntries.value.filter((entry) => entry.code === "warp.too-long");
    expect(entries).toHaveLength(1);
    expect(entries[0]!.message).toMatch(/11\d\d? seconds|660 seconds/);
  }, 60_000);

  test("a range audition plays a warped clip on the grid and wraps with the range", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 4);
    const context = new AudioContext({ sampleRate: RATE });
    const workspace = await Workspace.create(context, project, { workletUrl: worklet });
    cleanups.push(async () => {
      workspace.dispose();
      await context.close();
      project.dispose();
    });
    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output, 1);
    await workspace.auditionRange({ start: 1, end: 5 });
    await sleep(9000);
    workspace.stopRangeAudition();
    const { first, data } = await capture.stop();
    // Every click of the range lies on a half-second grid whose offset is the first click's; the audition's own clock is not exposed, so the grid is fitted.
    const heard = detectClicks(data[0]!, first);
    expect(heard.length).toBeGreaterThanOrEqual(14);
    const grid = heard[0]!.t;
    const errors = heard.map((click) => (click.t - grid - Math.round((click.t - grid) / 0.5) * 0.5) * 1000);
    console.info(
      `[warp] range audition: ${heard.length} onsets, max |error| ${Math.max(...errors.map(Math.abs)).toFixed(2)} ms from a fitted half-second grid`,
    );
    expect(Math.max(...errors.map(Math.abs))).toBeLessThanOrEqual(5);
    // No gap: consecutive onsets are one beat apart, also over the wrap.
    for (let i = 1; i < heard.length; i++) expect(Math.abs(heard[i]!.t - heard[i - 1]!.t - 0.5)).toBeLessThan(0.006);
    expect(workspace.cells.warnings.value).toEqual([]);
  }, 60_000);
});
