import { describe, expect, test } from "vitest";
import { HAIRPIN_OPEN, hairpinOpenings, hairpinStrokes } from "../src/hairpin";

const shape = (x1: number, extra: object = {}) => ({ x0: 100, x1: 100 + x1, y: 200, crescendo: true, ...extra });
const gap = (s: ReturnType<typeof hairpinStrokes>, end: "Left" | "Right") =>
  end === "Left" ? s.lower[0][1] - s.upper[0][1] : s.lower[1][1] - s.upper[1][1];

describe("hairpin geometry", () => {
  test("the open end is the same height for a short and a very long hairpin (about one staff space of 10 px)", () => {
    for (const length of [40, 120, 300, 900]) {
      const s = hairpinStrokes(shape(length));
      expect(gap(s, "Right")).toBeCloseTo(HAIRPIN_OPEN, 6);
    }
    expect(HAIRPIN_OPEN).toBeGreaterThanOrEqual(10);
    expect(HAIRPIN_OPEN).toBeLessThanOrEqual(12);
  });

  test("the strokes meet in a point at the closed end and are symmetric about the middle line", () => {
    const cresc = hairpinStrokes(shape(500));
    expect(cresc.upper[0]).toEqual(cresc.lower[0]);
    expect(cresc.upper[1][1] - 200).toBeCloseTo(-(cresc.lower[1][1] - 200), 6);
    const dim = hairpinStrokes(shape(500, { crescendo: false }));
    expect(dim.upper[1]).toEqual(dim.lower[1]);
    expect(gap(dim, "Left")).toBeCloseTo(HAIRPIN_OPEN, 6);
  });

  test("the strokes converge: they are never parallel, whatever the length", () => {
    const s = hairpinStrokes(shape(900));
    expect(gap(s, "Right")).toBeGreaterThan(gap(s, "Left") + 5);
  });

  test("a piece that goes on after a system break ends part open, and the piece after it starts part open", () => {
    const before = hairpinOpenings({ crescendo: true, continues: true });
    const after = hairpinOpenings({ crescendo: true, continued: true });
    expect(before.left).toBe(0);
    expect(before.right).toBeGreaterThan(0);
    expect(before.right).toBeLessThan(HAIRPIN_OPEN);
    expect(after.left).toBeGreaterThan(0);
    expect(after.left).toBeLessThan(HAIRPIN_OPEN);
    expect(after.right).toBe(HAIRPIN_OPEN);
    // The edge the two pieces share is open by the same amount, so the swell reads as one.
    expect(before.right).toBeCloseTo(after.left, 6);
  });

  test("a diminuendo mirrors that: open at the start, part open where it is cut, closed at its end", () => {
    const before = hairpinOpenings({ crescendo: false, continues: true });
    const after = hairpinOpenings({ crescendo: false, continued: true });
    expect(before.left).toBe(HAIRPIN_OPEN);
    expect(before.right).toBeGreaterThan(0);
    expect(before.right).toBeLessThan(HAIRPIN_OPEN);
    expect(after.right).toBe(0);
    expect(after.left).toBeCloseTo(before.right, 6);
  });

  test("a middle piece (three systems) still narrows or widens toward the right direction", () => {
    const c = hairpinOpenings({ crescendo: true, continued: true, continues: true });
    expect(c.right).toBeGreaterThan(c.left);
    const d = hairpinOpenings({ crescendo: false, continued: true, continues: true });
    expect(d.left).toBeGreaterThan(d.right);
    expect(Math.max(c.left, c.right, d.left, d.right)).toBeLessThan(HAIRPIN_OPEN);
  });
});
