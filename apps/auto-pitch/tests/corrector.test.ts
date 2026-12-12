import { describe, expect, test } from "vitest";
import { loopLagMs, pitchAt, ShiftGlide, type TimedPitch } from "../src/engine/corrector";
import { median, nearestScaleNote, percentile } from "../src/engine/pitch-math";

const ramp = (n: number, dt: number, f: (t: number) => number | null): TimedPitch[] =>
  Array.from({ length: n }, (_, i) => ({ time: i * dt, midi: f(i * dt) }));

describe("loopLagMs", () => {
  test("is half the shifter delay minus 10 ms, never negative", () => {
    expect(loopLagMs(40)).toBe(10);
    expect(loopLagMs(80)).toBe(30);
    expect(loopLagMs(10)).toBe(0);
    expect(loopLagMs(0)).toBe(0);
  });
});

describe("pitchAt", () => {
  test("an empty history has no pitch", () => {
    expect(pitchAt([], 1)).toBeNull();
  });

  test("a query inside the history returns the reading that holds at that time", () => {
    const h = ramp(10, 0.005, (t) => 60 + t * 100);
    expect(pitchAt(h, 0.021)).toBeCloseTo(60 + 0.02 * 100);
  });

  test("a query past the newest reading extends along the slope", () => {
    const h = ramp(10, 0.005, (t) => 60 + t * 20); // 20 semitones per second
    const newest = h[h.length - 1]!;
    expect(pitchAt(h, newest.time + 0.01)).toBeCloseTo(newest.midi! + 0.2, 5);
  });

  test("the lead is capped at half a semitone", () => {
    const h = ramp(10, 0.005, (t) => 60 + t * 2000);
    const newest = h[h.length - 1]!;
    expect(pitchAt(h, newest.time + 0.05)).toBeCloseTo(newest.midi! + 0.5, 5);
  });

  test("an unvoiced reading gives null, and the slope never reaches across one", () => {
    const h: TimedPitch[] = [
      { time: 0, midi: 50 },
      { time: 0.005, midi: null },
      { time: 0.01, midi: 60 },
    ];
    expect(pitchAt(h, 0.006)).toBeNull();
    expect(pitchAt(h, 0.02)).toBe(60); // one voiced reading: no slope
  });
});

describe("ShiftGlide", () => {
  test("instant speed shifts exactly onto the scale note", () => {
    const g = new ShiftGlide();
    const r = g.update(0.01, 60.3, 0, "chromatic", 0);
    expect(r.target).toBe(60);
    expect(r.shift).toBeCloseTo(-0.3, 10);
  });

  test("after unvoiced time the shift relaxes toward 0", () => {
    const g = new ShiftGlide();
    g.update(0.01, 60.3, 0, "chromatic", 0);
    for (let i = 0; i < 100; i++) g.update(0.02, null, 0, "chromatic", 0);
    expect(Math.abs(g.shift)).toBeLessThan(0.01);
  });
});

describe("pitch-math", () => {
  test("nearestScaleNote follows the scale", () => {
    expect(nearestScaleNote(61.2, 0, "major")).toBeCloseTo(62, 5);
    expect(nearestScaleNote(61.2, 0, "chromatic")).toBeCloseTo(61, 5);
  });
  test("median and percentile", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBeNull();
    expect(percentile([1, 2, 3, 4, 5], 0.9)).toBeGreaterThanOrEqual(4);
  });
});
