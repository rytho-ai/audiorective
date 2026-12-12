// A click detector for a pitch-shifted voice that does not go blind on steep waveforms.
//
// The old "click ratio" (largest sample-to-sample jump of the output / of the dry input over a whole capture) is blind to any click
// smaller than the voice's own steepest edge: a sung vowel already jumps 0.3+ between samples at every glottal edge, so a deliberate
// 0.2 step in the output reads ~1.0. This detector looks for ORPHAN EDGES: a voice repeats its edges once per pitch period, so an edge
// (a large second difference) with no twin one period earlier or later does not belong to the voice. A step, a spike or a splice is such
// an orphan, however steep the voice is. What the voice itself leaves as orphans (breath, s/f noise, note onsets) is measured the same
// way on a reference and subtracted frame by frame:
//   - `referenceExcess`: references are renders of the same input without the change (old-only / new-only / steady shifts), aligned with the output.
//   - `dryLocalExcess`: no references (a live capture): the reference is the dry input around the moment the output frame was made
//     (the shifter delays by `latency` samples and draws input from about one block around that moment).
// The result is an ABSOLUTE excess in full-scale units (1.0 = full scale step) per frame; a frame is a click when it is above CLICK_EXCESS.
// `blindShare` says how much of the capture has a reference orphan level so high that a click of that size would not show.

export const FRAME = 128;
/** A frame whose orphan peak exceeds the reference ceiling by more than this (full scale 1.0) is a click. Chosen above the clean-render floor measured on vox.mp3 (0.08 to 0.16), see MCP.md. */
export const CLICK_EXCESS = 0.2;
/** Between this and CLICK_EXCESS the excess is inside the natural variation of a real recording (up to 0.16 on clean vox.mp3 renders; 0.05 on the synthetic test voice): reported, not called a click. */
export const CLICK_SUSPECT = 0.05;

/** |x[i+1] - 2 x[i] + x[i-1]| for every sample (0 at the ends). */
export function secondDifference(x: Float32Array): Float32Array {
  const d = new Float32Array(x.length);
  for (let i = 1; i < x.length - 1; i++) d[i] = Math.abs(x[i + 1]! - 2 * x[i]! + x[i - 1]!);
  return d;
}

/** Sliding maximum of `p` over [f - before, f + after] (inclusive), for every f. */
export function slidingMax(p: Float32Array, before: number, after: number): Float32Array {
  const out = new Float32Array(p.length);
  for (let f = 0; f < p.length; f++) {
    let m = 0;
    for (let j = Math.max(0, f - before); j <= Math.min(p.length - 1, f + after); j++) if (p[j]! > m) m = p[j]!;
    out[f] = m;
  }
  return out;
}

/** Shortest and longest period searched (1.1 kHz down to 70 Hz). */
const T_MIN_SEC = 1 / 1100;
const T_MAX_SEC = 1 / 70;
/** An edge may sit this many samples (at 48 kHz) away from where the previous or next cycle put it: pitch drifts, the period is not a whole number of samples. */
const EDGE_TOL_SAMPLES = 2;
/** Samples with a second difference below this are not edges (the voice's smooth part); they are skipped, which keeps the period search cheap. */
const HOT = 0.01;

/**
 * Orphan-edge residual, peak per frame. A voice repeats its steep edges once per pitch period; a step or spike that does not belong to the
 * voice has no twin one period earlier or later. For each sample, e = second difference; orphan[i] = e[i] minus the largest e within a few
 * samples of i - T (previous cycle) and of i + T (next cycle), taking the smaller of the two (so a note's first or last cycle, which has
 * a twin on one side only, is not flagged), floored at 0. T is chosen per frame as the lag that leaves the least orphan sum. Steep voices
 * do not hide a click any more (their edges have twins); noise (s, f), breath and note onsets still leave orphans, which is why the
 * result is compared with the same measure on a reference when one exists.
 */
export function orphanEdgePeaks(x: Float32Array, sampleRate: number, frame = FRAME, tolSamples48k = EDGE_TOL_SAMPLES): Float32Array {
  const e = secondDifference(x);
  const N = e.length;
  const R = Math.max(1, Math.round((tolSamples48k * sampleRate) / 48000));
  const m = slidingMaxSamples(e, R);
  const tMin = Math.max(2, Math.round(T_MIN_SEC * sampleRate));
  const tMax = Math.round(T_MAX_SEC * sampleRate);
  const n = Math.floor(N / frame);
  const peaks = new Float32Array(n);
  const hot = new Int32Array(frame);
  for (let f = 0; f < n; f++) {
    const a = f * frame;
    let k = 0;
    for (let i = a; i < a + frame; i++) if (e[i]! >= HOT) hot[k++] = i; // only the edges matter; the rest of the frame cannot be an orphan above HOT
    if (k === 0) continue;
    let bestT = tMin;
    let bestC = Infinity;
    for (let T = tMin; T <= tMax; T++) {
      let c = 0;
      for (let j = 0; j < k; j++) {
        const i = hot[j]!;
        const v = e[i]!;
        const rp = i - T >= 0 ? Math.max(0, v - m[i - T]!) : v;
        const rn = i + T < N ? Math.max(0, v - m[i + T]!) : v;
        c += rp < rn ? rp : rn;
      }
      if (c < bestC) {
        bestC = c;
        bestT = T;
      }
    }
    let pk = 0;
    for (let j = 0; j < k; j++) {
      const i = hot[j]!;
      const v = e[i]!;
      const rp = i - bestT >= 0 ? Math.max(0, v - m[i - bestT]!) : v;
      const rn = i + bestT < N ? Math.max(0, v - m[i + bestT]!) : v;
      const o = rp < rn ? rp : rn;
      if (o > pk) pk = o;
    }
    peaks[f] = pk;
  }
  return peaks;
}

function slidingMaxSamples(e: Float32Array, r: number): Float32Array {
  return slidingMax(e, r, r);
}

export interface ExcessResult {
  /** Largest (frame orphan peak - reference ceiling), full-scale units. */
  excess: number;
  /** Sample index of the start of the frame where it was largest. */
  at: number;
  /** Frames above CLICK_EXCESS. */
  flagged: number;
  frames: number;
  /** Share of frames whose reference ceiling is itself >= CLICK_EXCESS: a click of that size could hide there. */
  blindShare: number;
  /** Per frame excess (peak - ceiling), for callers that want to look at one window. */
  perFrame: Float32Array;
}

function summarize(peaks: Float32Array, ceil: Float32Array, from: number, to: number, frame: number): ExcessResult {
  let excess = 0;
  let at = from;
  let flagged = 0;
  let blind = 0;
  const f0 = Math.max(0, Math.floor(from / frame));
  const f1 = Math.min(peaks.length, Math.ceil(to / frame));
  const perFrame = new Float32Array(peaks.length);
  for (let f = f0; f < f1; f++) {
    const e = peaks[f]! - ceil[f]!;
    perFrame[f] = e;
    if (e > excess) {
      excess = e;
      at = f * frame;
    }
    if (e > CLICK_EXCESS) flagged++;
    if (ceil[f]! >= CLICK_EXCESS) blind++;
  }
  const frames = Math.max(0, f1 - f0);
  return { excess, at, flagged, frames, blindShare: frames ? blind / frames : 0, perFrame };
}

/** The per-frame ceiling of a set of reference renders: the largest orphan peak of any of them in the same frame and its two neighbours. */
export function referenceCeiling(refs: Float32Array[], sampleRate: number, frame = FRAME): Float32Array {
  let ceil: Float32Array | null = null;
  for (const r of refs) {
    const c = slidingMax(orphanEdgePeaks(r, sampleRate, frame), 1, 1);
    if (!ceil) ceil = c;
    else for (let f = 0; f < ceil.length; f++) ceil[f] = Math.max(ceil[f]!, c[f] ?? 0);
  }
  return ceil ?? new Float32Array(0);
}

/** Excess of `a` over a ceiling from `referenceCeiling`. `from`/`to` are sample indices of `a`. */
export function excessAgainst(a: Float32Array, ceiling: Float32Array, sampleRate: number, from = 0, to = a.length, frame = FRAME): ExcessResult {
  return summarize(orphanEdgePeaks(a, sampleRate, frame), ceiling, from, to, frame);
}

/**
 * Excess of `a` over time-aligned reference renders of the same input (old-only, new-only, steady shifts ...), so that what the voice and the
 * shifter do anyway in that frame is not counted. `from`/`to` are sample indices of `a`.
 */
export function referenceExcess(a: Float32Array, refs: Float32Array[], sampleRate: number, from = 0, to = a.length, frame = FRAME): ExcessResult {
  return excessAgainst(a, referenceCeiling(refs, sampleRate, frame), sampleRate, from, to, frame);
}

/**
 * Excess of the shifter output over the dry input around the moment each frame was made. `latency` is the shifter delay in samples and
 * `spread` how many samples of the input one output frame can draw from on each side (about one block).
 */
export function dryLocalExcess(
  out: Float32Array,
  dry: Float32Array,
  sampleRate: number,
  latency: number,
  spread: number,
  from = 0,
  to = out.length,
  frame = FRAME,
): ExcessResult {
  const po = orphanEdgePeaks(out, sampleRate, frame);
  const pd = orphanEdgePeaks(dry, sampleRate, frame);
  const lag = Math.round(latency / frame);
  const w = Math.ceil(spread / frame) + 1;
  const sm = slidingMax(pd, w, w);
  const ceil = new Float32Array(po.length);
  for (let f = 0; f < po.length; f++) ceil[f] = sm[Math.max(0, f - lag)] ?? 0;
  return summarize(po, ceil, from, to, frame);
}

/** The per-frame ceiling `dryLocalExcess` uses, for callers that test many outputs against one dry input. */
export function dryCeiling(dry: Float32Array, sampleRate: number, latency: number, spread: number, frame = FRAME): Float32Array {
  const pd = orphanEdgePeaks(dry, sampleRate, frame);
  const lag = Math.round(latency / frame);
  const w = Math.ceil(spread / frame) + 1;
  const sm = slidingMax(pd, w, w);
  const ceil = new Float32Array(pd.length);
  for (let f = 0; f < pd.length; f++) ceil[f] = sm[Math.max(0, f - lag)] ?? 0;
  return ceil;
}

export type ClickVerdict = "none" | "suspect" | "click";

export interface ClickReport {
  /** Largest frame excess over the dry input, full-scale units. */
  excess: number;
  /** Seconds from the start of the analysed signal where it was largest. */
  at_s: number;
  /** Frames over CLICK_EXCESS. */
  frames_over: number;
  frames: number;
  /** Share of frames where the dry input itself is so edgy that a click under CLICK_EXCESS would not show. */
  blind_share: number;
  verdict: ClickVerdict;
}

/** Click report for one capture: the corrected output against the dry input it was made from (`latency` and `spread` in samples). */
export function clickReport(out: Float32Array, dry: Float32Array, sampleRate: number, latency: number, spread: number, skipSec = 0.3): ClickReport {
  const r = dryLocalExcess(out, dry, sampleRate, latency, spread, Math.round(skipSec * sampleRate));
  const verdict: ClickVerdict = r.excess > CLICK_EXCESS ? "click" : r.excess > CLICK_SUSPECT ? "suspect" : "none";
  return { excess: r.excess, at_s: r.at / sampleRate, frames_over: r.flagged, frames: r.frames, blind_share: r.blindShare, verdict };
}
