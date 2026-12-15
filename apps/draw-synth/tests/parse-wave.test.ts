import { describe, expect, it } from "vitest";
import { parseWave } from "../src/mcp";
import { harmonics } from "../src/engine/wave";

describe("set_wave argument parsing", () => {
  it("takes exactly one of points, preset, harmonics", () => {
    expect(() => parseWave({}, "t")).toThrow(/exactly one/);
    expect(() => parseWave({ preset: 0, harmonics: [1] }, "t")).toThrow(/exactly one/);
  });
  it("refuses a bad preset, a short points array and an out-of-range value, with the allowed range", () => {
    expect(() => parseWave({ preset: "tuba" }, "t")).toThrow(/preset must be/);
    expect(() => parseWave({ points: [0, 1] }, "t")).toThrow(/exactly 256/);
    expect(() => parseWave({ points: Array(256).fill(2) }, "t")).toThrow(/outside -1 to 1/);
    expect(() => parseWave({ harmonics: [1.5] }, "t")).toThrow(/outside 0 to 1/);
  });
  it("accepts a preset by name, by English alias and by index", () => {
    expect(parseWave({ preset: "Square" }, "t").preset).toBe(1);
    expect(parseWave({ preset: "saw" }, "t").preset).toBe(2);
    expect(parseWave({ preset: 5 }, "t").preset).toBe(5);
  });
  it("builds a wave from harmonics and scales a set that would leave the dish, keeping the ratios", () => {
    const quiet = parseWave({ harmonics: [0.4, 0, 0.2] }, "t");
    const h = harmonics(quiet.points).amp;
    expect(h[0]).toBeCloseTo(0.4, 4);
    expect(h[2]).toBeCloseTo(0.2, 4);
    expect(quiet.scaledBy).toBeUndefined();
    const loud = parseWave({ harmonics: [1, 1, 1, 1] }, "t");
    expect(loud.scaledBy).toBeLessThan(1);
    expect(Math.max(...loud.points.map(Math.abs))).toBeCloseTo(1, 4);
    const hl = harmonics(loud.points).amp;
    expect(hl[0]! / hl[3]!).toBeCloseTo(1, 4);
  });
});
