// Pure wave maths: presets, brushes, history, spectrum, band-limited tables. No audio objects in here.
//
// The drawn wave is 256 points of one cycle. Playing it goes through a Spectrum (harmonic cosine/sine coefficients),
// so a later phase can set the wave from harmonic amplitudes and add a phase modulator without touching the brushes
// or the voice bank: anything that can produce a Spectrum can be played (see tablesFromSpectrum).

export const NP = 256; // points in the drawn cycle (the shell's resolution)
export const TL = 1024; // points per playback table
export const NH = 128; // harmonics kept (the 256-point cycle has no more)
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
function* along(i0: number, v0: number, i1: number, v1: number): Generator<[number, number]> {
  let d = mod(i1 - i0, NP);
  if (d > NP / 2) d -= NP;
  const n = Math.abs(d);
  for (let s = 0; s <= n; s++) yield [mod(i0 + Math.sign(d) * s, NP), n === 0 ? v1 : v0 + ((v1 - v0) * s) / n];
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
 * note's pitch, so no harmonic of the drawn wave folds back. Returns NOTES.length * TL floats.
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

export function tablesFromWave(w: ArrayLike<number>, smooth: number, sampleRate: number): Float32Array {
  return tablesFromSpectrum(spectrumOf(w), smooth, sampleRate);
}

/** 變形 weight of a step: 0 at the bar line (the drawn wave), 1 in the middle (toward the sine), 0 again at the end. */
export const morphWeight = (step: number) => 0.5 - 0.5 * Math.cos((2 * Math.PI * step) / 16);
