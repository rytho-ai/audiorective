import { describe, expect, test } from "vitest";
import { SCALE, noteIndexAt, noteCenter, cutoffAt, MIN_CUTOFF, MAX_CUTOFF } from "../../src/demos/pixi/scale";

describe("pixi scale mapping", () => {
  test("covers A2 to A4 in A minor pentatonic", () => {
    expect(SCALE.map((n) => n.name)).toEqual(["A2", "C3", "D3", "E3", "G3", "A3", "C4", "D4", "E4", "G4", "A4"]);
    expect(SCALE[0]!.freq).toBeCloseTo(110, 3);
    expect(SCALE.at(-1)!.freq).toBeCloseTo(440, 3);
  });
  test("x snaps to columns and clamps at the edges", () => {
    expect(noteIndexAt(-1)).toBe(0);
    expect(noteIndexAt(0)).toBe(0);
    expect(noteIndexAt(1)).toBe(SCALE.length - 1);
    expect(noteIndexAt(2)).toBe(SCALE.length - 1);
    for (let i = 0; i < SCALE.length; i++) expect(noteIndexAt(noteCenter(i))).toBe(i);
  });
  test("y maps top to bright and bottom to dark", () => {
    expect(cutoffAt(0)).toBeCloseTo(MAX_CUTOFF);
    expect(cutoffAt(1)).toBeCloseTo(MIN_CUTOFF);
    expect(cutoffAt(0.5)).toBeGreaterThan(cutoffAt(0.8));
  });
});
