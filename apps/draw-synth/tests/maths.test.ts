import { describe, expect, it } from "vitest";
import { SR, besselJ, fmComponents, isClick, score, toneAmp } from "../src/measure/maths";

const tone = (f: number, a: number, n: number) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / SR));

describe("measurement maths", () => {
  it("Bessel functions match known values", () => {
    expect(besselJ(0, 1)).toBeCloseTo(0.7651976866, 6);
    expect(besselJ(1, 1)).toBeCloseTo(0.4400505857, 6);
    expect(besselJ(2, 3)).toBeCloseTo(0.4860912606, 6);
    expect(besselJ(-1, 2)).toBeCloseTo(-besselJ(1, 2), 8);
  });

  it("toneAmp reads the amplitude of a tone and ignores another", () => {
    const y = tone(440, 0.3, SR);
    expect(toneAmp(y, 440, 4800, 40000)).toBeCloseTo(0.3, 3);
    expect(toneAmp(y, 880, 4800, 40000)).toBeLessThan(1e-3);
  });

  it("fm components at ratio 1: orders that land on the same frequency add with their sign", () => {
    const c = fmComponents(1, 2, 12);
    const at = (f: number) => c.find((x) => Math.abs(x.f - f) < 1e-6)!;
    expect(at(1).amp).toBeCloseTo(Math.abs(besselJ(0, 2) - besselJ(2, 2)), 6); // orders 0 and -2 (which lands on -1)
    expect(at(2).amp).toBeCloseTo(Math.abs(besselJ(1, 2) + besselJ(3, 2)), 6); // orders 1 and -3
    expect(at(3).orders).toEqual([-4, 2]);
    expect(c.every((x) => x.f > 0)).toBe(true);
  });

  it("fm components at a fractional ratio sit on halves", () => {
    const c = fmComponents(0.5, 1.5, 8);
    expect(c.some((x) => Math.abs(x.f - 1.5) < 1e-9)).toBe(true);
    expect(c.some((x) => Math.abs(x.f - 0.5) < 1e-9)).toBe(true);
  });
});

describe("click scorer, with controls", () => {
  const n = SR / 2;
  const f = 130.81;
  const O = tone(f, 0.5, n);
  const Nw = Float32Array.from({ length: n }, (_, i) => Math.sign(Math.sin((2 * Math.PI * f * i) / SR)) * 0.4);
  const frame = 12000;
  const mix = (m: (i: number) => number) => Float32Array.from({ length: n }, (_, i) => (1 - m(i)) * O[i]! + m(i) * Nw[i]!);
  const fade = Math.round(0.005 * SR);

  it("a 5 ms crossfade is not a click", () => {
    const A = mix((i) => Math.min(1, Math.max(0, (i - frame) / fade)));
    const s = score(O, Nw, A, frame, 0.005);
    expect(isClick(s, "table")).toBe(false);
    expect(s.change).toBeGreaterThan(0.3);
  });

  it("a hard switch (positive control) is a click", () => {
    const A = mix((i) => (i >= frame ? 1 : 0));
    const s = score(O, Nw, A, frame, 0.005);
    expect(isClick(s, "table")).toBe(true);
    expect(s.dRel).toBeGreaterThan(0.5);
  });

  it("no change (negative control, judged against itself) is not a click", () => {
    expect(isClick(score(O, O, O, frame, 0.005), "table")).toBe(false);
  });

  it("the smooth-carrier rule flags a step on a sine and not a smooth change", () => {
    const stepped = Float32Array.from(O, (v, i) => (i >= frame ? v + 0.3 : v));
    expect(isClick(score(O, O, stepped, frame, 0.005), "smoothCarrier")).toBe(true);
    const gentle = Float32Array.from(O, (v, i) => v * (1 + 0.2 * Math.min(1, Math.max(0, (i - frame) / 2400))));
    expect(isClick(score(O, O, gentle, frame, 0.005), "smoothCarrier")).toBe(false);
  });
});
