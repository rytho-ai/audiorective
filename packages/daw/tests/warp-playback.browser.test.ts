/**
 * Real-time playback of warped audio clips (issue 129, phase 2).
 *
 * A click loop authored at 90 BPM is warped onto the beat grid of a project at another tempo and played on a real 48 kHz AudioContext. The master is captured
 * sample-accurately; each burst is located by its energy centroid and compared with the context time the transport's own timeline gives for its beat, so the
 * error is how far the engine is from the grid every other clip follows. A run passes when every onset is within 5 ms, none is missing and the error does not
 * grow with time.
 */
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace } from "../src";
import { LiveCapture, sleep } from "./helpers/live-capture";
import { CLICK_BEAT, RATE, SRC_BPM, clickAudio, detectClicks, frequencyOf, toneAudio } from "./helpers/warp-clicks";
import { addWarped, cleanups, everyBeat, expectOnGrid, play, report, worklet } from "./helpers/warp-run";

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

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

  test("a seek made just before an onset of the old position lets that onset sound while it fades out and starts the new one on the grid", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 6);
    const run = await play(project, 12, {
      beats: (beat) => beat < 48 && everyBeat(beat),
      actions: [
        {
          // The onset of the old position 15 to 30 ms ahead sounds as the seek's cut and crossfade let the old audio run on for about 50 ms.
          at: 5,
          run: async (workspace) => {
            const timeline = workspace.transport.timeline;
            for (;;) {
              const now = workspace.context.currentTime;
              const next = timeline.beatToTime(Math.ceil(timeline.timeToBeat(now) - CLICK_BEAT) + CLICK_BEAT) - now;
              if (next > 0.015 && next < 0.03) break;
              await sleep(1);
            }
            workspace.seek(15.1);
          },
        },
      ],
    });
    report("seek before an onset", run);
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

describe("the ideal grid follows a tempo edit even when the main thread stalls", () => {
  test("a stall after the edit that outlasts the next onset leaves the onset on the new grid", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 6);
    const run = await play(project, 14, {
      beats: (beat) => beat < 48 && everyBeat(beat),
      actions: [
        {
          at: 5,
          run: async (workspace, p) => {
            const timeline = workspace.transport.timeline;
            // The onset the harness has already recorded with the old tempo: the next one at least 60 ms ahead.
            const nowBeat = timeline.timeToBeat(workspace.context.currentTime);
            let beat = Math.floor(nowBeat) + CLICK_BEAT;
            while (timeline.beatToTime(beat) < workspace.context.currentTime + 0.15) beat++;
            const old = timeline.beatToTime(beat);
            p.setTempoChanges([{ beat: 0, bpm: 132 }]);
            await workspace.flush();
            // A stall that outlasts that onset, before the harness reads the new grid.
            const until = performance.now() + 600;
            while (workspace.context.currentTime < old + 0.005 && performance.now() < until);
            console.info(
              `[stall] onset ${beat}: old grid said +${((old - workspace.context.currentTime) * 1000).toFixed(0)} ms from now at the end of the stall; new grid says ${((timeline.beatToTime(beat) - old) * 1000).toFixed(1)} ms from the old`,
            );
          },
        },
      ],
    });
    report("stall", run);
    expectOnGrid(run);
  }, 60_000);
});
