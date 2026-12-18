import { describe, expect, it } from "vitest";
import { SR, besselJ, blendJump, fmComponents, isClick, readableFrame, score, toneAmp } from "../src/measure/maths";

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

describe("blend jump (the morph check), with controls", () => {
  const n = SR / 2;
  const f = 130.81;
  const O = tone(f, 0.5, n); // the notes with the blend at its old setting
  const Nw = Float32Array.from(O, (v, i) => 0.6 * v + 0.2 * Math.sin((2 * Math.PI * 3 * f * i) / SR)); // and at the new one: not a scaled copy
  const frame = 12000;
  const win = SR / 10;
  const mix = (m: (i: number) => number) => Float32Array.from(O, (v, i) => (1 - m(i)) * v + m(i) * Nw[i]!);
  const glide = (tauSamples: number) => (i: number) => (i < frame ? 0 : 1 - Math.exp(-(i - frame) / tauSamples));
  const jump = (A: Float32Array, at = readableFrame(O, Nw, frame, win)) => blendJump(O, Nw, A, at - 2, at + win);

  it("a 5 ms glide of the blend is not a click", () => {
    const s = score(O, Nw, mix(glide(0.005 * SR)), frame, 0.005, win);
    expect(jump(mix(glide(0.005 * SR)))).toBeLessThan(0.2);
    expect(isClick({ ...s, mStep: jump(mix(glide(0.005 * SR))) }, "linear")).toBe(false);
  });

  it("a hard switch of the blend (positive control) is a click, wherever the two sounds differ", () => {
    const A = mix((i) => (i >= frame ? 1 : 0));
    for (const at of [frame, frame + 17, frame + 40, frame + 61]) {
      const hard = mix((i) => (i >= readableFrame(O, Nw, at, win) ? 1 : 0));
      expect(jump(hard, at)).toBeGreaterThan(0.9);
    }
    expect(isClick({ ...score(O, Nw, A, frame, 0.005, win), mStep: jump(A) }, "linear")).toBe(true);
  });

  it("sees a switch that the neighbouring-sample rule is blind to", () => {
    // where N - O is near zero at the switch, no two consecutive samples are readable on both sides, so mStep stays 0 while the blend has jumped 0 -> 1
    let blind = 0;
    for (let at = frame; at < frame + 400; at += 3) {
      const A = mix((i) => (i >= at ? 1 : 0));
      const neighbour = score(O, Nw, A, at, 0.005, win).mStep;
      if (neighbour < 0.2 && blendJump(O, Nw, A, at - 2, at + win) > 0.9) blind++;
    }
    expect(blind).toBeGreaterThan(0);
  });

  it("an unchanged copy (negative control) is not a click", () => {
    expect(blendJump(O, O, O.slice(), frame - 2, frame + win)).toBe(0);
    expect(blendJump(O, Nw, O.slice(), frame - 2, frame + win)).toBe(0);
  });

  it("readableFrame moves a frame to where the sounds differ at least half as much as they ever do", () => {
    const at = readableFrame(O, Nw, frame, win);
    const peak = Math.max(...Array.from({ length: win }, (_, i) => Math.abs(Nw[frame + i]! - O[frame + i]!)));
    expect(at).toBeGreaterThanOrEqual(frame);
    expect(Math.abs(Nw[at]! - O[at]!)).toBeGreaterThanOrEqual(0.5 * peak);
    expect(readableFrame(O, O, frame, win)).toBe(frame);
  });
});
