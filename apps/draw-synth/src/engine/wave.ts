// Pure wave maths: presets, brushes, history, spectrum, band-limited tables. No audio objects in here.
//
// The drawn wave is 256 points of one cycle. Playing it goes through a Spectrum (harmonic cosine/sine coefficients),
// so a later phase can set the wave from harmonic amplitudes and add a phase modulator without touching the brushes
// or the voice bank: anything that can produce a Spectrum can be played (see tablesFromSpectrum).
// P2 adds the harmonic brushes (edit one harmonic of the cycle, leave the rest) and the FM view maths (fmCycle, fmSpokes).
import { fft } from "@audiorective/analysis/dsp";

export const NP = 256; // points in the drawn cycle (the shell's resolution)
export const TL = 1024; // points per playback table
export const NH = 128; // harmonics kept (the 256-point cycle has no more)
export const PEAK_GUARD = 3;
export const SINE_AMP = 0.85; // the reference sine (the shell draws its faint ring at 0.85)
export const NOTES = [130.8128, 146.8324, 164.8138, 195.9977, 220.0, 261.6256]; // C3 D3 E3 G3 A3 C4 (slots 1..6)
export const NOTE_NAMES = ["C", "D", "E", "G", "A", "Ċ"];

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mod = (n: number, m: number) => ((n % m) + m) % m;

export function sinePoints(): Float32Array {
  const w = new Float32Array(NP);
  for (let i = 0; i < NP; i++) w[i] = SINE_AMP * Math.sin((i / NP) * TAU);
  return w;
}

const frac = (i: number) => i / NP;
export const PRESETS: { name: string; fn: (p: number) => number }[] = [
  { name: "正弦", fn: (p) => SINE_AMP * Math.sin(p * TAU) },
  { name: "鋸齒", fn: (p) => 0.9 * (1 - 2 * p) },
  { name: "方波", fn: (p) => (p < 0.5 ? 0.8 : -0.8) },
  { name: "三角", fn: (p) => 0.9 * (p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4) },
  { name: "窄脈衝", fn: (p) => (p < 0.18 ? 0.85 : -0.3) },
  {
    name: "風琴",
    fn: (p) =>
      0.42 *
      (Math.sin(p * TAU) + 0.7 * Math.sin(2 * p * TAU) + 0.5 * Math.sin(3 * p * TAU) + 0.35 * Math.sin(4 * p * TAU) + 0.22 * Math.sin(6 * p * TAU)),
  },
];

export function presetPoints(i: number): Float32Array {
  const w = new Float32Array(NP);
  const f = PRESETS[mod(i, PRESETS.length)]!.fn;
  for (let k = 0; k < NP; k++) w[k] = clamp(f(frac(k)), -1, 1);
  return w;
}

// ---------------------------------------------------------------- brushes
export type Brush = "pencil" | "fuzz" | "smooth" | "eraser";
export interface BrushKnobs {
  fuzz: number; // 0..1, the 毛邊 knob
}
const REF = sinePoints();

/** The cyclic points from (i0) to (i1) by the shorter way round, each with the interpolated value. */
function* along(i0: number, v0: number, i1: number, v1: number, N = NP): Generator<[number, number]> {
  let d = mod(i1 - i0, N);
  if (d > N / 2) d -= N;
  const n = Math.abs(d);
  for (let s = 0; s <= n; s++) yield [mod(i0 + Math.sign(d) * s, N), n === 0 ? v1 : v0 + ((v1 - v0) * s) / n];
}

export function applyBrush(
  w: Float32Array,
  brush: Brush,
  knobs: BrushKnobs,
  from: { index: number; value: number } | null,
  to: { index: number; value: number },
): void {
  const a = from ?? to;
  for (const [idx, v] of along(a.index, a.value, to.index, to.value)) {
    if (brush === "pencil") w[idx] = clamp(v, -1, 1);
    else if (brush === "fuzz") {
      // jagged hair around the stroke, its height set by the knob
      for (let j = -3; j <= 3; j++) {
        const k = mod(idx + j, NP);
        w[k] = clamp(w[k]! + (Math.random() * 2 - 1) * (0.1 + knobs.fuzz * 0.5) * (1 - Math.abs(j) / 4), -1, 1);
      }
    } else if (brush === "smooth") {
      const src = Float32Array.from(w);
      for (let j = -4; j <= 4; j++) {
        const k = mod(idx + j, NP);
        let s = 0;
        for (let q = -3; q <= 3; q++) s += src[mod(k + q, NP)]!;
        w[k] = w[k]! + (s / 7 - w[k]!) * 0.6 * (1 - Math.abs(j) / 6);
      }
    } else {
      // eraser: pull back toward the reference sine
      for (let j = -6; j <= 6; j++) {
        const k = mod(idx + j, NP);
        w[k] = w[k]! + (REF[k]! - w[k]!) * 0.55 * (1 - Math.abs(j) / 8);
      }
    }
  }
}

// ---------------------------------------------------------------- history
export interface Snapshot {
  wave: Float32Array;
  preset: number;
  edited: boolean;
}
export class History {
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  push(s: Snapshot) {
    this.past.push({ ...s, wave: Float32Array.from(s.wave) });
    if (this.past.length > 200) this.past.shift();
    this.future.length = 0;
  }
  undo(cur: Snapshot): Snapshot | null {
    const p = this.past.pop();
    if (!p) return null;
    this.future.push({ ...cur, wave: Float32Array.from(cur.wave) });
    return p;
  }
  redo(cur: Snapshot): Snapshot | null {
    const f = this.future.pop();
    if (!f) return null;
    this.past.push({ ...cur, wave: Float32Array.from(cur.wave) });
    return f;
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
}

// ---------------------------------------------------------------- spectrum
/** x[n] = sum_k re[k] cos(2 pi k n / N) + im[k] sin(2 pi k n / N), k = 1..NH (DC dropped). */
export interface Spectrum {
  re: Float64Array;
  im: Float64Array;
}
const COS = new Float64Array(NP);
const SIN = new Float64Array(NP);
for (let i = 0; i < NP; i++) {
  COS[i] = Math.cos((i / NP) * TAU);
  SIN[i] = Math.sin((i / NP) * TAU);
}
export function spectrumOf(w: ArrayLike<number>): Spectrum {
  const re = new Float64Array(NH + 1);
  const im = new Float64Array(NH + 1);
  for (let k = 1; k <= NH; k++) {
    let a = 0;
    let b = 0;
    for (let n = 0; n < NP; n++) {
      const idx = (k * n) & (NP - 1);
      a += w[n]! * COS[idx]!;
      b += w[n]! * SIN[idx]!;
    }
    const s = k === NH ? 1 / NP : 2 / NP;
    re[k] = a * s;
    im[k] = k === NH ? 0 : b * s;
  }
  return { re, im };
}

/** 抹平: a Gaussian low-pass over the harmonics (= a circular Gaussian blur of the cycle). s = knob 0..1. */
export function smoothedGain(k: number, s: number): number {
  const w = 0.4 * s * s;
  return Math.exp(-0.5 * (k * w) * (k * w));
}

const CT = new Float64Array(TL);
const ST = new Float64Array(TL);
for (let i = 0; i < TL; i++) {
  CT[i] = Math.cos((i / TL) * TAU);
  ST[i] = Math.sin((i / TL) * TAU);
}

/**
 * One band-limited TL-point table per note: the spectrum, smoothed by `smooth`, cut at 0.46 x the sample rate for that
 * note's pitch, so no harmonic of the drawn wave folds back. Returns NOTES.length * TL floats, NOT level-limited: the tables
 * are the sound as drawn (every harmonic exactly its coefficient x the 抹平 gain); see `levelGuard` for the one gain on top.
 */
export function tablesFromSpectrum(sp: Spectrum, smooth: number, sampleRate: number): Float32Array {
  const out = new Float32Array(NOTES.length * TL);
  const cache = new Map<number, Float32Array>();
  const g = new Float64Array(NH + 1);
  for (let k = 1; k <= NH; k++) g[k] = smoothedGain(k, smooth);
  NOTES.forEach((f, p) => {
    const kmax = Math.min(NH, Math.floor((0.46 * sampleRate) / f));
    let t = cache.get(kmax);
    if (!t) {
      t = new Float32Array(TL);
      const acc = new Float64Array(TL);
      for (let k = 1; k <= kmax; k++) {
        const a = sp.re[k]! * g[k]!;
        const b = sp.im[k]! * g[k]!;
        if (a === 0 && b === 0) continue;
        for (let n = 0; n < TL; n++) {
          const idx = (k * n) & (TL - 1);
          acc[n] = acc[n]! + a * CT[idx]! + b * ST[idx]!;
        }
      }
      for (let n = 0; n < TL; n++) t[n] = acc[n]!;
      cache.set(kmax, t);
    }
    out.set(t, p * TL);
  });
  return out;
}

/**
 * The level guard: all 32 spokes up is an impulse of height 32, far too loud. One gain for the whole sound (min(1, 3 / the highest
 * table peak)), sent to the bank next to the tables and glided there. It is a gain, not a table edit: it never changes the shape
 * (every harmonic keeps its ratio to the others) and it is 1 for every wave whose tables peak below 3. A harmonic edit that pushes
 * the peak past 3 therefore moves ALL harmonics by the same dB (it must: the sound got louder than the limit), and the shell's spokes
 * show it (they are drawn x this gain). A spoke edit below the limit moves nothing else.
 */
export function levelGuard(tables: Float32Array): number {
  let pk = 0;
  for (let i = 0; i < tables.length; i++) pk = Math.max(pk, Math.abs(tables[i]!));
  return pk > PEAK_GUARD ? PEAK_GUARD / pk : 1;
}

export function tablesFromWave(w: ArrayLike<number>, smooth: number, sampleRate: number): Float32Array {
  return tablesFromSpectrum(spectrumOf(w), smooth, sampleRate);
}

/** 變形 weight of a step: 0 at the bar line (the drawn wave), 1 in the middle (toward the sine), 0 again at the end. */
export const morphWeight = (step: number) => 0.5 - 0.5 * Math.cos((2 * Math.PI * step) / 16);

// ---------------------------------------------------------------- harmonics view (P2)
export const NSPOKE = 32; // spokes in the harmonics view = harmonics 1..32
/**
 * The amplitude of harmonics 1..32 (0..1, clipped) of a spectrum: what the spokes show. With `smooth` and `guard` the spokes show what
 * is PLAYED (the 抹平 low-pass and the level guard applied), not the drawn source: at 抹平 > 0 a spoke drawn to 0.7 reads lower.
 */
export function spokesOf(sp: Spectrum, out = new Float32Array(NSPOKE), smooth = 0, guard = 1): Float32Array {
  for (let k = 1; k <= NSPOKE; k++) out[k - 1] = Math.min(1, Math.hypot(sp.re[k]!, sp.im[k]!) * smoothedGain(k, smooth) * guard);
  return out;
}
/** Set harmonic k of the cycle to (re, im) by adding the difference to the points: nothing else in the cycle moves. */
function setCoef(w: Float32Array, sp: Spectrum, k: number, re: number, im: number) {
  const dr = re - sp.re[k]!;
  const di = im - sp.im[k]!;
  if (dr === 0 && di === 0) return;
  for (let n = 0; n < NP; n++) {
    const idx = (k * n) & (NP - 1);
    w[n] = w[n]! + dr * COS[idx]! + di * SIN[idx]!;
  }
  sp.re[k] = re;
  sp.im[k] = im;
}
/** Give harmonic k the amplitude a and keep its phase; a harmonic that was (almost) silent gets a sine phase. */
function setMag(w: Float32Array, sp: Spectrum, k: number, a: number) {
  const re = sp.re[k]!;
  const im = sp.im[k]!;
  const m = Math.hypot(re, im);
  if (m < 1e-3) setCoef(w, sp, k, 0, a);
  else setCoef(w, sp, k, (re * a) / m, (im * a) / m);
}
/**
 * The brushes on the spokes. `w` (the 256 points) and `sp` (its spectrum) are edited together, in place; only the harmonics a brush
 * touches change. Harmonic numbers are 1..32. pencil: set, interpolated across the spokes between two events (the shorter way round the
 * dish); fuzz: random, scaled by the 毛邊 knob; smooth: toward the mean of the neighbours; eraser: toward a pure sine (H1 at SINE_AMP, the rest 0).
 */
export function brushHarmonics(
  w: Float32Array,
  sp: Spectrum,
  brush: Brush,
  knobs: BrushKnobs,
  from: { h: number; a: number } | null,
  to: { h: number; a: number },
) {
  const f = from ?? to;
  const spokes = along(f.h - 1, f.a, to.h - 1, to.a, NSPOKE);
  for (const [i, a] of spokes) {
    const k = i + 1;
    if (brush === "pencil") setMag(w, sp, k, clamp(a, 0, 1));
    else if (brush === "fuzz") {
      for (let j = -1; j <= 1; j++) {
        const q = k + j;
        if (q < 1 || q > NSPOKE) continue;
        const cur = Math.hypot(sp.re[q]!, sp.im[q]!);
        setMag(w, sp, q, clamp(cur + (Math.random() * 2 - 1) * (0.04 + knobs.fuzz * 0.3) * (1 - Math.abs(j) / 2), 0, 1));
      }
    } else if (brush === "smooth") {
      const mags = Array.from({ length: NSPOKE + 2 }, (_, q) => (q >= 1 && q <= NSPOKE ? Math.hypot(sp.re[q]!, sp.im[q]!) : NaN));
      for (let j = -1; j <= 1; j++) {
        const q = k + j;
        if (q < 1 || q > NSPOKE) continue;
        const near = [mags[q - 1]!, mags[q]!, mags[q + 1]!].filter((v) => !Number.isNaN(v));
        const mean = near.reduce((x, y) => x + y, 0) / near.length;
        setMag(w, sp, q, mags[q]! + (mean - mags[q]!) * 0.6);
      }
    } else {
      for (let j = -2; j <= 2; j++) {
        const q = k + j;
        if (q < 1 || q > NSPOKE) continue;
        const t = 0.55 * (1 - Math.abs(j) / 3);
        const tr = 0;
        const ti = q === 1 ? SINE_AMP : 0; // the target is the reference sine, phase included
        setCoef(w, sp, q, sp.re[q]! + (tr - sp.re[q]!) * t, sp.im[q]! + (ti - sp.im[q]!) * t);
      }
    }
  }
}

// ---------------------------------------------------------------- FM view (P2)
export const RATIOS = [0.5, 1, 1.5, 2, 3, 3.5, 4, 7];
/** depth 0..1 -> modulation index in radians (peak phase deviation of the drawn wave, in radians of the carrier cycle) */
export const fmIndex = (depth: number) => 8 * depth;
const wrap1 = (p: number) => p - Math.floor(p);
/** A TL-point cycle (e.g. tablesFromSpectrum(..., 1e6)'s first table, unlimited bandwidth) read at fractional phase p, linear interpolation. */
function readCycle(t: Float32Array, p: number): number {
  const pos = wrap1(p) * TL;
  const i0 = Math.floor(pos);
  const fr = pos - i0;
  return t[i0]! + (t[(i0 + 1) & (TL - 1)]! - t[i0]!) * fr;
}
/** `cycles` carrier cycles of y(p) = W(p + (idx / 2 pi) sin(2 pi ratio p)) in n points per cycle (p in cycles; the modulator starts in phase with the carrier). */
export function fmCycle(t: Float32Array, idx: number, ratio: number, n = NP, cycles = 1): Float32Array {
  const y = new Float32Array(n * cycles);
  for (let i = 0; i < y.length; i++) {
    const p = i / n;
    y[i] = readCycle(t, p + (idx / TAU) * Math.sin(TAU * ratio * p));
  }
  return y;
}
/**
 * The FM result's spectrum folded onto the 32 spokes: every spoke k shows the root-sum-square of the components with frequency in
 * [k - 1/2, k + 1/2) x f0 (a fractional ratio puts sidebands between the harmonics; the shell has spokes only on the integers).
 * Computed with `fft` from @audiorective/analysis/dsp over the exact period (1 carrier cycle, or 2 when ratio x 2 is odd).
 */
export function fmSpokes(t: Float32Array, idx: number, ratio: number, out = new Float32Array(NSPOKE)): Float32Array {
  const cycles = Number.isInteger(ratio) ? 1 : 2;
  const n = 1024;
  const y = fmCycle(t, idx, ratio, n, cycles);
  const { magnitude } = fft(y);
  const size = y.length;
  out.fill(0);
  for (let m = 1; m <= (NSPOKE + 1) * cycles; m++) {
    const f = m / cycles; // in carrier harmonics
    const k = Math.floor(f + 0.5);
    if (k < 1 || k > NSPOKE) continue;
    const a = (2 * magnitude[m]!) / size;
    out[k - 1] = Math.min(1, Math.hypot(out[k - 1]!, a));
  }
  return out;
}
