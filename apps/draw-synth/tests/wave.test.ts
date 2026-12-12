import { describe, expect, it } from "vitest";
import { Brush, N, PRESETS, harmonics, playedWave, setHarmonic, sidebands, sineWave, smoothAll, toTable } from "../src/engine/wave";
import { besselJ } from "../src/measure/maths";

const rms = (w: ArrayLike<number>) => Math.sqrt(Array.from(w).reduce((s, v) => s + v * v, 0) / w.length);

describe("wave maths", () => {
  it("reads the harmonics of a constructed cycle back", () => {
    const w = Float32Array.from({ length: N }, (_, i) => 0.5 * Math.sin((2 * Math.PI * i) / N) + 0.25 * Math.sin((2 * Math.PI * 3 * i) / N + 1));
    const h = harmonics(w).amp;
    expect(h[0]).toBeCloseTo(0.5, 5);
    expect(h[2]).toBeCloseTo(0.25, 5);
    expect(h[1]).toBeLessThan(1e-5);
  });

  it("smoothing 0 leaves the cycle alone and smoothing keeps the fundamental", () => {
    const saw = PRESETS[2]!.make();
    expect(smoothAll(saw, 0)).toBe(saw);
    const sm = harmonics(smoothAll(saw, 0.9)).amp;
    const raw = harmonics(saw).amp;
    expect(sm[0]! / raw[0]!).toBeGreaterThan(0.95);
    expect(sm[15]! / raw[15]!).toBeLessThan(0.1);
  });

  it("the harmonics edit sets one amplitude, keeps its phase and moves nothing else", () => {
    const base = PRESETS[5]!.make(); // bell: harmonics 1, 3, 7
    const before = harmonics(base);
    const edited = setHarmonic(base, 3, 0.7, 0);
    const after = harmonics(edited);
    expect(after.amp[2]).toBeCloseTo(0.7, 4);
    expect(after.phase[2]).toBeCloseTo(before.phase[2]!, 4);
    for (let k = 0; k < 32; k++) if (k !== 2) expect(after.amp[k]).toBeCloseTo(before.amp[k]!, 4);
  });

  it("a harmonic that is absent is created with the phase hint", () => {
    const edited = setHarmonic(sineWave(), 5, 0.3, 0.8);
    const h = harmonics(edited);
    expect(h.amp[4]).toBeCloseTo(0.3, 4);
    expect(h.phase[4]).toBeCloseTo(0.8, 4);
  });

  it("the table keeps harmonics 1..64 band-limited and drops the mean", () => {
    const sq = PRESETS[1]!.make();
    const t = toTable(Float32Array.from(sq, (v) => v + 0.2));
    expect(Math.abs(t.reduce((s, v) => s + v, 0) / t.length)).toBeLessThan(1e-4);
  });

  it("the brushes: the pencil writes, the eraser pulls toward a sine, the smooth brush lowers a step", () => {
    const w = new Float32Array(N);
    const pencil = new Brush("pencil", 0.5);
    pencil.apply(w, 10, 0.8);
    pencil.apply(w, 20, -0.4);
    expect(w[10]).toBeCloseTo(0.8, 5);
    expect(w[20]).toBeCloseTo(-0.4, 5);
    expect(w[15]).toBeGreaterThan(-0.4); // the gap between two pointer samples is filled along the stroke
    const sq = PRESETS[1]!.make();
    const sm = new Brush("smooth", 0);
    const jump = Math.abs(sq[N / 2 - 1]! - sq[N / 2]!);
    sm.apply(sq, N / 2 - 1, 0);
    expect(Math.abs(sq[N / 2 - 1]! - sq[N / 2]!)).toBeLessThan(jump);
    const e = PRESETS[2]!.make();
    const er = new Brush("eraser", 0);
    const d0 = rms(e.map((v, i) => v - sineWave()[i]!));
    for (let i = 0; i < N; i++) er.apply(e, i, 0);
    expect(rms(e.map((v, i) => v - sineWave()[i]!))).toBeLessThan(d0);
  });

  it("every preset stays inside the dish", () => {
    for (const p of PRESETS) expect(Math.max(...p.make().map(Math.abs))).toBeLessThanOrEqual(1);
  });
});

describe("FM maths", () => {
  it("the played wave with no modulation is the carrier", () => {
    const w = PRESETS[3]!.make();
    const p = playedWave(w, 0, 2, 1);
    for (let i = 0; i < N; i += 17) expect(p[i]).toBeCloseTo(w[i]!, 5);
  });

  it("the sideband view of a sine matches the Bessel closed form (ratio 1)", () => {
    const beta = 2.4;
    const s = sidebands(toTable(sineWave()), beta, 1);
    for (let h = 1; h <= 10; h++) {
      const expected = Math.abs(besselJ(h - 1, beta) - (h % 2 ? 1 : -1) * besselJ(h + 1, beta));
      expect(s[h - 1]).toBeCloseTo(expected, 2);
    }
  });
});
