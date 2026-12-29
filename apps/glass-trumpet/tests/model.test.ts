import { describe, expect, it } from "vitest";
import { LiveTrumpet } from "../src/model.js";

// Measure the waveform at the bell independently of the lip pitch tracker.
// A strong correlation near the expected period rules out noise and dropouts.
function expectNote(x: Float32Array, sr: number, note: number) {
  const expected = sr / (440 * 2 ** ((note - 69) / 12));
  let best = 0,
    period = 0;
  for (let lag = Math.floor(expected * 0.8); lag <= Math.ceil(expected * 1.2); lag++) {
    let cross = 0,
      power = 0;
    for (let i = x.length - 3072; i < x.length; i++) {
      const a = x[i],
        b = x[i - lag];
      cross += 2 * a * b;
      power += a * a + b * b;
    }
    if (cross / power > best) {
      best = cross / power;
      period = lag;
    }
  }
  expect(x.every(Number.isFinite)).toBe(true);
  expect(Math.max(...x.subarray(-3072))).toBeGreaterThan(0.01);
  expect(best).toBeGreaterThan(0.8);
  expect(Math.abs(1200 * Math.log2(period / expected))).toBeLessThan(30);
}

describe.each([44100, 48000])("Glass Trumpet at %i Hz", (sr) => {
  it("keeps the same breath through a valve change and a partial bend", () => {
    const voice = new LiveTrumpet(sr);
    const play = (note: number, breath: number) => Float32Array.from({ length: Math.round(0.55 * sr) }, () => voice.sample(note, breath));
    expect(voice.sample(0, 0)).toBe(0);
    expectNote(play(65, 0.67), sr, 65);
    voice.sample(63, 0.67);
    expect(voice.horn.embouchure.attack).toBeLessThan(0.01);
    expectNote(play(63, 0.67), sr, 63);
    expectNote(play(63.4, 0.69), sr, 63.4);
    const tail = play(0, 0);
    expect(Math.max(...tail.subarray(-1024).map(Math.abs))).toBeLessThan(0.0001);
    voice.sample(65, 0.67);
    expect(voice.horn.embouchure.attack).toBeGreaterThan(0.9);
  });
  it("settles on the lowest valve combination and repeated low open notes", () => {
    const low = new LiveTrumpet(sr);
    expectNote(
      Float32Array.from({ length: sr }, () => low.sample(52, 0.65)),
      sr,
      52,
    );
    const voice = new LiveTrumpet(sr);
    for (const level of [0.71, 0.68]) {
      const n = Math.round(0.315 * 0.81 * sr);
      const note = Float32Array.from({ length: n }, (_, i) => {
        const t = i / n;
        const shape = t < 0.33 ? 0.98 + (0.075 * t) / 0.33 : t < 0.66 ? 1.055 - (0.03 * (t - 0.33)) / 0.33 : 1.025 - (0.075 * (t - 0.66)) / 0.34;
        return voice.sample(58, Math.fround(level * shape));
      });
      expectNote(note, sr, 58);
      for (let i = n; i < 0.315 * sr; i++) voice.sample(0, 0);
    }
  });
});
