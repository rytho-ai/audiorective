// Click detector for periodic signals (a held tone, a voiced vowel) that stays sensitive on steep waveforms.
//
// A periodic signal repeats its sharp edges once per pitch period, so an edge (a large second difference) with no twin one period
// earlier AND none one period later does not belong to the signal: a step, a spike or a bad splice is such an orphan, however steep
// the waveform is. The metric is the largest orphan height in a frame (full scale 1.0). Ported from the click meter that validated
// `apps/auto-pitch` captures; same constants (frame, period range, tolerance, hot floor) so numbers compare across both.

export const FRAME = 128;
/** A frame whose orphan peak exceeds this (full scale 1.0) is a click. Clean synthetic signals measure well under 0.02; see the controls in pitchShiftGranularClicks.browser.test.ts. */
export const CLICK_THRESHOLD = 0.1;

const T_MIN_SEC = 1 / 1100;
const T_MAX_SEC = 1 / 70;
const EDGE_TOL_SAMPLES_48K = 2;
const HOT = 0.01;

function secondDifference(x: Float32Array): Float32Array {
  const d = new Float32Array(x.length);
  for (let i = 1; i < x.length - 1; i++) d[i] = Math.abs(x[i + 1]! - 2 * x[i]! + x[i - 1]!);
  return d;
}

function slidingMax(p: Float32Array, before: number, after: number): Float32Array {
  const out = new Float32Array(p.length);
  for (let f = 0; f < p.length; f++) {
    let m = 0;
    for (let j = Math.max(0, f - before); j <= Math.min(p.length - 1, f + after); j++) if (p[j]! > m) m = p[j]!;
    out[f] = m;
  }
  return out;
}

/** Orphan-edge height per frame: e[i] minus the larger twin within a few samples of i - T and i + T (the smaller of the two residuals), T chosen per frame to leave the least orphan sum. */
export function orphanEdgePeaks(x: Float32Array, sampleRate: number, frame = FRAME): Float32Array {
  const e = secondDifference(x);
  const N = e.length;
  const R = Math.max(1, Math.round((EDGE_TOL_SAMPLES_48K * sampleRate) / 48000));
  const m = slidingMax(e, R, R);
  const tMin = Math.max(2, Math.round(T_MIN_SEC * sampleRate));
  const tMax = Math.round(T_MAX_SEC * sampleRate);
  const n = Math.floor(N / frame);
  const peaks = new Float32Array(n);
  const hot = new Int32Array(frame);
  const residual = (i: number, T: number): number => {
    const v = e[i]!;
    const rp = i - T >= 0 ? Math.max(0, v - m[i - T]!) : v;
    const rn = i + T < N ? Math.max(0, v - m[i + T]!) : v;
    return rp < rn ? rp : rn;
  };
  for (let f = 0; f < n; f++) {
    const a = f * frame;
    let k = 0;
    for (let i = a; i < a + frame; i++) if (e[i]! >= HOT) hot[k++] = i;
    if (k === 0) continue;
    let bestT = tMin;
    let bestC = Infinity;
    for (let T = tMin; T <= tMax; T++) {
      let c = 0;
      for (let j = 0; j < k; j++) c += residual(hot[j]!, T);
      if (c < bestC) {
        bestC = c;
        bestT = T;
      }
    }
    let pk = 0;
    for (let j = 0; j < k; j++) pk = Math.max(pk, residual(hot[j]!, bestT));
    peaks[f] = pk;
  }
  return peaks;
}

export interface ClickResult {
  /** Largest orphan peak after `fromSec`, full scale 1.0. */
  peak: number;
  /** Seconds where it occurs. */
  at: number;
  /** Frames over CLICK_THRESHOLD. */
  frames: number;
  /** Per-frame orphan peaks, for diagnosis. */
  perFrame: Float32Array;
}

/** Clicks in `x` from `fromSec` on (skip the start-up and the shifter's own latency fill). */
export function measureClicks(x: Float32Array, sampleRate: number, fromSec: number, toSec = Infinity): ClickResult {
  const perFrame = orphanEdgePeaks(x, sampleRate);
  const f0 = Math.ceil((fromSec * sampleRate) / FRAME);
  const f1 = Math.min(perFrame.length, Math.floor((toSec * sampleRate) / FRAME));
  let peak = 0;
  let at = 0;
  let frames = 0;
  for (let f = f0; f < f1; f++) {
    const v = perFrame[f]!;
    if (v > peak) {
      peak = v;
      at = (f * FRAME) / sampleRate;
    }
    if (v > CLICK_THRESHOLD) frames++;
  }
  return { peak, at, frames, perFrame };
}
