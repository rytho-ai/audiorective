/** Pure measurements on a stereo capture. No audio, no DOM: numbers in, numbers out. */

export const db = (x: number) => (x <= 1e-9 ? -180 : 20 * Math.log10(x));
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export function rms(x: Float32Array, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
}

export interface Levels {
  leftDb: number;
  rightDb: number;
  /** left minus right, in dB: positive means louder in the left ear */
  diffDb: number;
  /** a pan figure from the two RMS values: (L - R) / (L + R), -1 right only .. +1 left only */
  balance: number;
}

export function levels(l: Float32Array, r: Float32Array, from = 0, to = l.length): Levels {
  const a = rms(l, from, to);
  const b = rms(r, from, to);
  return { leftDb: round(db(a)), rightDb: round(db(b)), diffDb: round(db(a) - db(b)), balance: round((a - b) / Math.max(1e-12, a + b), 3) };
}

/** Largest sample-to-sample step on either channel (linear full scale 1), where it happened, and the typical (99.9th percentile) step. */
export function jumps(l: Float32Array, r: Float32Array, sampleRate: number, from = 0, to = l.length) {
  let max = 0;
  let at = from;
  let peak = 0;
  const steps: number[] = [];
  const stride = Math.max(1, Math.floor((to - from) / 200000)); // percentile on a subsample is plenty
  for (let i = Math.max(1, from); i < to; i++) {
    const d = Math.max(Math.abs(l[i]! - l[i - 1]!), Math.abs(r[i]! - r[i - 1]!));
    peak = Math.max(peak, Math.abs(l[i]!), Math.abs(r[i]!));
    if (d > max) {
      max = d;
      at = i;
    }
    if (i % stride === 0) steps.push(d);
  }
  steps.sort((x, y) => x - y);
  const p999 = steps.length ? steps[Math.floor(steps.length * 0.999)]! : 0;
  return {
    max: round(max, 5),
    peak: round(peak, 5),
    maxOverPeak: round(max / Math.max(1e-9, peak), 4),
    atSec: round(at / sampleRate, 3),
    p999: round(p999, 5),
  };
}

/** Longest run, in ms, where both channels stay under `floor` (default -80 dBFS). */
export function longestSilenceMs(l: Float32Array, r: Float32Array, sampleRate: number, from = 0, to = l.length, floor = 1e-4) {
  let best = 0;
  let run = 0;
  for (let i = from; i < to; i++) {
    if (Math.abs(l[i]!) < floor && Math.abs(r[i]!) < floor) run++;
    else {
      best = Math.max(best, run);
      run = 0;
    }
  }
  best = Math.max(best, run);
  return round((best / sampleRate) * 1000, 1);
}

export interface Series {
  /** window centre, seconds from the start of the capture */
  t: number[];
  leftDb: number[];
  rightDb: number[];
  diffDb: number[];
}

export function series(l: Float32Array, r: Float32Array, sampleRate: number, windowMs: number): Series {
  const w = Math.max(64, Math.round((windowMs / 1000) * sampleRate));
  const out: Series = { t: [], leftDb: [], rightDb: [], diffDb: [] };
  for (let i = 0; i + w <= l.length; i += w) {
    const a = db(rms(l, i, i + w));
    const b = db(rms(r, i, i + w));
    out.t.push(round((i + w / 2) / sampleRate, 3));
    out.leftDb.push(round(a));
    out.rightDb.push(round(b));
    out.diffDb.push(round(a - b));
  }
  return out;
}

/**
 * Fit the period of a repeating curve: scan candidate periods with a single-frequency DFT over (time, value) pairs
 * (times may be uneven) and refine the best with a parabola. Returns the period and how much of the variance it explains.
 */
export function fitPeriod(t: number[], v: number[], min = 2, max = 30) {
  const n = v.length;
  if (n < 8) return null;
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const x = v.map((e) => e - mean);
  const total = x.reduce((a, b) => a + b * b, 0);
  const power = (p: number) => {
    let c = 0;
    let s = 0;
    const w = (2 * Math.PI) / p;
    for (let k = 0; k < n; k++) {
      c += x[k]! * Math.cos(w * t[k]!);
      s += x[k]! * Math.sin(w * t[k]!);
    }
    return (2 * (c * c + s * s)) / n; // sum of squares explained by this sinusoid
  };
  let bestP = min;
  let best = -1;
  for (let p = min; p <= max; p *= 1.002) {
    const e = power(p);
    if (e > best) {
      best = e;
      bestP = p;
    }
  }
  const lo = power(bestP / 1.002);
  const hi = power(bestP * 1.002);
  const denom = lo - 2 * best + hi;
  const shift = denom !== 0 ? (0.5 * (lo - hi)) / denom : 0;
  const period = bestP * (1 + 0.002 * Math.max(-1, Math.min(1, shift)));
  return { period: round(period, 4), explained: round(best / Math.max(1e-12, total), 3) };
}
