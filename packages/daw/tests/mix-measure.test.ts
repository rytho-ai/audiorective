import { describe, expect, it } from "vitest";
import { measureSeam } from "../src/internal/mix-measure";

const sine = (frames: number, rate: number, frequency: number, amplitude: number) =>
  Float32Array.from({ length: frames }, (_, index) => amplitude * Math.sin((2 * Math.PI * frequency * index) / rate));

describe("seam measurement", () => {
  it("flags a discontinuity and leaves a continuous tone alone", () => {
    const rate = 48_000;
    const smooth = sine(rate, rate, 440, 0.5);
    expect(measureSeam([smooth], 24_000, rate).hasClick).toBe(false);
    const broken = smooth.slice();
    broken.fill(0, 24_000);
    broken.set(
      sine(24_000, rate, 440, 0.5).map((value) => value + 0.4),
      24_000,
    );
    expect(measureSeam([broken], 24_000, rate).hasClick).toBe(true);
    expect(measureSeam([new Float32Array(rate)], 24_000, rate)).toEqual({ jump: 0, localJump: 0, hasClick: false });
  });
});
