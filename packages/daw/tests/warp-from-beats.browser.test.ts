/**
 * `warpFromBeats` on real audio (issue 129, phase 4): a click loop whose beats are given to the helper, warped onto a song at another tempo and played on a real
 * 48 kHz AudioContext. Each click must be heard on its project beat within 5 ms, as in the other warp tests.
 *
 * The beat times are not detected here: running the Beat This model in this suite needs onnxruntime and a 25 MB download, so they are the times the click
 * generator placed its bursts at (what a detector finds in a clean click track), and for the drifting drummer a recorded list. The studio smoke
 * (`apps/daw-studio/smoke/warp-auto.mjs`) runs the real model on a file.
 */
import { afterEach, describe, expect, test } from "vitest";
import { Project, warpFromBeats, warpSourceToBeat, type WarpFromBeatsResult } from "../src";
import { CLICK_BEAT, RATE, SRC_BPM, clickAudio, clicksAt } from "./helpers/warp-clicks";
import { cleanups, expectOnGrid, play, report } from "./helpers/warp-run";

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const BAR = 4;
const period = 60 / SRC_BPM;

/** A recorded live take: 24 beats from 84 to 96 BPM and back, the beat times of its clicks in seconds. */
const DRIFT = (() => {
  const times = [0.3];
  for (let i = 1; i < 24; i++) times.push(times[i - 1]! + 60 / (90 + 6 * Math.sin(i / 3)));
  return times;
})();

/** The clip on a track with its anchor (the first beat of the grid) on project beat `BAR`, as the studio places it. */
function warpClip(project: Project, audio: Float32Array, beats: number[], projectTempo: number, downbeats?: number[]) {
  const track = project.addTrack("Loop", "audio");
  const clip = project.addAudioClip(track.id, { sampleRate: RATE, channels: [audio] }, 0);
  const result = warpFromBeats(beats, { projectTempo, duration: audio.length / RATE, downbeats });
  expect("refused" in result).toBe(false);
  const found = result as WarpFromBeatsResult;
  project.edit("Auto-warp", () => {
    project.setClipWarp(clip.id, found.warp);
    project.moveClip(clip.id, track.id, BAR + warpSourceToBeat(found.warp, 0));
  });
  return found;
}

/** Whole project beats from the anchor: where each kept click sounds. */
const onsetsFrom =
  (first: number, count: number, step = 1) =>
  (from: number, to: number) =>
    Array.from({ length: count }, (_, i) => first + i * step).filter((beat) => beat >= from && beat <= to);

describe("warpFromBeats puts a loop on the song's grid", () => {
  test("a steady 90 BPM loop in a 120 BPM song", async () => {
    const project = new Project({ bpm: 120 });
    const beats = Array.from({ length: 33 }, (_, k) => (k + CLICK_BEAT) * period);
    const found = warpClip(project, clickAudio(4), beats, 120);
    expect(found.warp.markers).toHaveLength(2);
    const run = await play(project, 12, { beats: () => false, onsets: onsetsFrom(BAR, 28) });
    report("steady 90 to 120", run);
    expectOnGrid(run);
    expect(run.warnings).toEqual([]);
  }, 60_000);

  test("a drummer who drifts, with thinned markers", async () => {
    const project = new Project({ bpm: 120 });
    const found = warpClip(project, clicksAt(DRIFT, DRIFT.at(-1)! + 1), DRIFT, 120);
    console.info(`[warp] drifting take: ${found.warp.markers.length} markers for ${DRIFT.length} beats`);
    expect(found.warp.markers.length).toBeLessThan(DRIFT.length);
    const run = await play(project, 12, { beats: () => false, onsets: onsetsFrom(BAR, DRIFT.length) });
    report("drifting drummer to 120", run);
    expectOnGrid(run);
  }, 60_000);

  test("a grid detected at twice the tempo is read at half speed", async () => {
    const project = new Project({ bpm: 120 });
    const beats = Array.from({ length: 65 }, (_, j) => (j / 2 + CLICK_BEAT) * period);
    const found = warpClip(project, clickAudio(4), beats, 120);
    expect(found.resolution).toBe("halved");
    const run = await play(project, 12, { beats: () => false, onsets: onsetsFrom(BAR, 28) });
    report("90 detected as 180, halved", run);
    expectOnGrid(run);
  }, 60_000);
});
