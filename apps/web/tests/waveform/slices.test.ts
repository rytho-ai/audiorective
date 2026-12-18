import { expect, test } from "vitest";
import { evenBoundaries, moveBoundary, sliceRange, transientBoundaries } from "../../src/demos/waveform/slices";

test("even boundaries split the duration into equal slices", () => {
  const b = evenBoundaries(4, 8);
  expect(b).toHaveLength(9);
  expect(b[0]).toBe(0);
  expect(b[8]).toBe(4);
  expect(b[3]).toBeCloseTo(1.5);
});

test("transient boundaries land on loud attacks", () => {
  const sr = 8000;
  const data = new Float32Array(sr * 4);
  const hits = [0.5, 1.1, 1.7, 2.4, 3.0];
  for (const t of hits) for (let i = 0; i < 800; i++) data[Math.round(t * sr) + i] = Math.exp(-i / 200) * (i % 2 ? 1 : -1);
  const b = transientBoundaries(data, sr, 6);
  expect(b).toHaveLength(7);
  expect(b[0]).toBe(0);
  expect(b[6]).toBeCloseTo(4);
  for (const t of hits) expect(b.some((x) => Math.abs(x - t) < 0.03)).toBe(true);
  expect([...b].sort((x, y) => x - y)).toEqual(b);
});

test("silence still gives the requested number of slices", () => {
  const b = transientBoundaries(new Float32Array(8000 * 2), 8000, 8);
  expect(b).toHaveLength(9);
  for (let i = 1; i < b.length; i++) expect(b[i]).toBeGreaterThan(b[i - 1]);
});

test("moving an edge stays between its neighbours and never moves the ends", () => {
  const b = evenBoundaries(8, 8);
  expect(moveBoundary(b, 3, 3.5)[3]).toBe(3.5);
  expect(moveBoundary(b, 3, 99)[3]).toBeLessThan(b[4]);
  expect(moveBoundary(b, 3, -5)[3]).toBeGreaterThan(b[2]);
  expect(moveBoundary(b, 0, 0.5)).toEqual(b);
  expect(moveBoundary(b, 8, 7.5)).toEqual(b);
});

test("slice range gives offset and length", () => {
  expect(sliceRange([0, 1, 3], 1)).toEqual({ offset: 1, duration: 2 });
});
