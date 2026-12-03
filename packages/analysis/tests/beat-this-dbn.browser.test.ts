import { expect, test } from "vitest";
import { dbnBeatsFromLogits } from "../src/beat-this/dbn";
import { beatsFromLogits } from "../src/beat-this/peaks";
import madmom from "./fixtures/beat-this-dbn-madmom.json";

const FPS = 50;

/** Logits with a one-frame spike (+8) at each beat frame and -8 elsewhere; downbeat spikes at the frames in `downs`. */
function spikes(frames: number, beatFrames: readonly number[], downFrames: readonly number[]) {
  const beat = new Float32Array(frames).fill(-8);
  const downbeat = new Float32Array(frames).fill(-8);
  for (const f of beatFrames) if (f >= 0 && f < frames) beat[f] = 8;
  for (const f of downFrames) if (f >= 0 && f < frames) downbeat[f] = 8;
  return { beat, downbeat };
}

/** Beat frames for a list of gaps (frames), starting at `start`; every `perBar`-th beat is a downbeat. */
function pulse(gaps: readonly number[], start: number, perBar: number) {
  const beats: number[] = [];
  const downs: number[] = [];
  let t = start;
  gaps.forEach((gap, k) => {
    beats.push(Math.round(t));
    if (k % perBar === 0) downs.push(Math.round(t));
    t += gap;
  });
  return { beats, downs, end: Math.round(t) };
}

/** Largest distance from a time of `found` to the nearest time of `truth`, in frames. */
const worst = (found: readonly number[], truth: readonly number[]) =>
  found.reduce((w, t) => Math.max(w, Math.min(...truth.map((u) => Math.abs(t - u) * FPS))), 0);

test("a clean 120 BPM 4/4 pulse gives every beat and every fourth one as a downbeat, on the frame", () => {
  const { beats, downs, end } = pulse(Array(80).fill(25), 10, 4);
  const { beat, downbeat } = spikes(end + 10, beats, downs);
  const result = dbnBeatsFromLogits(beat, downbeat);
  expect(result.beats.map((t) => Math.round(t * FPS))).toEqual(beats);
  expect(result.downbeats.map((t) => Math.round(t * FPS))).toEqual(downs);
});

test("a 3/4 pulse (a beat every 36 frames) is read as bars of three", () => {
  const { beats, downs, end } = pulse(Array(60).fill(36), 12, 3);
  const { beat, downbeat } = spikes(end + 10, beats, downs);
  const result = dbnBeatsFromLogits(beat, downbeat);
  expect(result.beats.length).toBe(beats.length);
  expect(result.downbeats.map((t) => Math.round(t * FPS))).toEqual(downs);
});

test("a tempo ramp from 100 to 140 BPM is followed beat by beat", () => {
  const gaps = Array.from({ length: 90 }, (_, k) => 30 - (9 * k) / 89); // 30 frames = 100 BPM down to 21 frames = 143 BPM
  const { beats, downs, end } = pulse(gaps, 10, 4);
  const { beat, downbeat } = spikes(end + 10, beats, downs);
  const result = dbnBeatsFromLogits(beat, downbeat);
  expect(result.beats.length).toBe(beats.length);
  expect(
    worst(
      result.beats,
      beats.map((f) => f / FPS),
    ),
  ).toBeLessThanOrEqual(1);
  expect(result.downbeats.length).toBe(downs.length);
});

test("beats the model misses are filled in on the tempo grid where peak picking leaves a hole", () => {
  const { beats, downs, end } = pulse(Array(60).fill(25), 10, 4);
  const missing = new Set([beats[20], beats[21], beats[22]]);
  const { beat, downbeat } = spikes(
    end + 10,
    beats.filter((f) => !missing.has(f)),
    downs.filter((f) => !missing.has(f)),
  );
  const dbn = dbnBeatsFromLogits(beat, downbeat);
  const peaks = beatsFromLogits(beat, downbeat);
  expect(peaks.beats.length).toBe(beats.length - 3);
  expect(dbn.beats.length).toBe(beats.length);
  expect(
    worst(
      dbn.beats,
      beats.map((f) => f / FPS),
    ),
  ).toBeLessThanOrEqual(1);
});

test("a beat track without a clear beat, silence and an empty track give no beats", () => {
  expect(dbnBeatsFromLogits(new Float32Array(1000).fill(-8), new Float32Array(1000).fill(-8))).toEqual({ beats: [], downbeats: [] });
  expect(dbnBeatsFromLogits(new Float32Array(0), new Float32Array(0))).toEqual({ beats: [], downbeats: [] });
});

test("the decoder never returns NaN, unsorted times or downbeats that are not beats, even on noise", () => {
  let state = 5;
  const noise = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return (state / 4294967296) * 16 - 10;
  };
  const beat = Float32Array.from({ length: 3000 }, noise);
  const downbeat = Float32Array.from({ length: 3000 }, noise);
  const { beats, downbeats } = dbnBeatsFromLogits(beat, downbeat);
  expect(beats.length).toBeGreaterThan(0);
  expect(beats.every((t, i) => Number.isFinite(t) && (i === 0 || t > beats[i - 1]))).toBe(true);
  expect(downbeats.every((t) => beats.includes(t))).toBe(true);
});

// madmom's DBNDownBeatTrackingProcessor on the same logits (see "source" in the fixture); times are on the 20 ms frame grid.
test.each(madmom.cases)("matches madmom on real logits: $name", (c) => {
  const result = dbnBeatsFromLogits(c.beat, c.downbeat);
  expect(result.beats.length).toBe(c.beats.length);
  expect(result.downbeats.length).toBe(c.downbeats.length);
  expect(worst(result.beats, c.beats)).toBeLessThanOrEqual(1);
  expect(worst(result.downbeats, c.downbeats)).toBeLessThanOrEqual(1);
  expect(result.beats).toEqual(c.beats);
  expect(result.downbeats).toEqual(c.downbeats);
});
