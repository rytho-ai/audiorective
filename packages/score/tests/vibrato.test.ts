import { describe, expect, it } from "vitest";
import { INSTRUMENTS } from "../src/instruments";
import { naturalVibratoCurve } from "../src/vibrato";

const beatsPerSecond = 2; // 120 bpm

describe("natural vibrato curve", () => {
  it("starts after its delay at every depth: the curve is flat before it", () => {
    for (const id of ["flute", "trumpet", "violin", "viola", "cello", "soprano"] as const) {
      const v = INSTRUMENTS[id].vibrato!;
      const curve = naturalVibratoCurve(6, beatsPerSecond, v);
      const before = curve.filter((p) => p.time / beatsPerSecond < v.delay - 1e-9);
      expect(
        before.every((p) => p.value === 0),
        id,
      ).toBe(true);
      expect(
        curve.some((p) => p.value !== 0),
        id,
      ).toBe(true);
    }
  });
});
