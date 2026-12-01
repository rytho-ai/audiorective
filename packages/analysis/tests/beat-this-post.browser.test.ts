import { expect, test } from "vitest";
import { BORDER, CHUNK, FrameAssembler, chunkInput, chunkStarts } from "../src/beat-this/frames";
import { MEL_BANDS } from "../src/beat-this/mel";
import { beatsFromLogits } from "../src/beat-this/peaks";
import { tempoCandidates } from "../src/beat-this/tempo";

// ---- chunking (beat_this.inference.split_piece)

test("a short piece is one chunk that starts one border before the piece", () => {
  expect(chunkStarts(100)).toEqual([-BORDER]);
  expect(chunkStarts(CHUNK - 2 * BORDER)).toEqual([-BORDER]);
});

test("longer pieces advance by chunk - 2 * border and the last chunk ends at the end of the piece", () => {
  expect(chunkStarts(1489)).toEqual([-6, 1489 - (CHUNK - BORDER)]);
  expect(chunkStarts(3000)).toEqual([-6, 1482, 3000 - 1494]);
  const starts = chunkStarts(10000);
  expect(starts[0]).toBe(-6);
  expect(starts[starts.length - 1] + CHUNK - BORDER).toBe(10000);
});

test("chunk input pads zero rows at the piece edges and keeps rows in between", () => {
  const frames = 3000;
  const spect = new Float32Array(frames * MEL_BANDS).map((_, i) => 1 + Math.floor(i / MEL_BANDS));
  const first = chunkInput(spect, frames, -BORDER);
  expect(first.rows).toBe(CHUNK);
  expect(first.data[0]).toBe(0);
  expect(first.data[BORDER * MEL_BANDS]).toBe(1);
  const last = chunkInput(spect, frames, frames - (CHUNK - BORDER));
  expect(last.rows).toBe(CHUNK);
  expect(last.data[(CHUNK - 1) * MEL_BANDS]).toBe(0);
  expect(last.data[(CHUNK - BORDER - 1) * MEL_BANDS]).toBe(frames);
  const short = chunkInput(spect.subarray(0, 100 * MEL_BANDS), 100, -BORDER);
  expect(short.rows).toBe(100 + 2 * BORDER);
});

test("the assembler drops borders and the earlier chunk wins where chunks overlap", () => {
  const frames = 3000;
  const assembler = new FrameAssembler(frames);
  const starts = chunkStarts(frames);
  starts.forEach((start, i) => {
    const value = new Float32Array(CHUNK).fill(i + 1);
    assembler.add(start, value, value);
  });
  expect(assembler.beat[0]).toBe(1);
  expect(assembler.beat[1481]).toBe(1); // chunk 0 covers frames 0 ... 1487
  expect(assembler.beat[1487]).toBe(1);
  expect(assembler.beat[1488]).toBe(2);
  expect(assembler.beat[frames - 1]).toBe(3);
  expect(Array.from(assembler.beat).every((v) => v > 0)).toBe(true);
});

test("a single short chunk fills the whole piece", () => {
  const assembler = new FrameAssembler(100);
  const { rows } = chunkInput(new Float32Array(100 * MEL_BANDS), 100, -BORDER);
  assembler.add(-BORDER, new Float32Array(rows).fill(3), new Float32Array(rows).fill(-3));
  expect(Array.from(assembler.beat).every((v) => v === 3)).toBe(true);
  expect(Array.from(assembler.downbeat).every((v) => v === -3)).toBe(true);
});

// ---- peak picking (Postprocessor "minimal")

const track = (frames: number, peaks: Record<number, number>) => Float32Array.from({ length: frames }, (_, i) => peaks[i] ?? -5);

test("peaks above 0 that are the maximum of +-3 frames become times at 50 frames per second", () => {
  const { beats } = beatsFromLogits(track(100, { 10: 4, 35: 2, 60: 1 }), track(100, {}));
  expect(beats).toEqual([0.2, 0.7, 1.2]);
});

test("a peak at or below 0 is dropped, and a smaller peak within 3 frames of a larger one is dropped", () => {
  expect(beatsFromLogits(track(50, { 10: 0 }), track(50, {})).beats).toEqual([]);
  expect(beatsFromLogits(track(50, { 10: 3, 12: 2 }), track(50, {})).beats).toEqual([0.2]);
  // four frames apart both survive
  expect(beatsFromLogits(track(50, { 10: 3, 14: 2 }), track(50, {})).beats).toEqual([0.2, 0.28]);
});

test("a flat top merges to the mean frame, and peaks at the edges count", () => {
  expect(beatsFromLogits(track(50, { 10: 3, 11: 3 }), track(50, {})).beats).toEqual([10.5 / 50]);
  expect(beatsFromLogits(track(50, { 0: 3, 49: 3 }), track(50, {})).beats).toEqual([0, 0.98]);
});

test("a downbeat moves to the nearest beat, earlier beat on a tie, and duplicates collapse", () => {
  const beat = track(200, { 0: 3, 50: 3, 100: 3, 150: 3 });
  expect(beatsFromLogits(beat, track(200, { 48: 2, 99: 2, 101: 1 })).downbeats).toEqual([1, 2]);
  expect(beatsFromLogits(beat, track(200, { 25: 2 })).downbeats).toEqual([0]);
  expect(beatsFromLogits(track(50, {}), track(50, { 20: 2 })).downbeats).toEqual([0.4]);
});

// ---- tempo candidates

const grid = (bpm: number, count: number, jitter = 0) => Array.from({ length: count }, (_, i) => i * (60 / bpm) + (i % 2 ? jitter : 0));

test("a steady beat gives its tempo first, then the double and the half", () => {
  const candidates = tempoCandidates(grid(120, 40));
  expect(candidates[0].bpm).toBeCloseTo(120, 3);
  expect(candidates[0].weight).toBe(1);
  expect(candidates.map((c) => Math.round(c.bpm))).toEqual([120, 240, 60]);
  expect(candidates[1].weight).toBe(0.5);
});

test("beats on the 20 ms grid still read within 1% over a bar of 8 beats", () => {
  const quantised = grid(140, 80).map((t) => Math.round(t * 50) / 50);
  const [main] = tempoCandidates(quantised);
  expect(Math.abs(main.bpm - 140) / 140).toBeLessThan(0.01);
});

test("a tempo change gives both tempos, the longer one first", () => {
  const first = grid(100, 30);
  const second = grid(150, 12).map((t) => t + first[first.length - 1] + 0.4);
  const candidates = tempoCandidates([...first, ...second]);
  expect(Math.round(candidates[0].bpm)).toBe(100);
  expect(candidates.some((c) => Math.abs(c.bpm - 150) < 2)).toBe(true);
  expect(candidates.every((c, i) => i === 0 || c.weight <= candidates[i - 1].weight)).toBe(true);
});

test("octave readings outside 30-300 BPM are not offered, and an observed double is not listed twice", () => {
  expect(tempoCandidates(grid(200, 40)).map((c) => Math.round(c.bpm))).toEqual([200, 100]);
  const mixed = [...grid(60, 20), ...grid(120, 20).map((t) => t + 30)];
  const bpms = tempoCandidates(mixed).map((c) => Math.round(c.bpm));
  expect(new Set(bpms).size).toBe(bpms.length);
});

test("fewer than two beats give no candidates; two beats give one tempo", () => {
  expect(tempoCandidates([])).toEqual([]);
  expect(tempoCandidates([1])).toEqual([]);
  expect(tempoCandidates([1, 1.5])[0].bpm).toBeCloseTo(120, 6);
});
