/**
 * Real-time playback of warped audio clips on the beat grid (issue 129).
 *
 * A click loop authored at 90 BPM is warped onto the beat grid of a project at another tempo and played on a real 48 kHz AudioContext. The master is captured
 * sample-accurately; each burst is located by its energy centroid and compared with the context time the transport's own timeline gives for its beat, so the
 * error is how far the engine is from the grid every other clip follows. A scenario passes when every onset is within 5 ms and none is missing or extra; a failure
 * names the scenario and the time of each faulty onset.
 *
 * Three runs cover what playback has to get right, each as one capture because every capture costs the length of the song in real time:
 * the grid across a tempo step and seeks, the grid across a clip loop and a swap of two clips on one track, and one track that mixes a stretch clip, an unwarped clip and
 * a repitch clip. Tempo edits while playing are in `tempo-edit-live.browser.test.ts`, offline renders in `offline-vs-live.browser.test.ts` and `warp-render.browser.test.ts`.
 */
import { afterEach, describe, test } from "vitest";
import { Project } from "../src";
import { sleep } from "./helpers/live-capture";
import { CLICK_BEAT, RATE, clickAudio } from "./helpers/warp-clicks";
import { addWarped, cleanups, everyBeat, expectOnGrid, play, report } from "./helpers/warp-run";

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("warped playback keeps the grid", () => {
  test("Grid A: a tempo step in the middle of the song, and seeks across it", async () => {
    const project = new Project({ bpm: 120 });
    // 120 BPM, then 150 from beat 12: the step is crossed after the start and again after the second seek.
    project.setTempoChanges([{ beat: 12, bpm: 150 }]);
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 6);
    const run = await play(project, 17, {
      beats: (beat) => beat < 48 && everyBeat(beat),
      actions: [
        { at: 4, run: (workspace) => workspace.seek(9.1) },
        { at: 7.5, run: (workspace) => workspace.seek(3.7) },
        {
          // The last seek is made 15 to 30 ms before an onset of the position it leaves, so that onset sounds while the old audio fades out (the cut of a live edit and its 12 ms
          // crossfade last about 50 ms). Done on every run, this is the case a random seek hits only now and then; it is why the grid allows a click of the old position after a seek.
          at: 11,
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
    report("Grid A", run);
    expectOnGrid(run, "Grid A (tempo step at beat 12, seeks to 9.1 s, 3.7 s and 15.1 s)");
  }, 60_000);

  test("Grid B: a clip loop wraps, then two clips swap nodes on one track", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    // A one-loop clip whose loop of beats 2 to 6 runs to beat 12, and two warped loops right after it: the second clip takes the track's other node.
    const first = addWarped(project, track.id, 1);
    project.setClipLoop(first.id, { startBeat: 2, endBeat: 6 });
    project.resizeClip(first.id, { end: 12 });
    addWarped(project, track.id, 2, 12);
    const run = await play(project, 14, { beats: (beat) => beat < 28 && everyBeat(beat) });
    report("Grid B", run);
    expectOnGrid(run, "Grid B (clip loop 2 to 6 until beat 12, then a clip from beat 12)");
  }, 60_000);

  test("one track: a stretch clip, an unwarped clip and a repitch clip sound on the same grid", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 1);
    // The unwarped clip holds clicks at the project tempo, placed in seconds where beat 8 is; the repitch clip follows at beat 16.
    project.addAudioClip(track.id, { sampleRate: RATE, channels: [clickAudio(1, 120)] }, project.tempoMap.beatToSeconds(8));
    addWarped(project, track.id, 1, 16, "repitch");
    const run = await play(project, 13, { beats: (beat) => beat < 24 && everyBeat(beat) });
    report("mixed track", run);
    expectOnGrid(run, "mixed track (stretch 0-8, unwarped 8-16, repitch 16-24 beats)");
    // The stretch node's own latency is compensated, so the warped clip lands where the unwarped one does; repitch has no engine delay at all.
    const mean = (from: number, to: number) => {
      const errors = run.matches.filter((m, i) => m.error !== null && run.beats[i]! >= from && run.beats[i]! < to).map((m) => m.error!);
      return errors.reduce((sum, e) => sum + e, 0) / Math.max(1, errors.length);
    };
    const [stretch, plain, repitch] = [mean(0, 8), mean(8, 16), mean(16, 24)];
    console.info(`[warp] mean error: stretch ${stretch.toFixed(2)} ms, unwarped ${plain.toFixed(2)} ms, repitch ${repitch.toFixed(2)} ms`);
    if (Math.abs(stretch - plain) > 5)
      throw new Error(`mixed track: the stretch clip is ${(stretch - plain).toFixed(1)} ms from the unwarped clip on the same track`);
    if (Math.abs(repitch - plain) > 1)
      throw new Error(`mixed track: the repitch clip is ${(repitch - plain).toFixed(1)} ms from the unwarped clip on the same track`);
  }, 60_000);
});
