import { describe, expect, it } from "vitest";
import { BassStrings, mtof } from "../src/bass-model.js";

const sr = 48000;
type Cv = [gate: number, midi: number, velocity: number];
/** Renders `seconds` of the strings; `play` gives string i's control signals at time t. */
function render(seconds: number, play: (t: number, string: number) => Cv | undefined) {
  const bass = new BassStrings(sr);
  const out = new Float32Array(Math.round(seconds * sr));
  for (let n = 0; n < out.length; n++) {
    for (let i = 0; i < 4; i++) {
      const cv = play(n / sr, i);
      if (cv) bass.control(i, ...cv);
    }
    out[n] = bass.sample();
  }
  return { out, bass };
}
const one = (string: number, f: (t: number) => Cv) => (t: number, i: number) => (i === string ? f(t) : undefined);
const rms = (x: Float32Array, from: number, to: number) => {
  let s = 0;
  for (let i = Math.round(from * sr); i < to * sr; i++) s += x[i]! ** 2;
  return Math.sqrt(s / Math.round((to - from) * sr));
};
function pitch(x: Float32Array, from: number, near: number) {
  const base = Math.round(from * sr),
    size = Math.round(0.2 * sr);
  let best = -Infinity,
    lag = 0;
  for (let L = Math.floor(sr / near / 1.06); L <= (sr / near) * 1.06; L++) {
    let s = 0,
      e = 0;
    for (let i = 0; i < size; i++) {
      s += x[base + i]! * x[base + i + L]!;
      e += x[base + i + L]! ** 2;
    }
    const v = s / Math.sqrt(e || 1);
    if (v > best) {
      best = v;
      lag = L;
    }
  }
  return 1200 * Math.log2(sr / lag / near);
}

describe("bass model", () => {
  it("plays all four strings in tune, open and fretted", () => {
    for (const [string, midi] of [
      [0, 29],
      [1, 33],
      [2, 45],
      [3, 55],
    ] as const) {
      const { out } = render(
        0.8,
        one(string, () => [1, midi, 0.8]),
      );
      expect(Math.abs(pitch(out, 0.3, mtof(midi)))).toBeLessThan(12);
      expect(rms(out, 0.05, 0.4)).toBeGreaterThan(0.03);
      expect(Math.max(...out.subarray(0, 24000).map(Math.abs))).toBeLessThan(1);
    }
  });

  it("slides and hammers without a new pluck", () => {
    // a glide from A2 to C3 over 0.1 s, and a jump on another render
    const slide = render(
      1.2,
      one(2, (t) => [1, 45 + 3 * Math.min(1, Math.max(0, (t - 0.4) / 0.1)), 0.8]),
    ).out;
    const hammer = render(
      1.2,
      one(2, (t) => [1, t < 0.4 ? 45 : 48, 0.8]),
    ).out;
    for (const x of [slide, hammer]) {
      expect(Math.abs(pitch(x, 0.15, mtof(45)))).toBeLessThan(12);
      expect(Math.abs(pitch(x, 0.65, mtof(48)))).toBeLessThan(12);
      // no attack: the level just after the change is that of the ringing string
      expect(rms(x, 0.41, 0.47)).toBeLessThan(1.5 * rms(x, 0.33, 0.39));
    }
  });

  it("damps a released string and keeps a ghost note short", () => {
    const released = render(
      1.2,
      one(1, (t) => [t < 0.5 ? 1 : 0, 33, 0.8]),
    ).out;
    expect(rms(released, 0.9, 1.1)).toBeLessThan(0.002 * rms(released, 0.2, 0.4));
    const ghost = render(
      0.8,
      one(1, () => [1, 33, 0.14]),
    ).out;
    expect(rms(ghost, 0, 0.05)).toBeGreaterThan(0.003);
    expect(rms(ghost, 0.3, 0.5)).toBeLessThan(0.02 * rms(ghost, 0, 0.05));
  });

  it("sounds the index and middle fingers differently, and never the same twice", () => {
    const twice = render(
      3,
      one(1, (t) => [t % 1 < 0.6 ? 1 : 0, 33, 0.8]),
    ).out;
    const part = (k: number) => twice.subarray(k * sr, k * sr + 9600);
    const gap = (a: Float32Array, b: Float32Array) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]!) ** 2, 0) / a.length);
    // index, middle, index
    expect(gap(part(0), part(1))).toBeGreaterThan(0.01);
    expect(gap(part(0), part(2))).toBeGreaterThan(0.001);
  });

  it("is silent at rest and repeatable, and a string that has died away is no longer computed", () => {
    expect(render(0.2, () => [0, 60, 0]).out.every((v) => v === 0)).toBe(true);
    const play = (t: number, i: number): Cv => [t % 1 < 0.9 ? 1 : 0, [29, 36, 41, 47][i]!, 0.8];
    expect(render(0.3, play).out).toEqual(render(0.3, play).out);
    const { bass, out } = render(3, (t, i) => [t < 0.3 ? 1 : 0, [29, 36, 41, 47][i]!, 0.8]);
    expect(rms(out, 0.1, 0.3)).toBeGreaterThan(0.01);
    expect(bass.sounding).toBe(0);
    expect(bass.sample()).toBe(0);
  });
});

it("damps a clipped stroke earlier than a held note on the same string", () => {
  const stroke = (short: boolean) => {
    const bass = new BassStrings(sr);
    bass.pluck(1, 33, 0.8, short);
    return Float32Array.from({ length: sr * 0.18 }, () => bass.sample());
  };
  const long = stroke(false),
    short = stroke(true);
  expect(rms(short, 0.01, 0.04)).toBeGreaterThan(0.01);
  expect(rms(short, 0.09, 0.14)).toBeLessThan(rms(long, 0.09, 0.14) * 0.9);
});
