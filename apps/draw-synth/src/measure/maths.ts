// The offline lab keeps its independent Bessel predictions and app-specific verdicts here.
import { analyzeCrossfade, measureTone, type CrossfadeResult } from "@audiorective/devtools";

export const SR = 48000;

export const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));

export function toneAmp(y: Float32Array, hz: number, i0: number, i1: number) {
  const level = measureTone(y.subarray(i0, i1), { sampleRate: SR, hz });
  if (!level.controls.passed) throw new Error("Tone control failed. Use a longer steady segment.");
  return level.amplitude;
}

/** Bessel J_n(beta) by its integral definition (independent of the app's FM maths). */
export function besselJ(n: number, beta: number): number {
  let s = 0;
  const M = 4000;
  for (let i = 0; i < M; i++) {
    const t = (Math.PI * (i + 0.5)) / M;
    s += Math.cos(n * t - beta * Math.sin(t));
  }
  return s / M;
}

/**
 * The components of phase modulation on a sine: sin(x + beta sin(ratio x)) has a component at (1 + ratio n) x f0 for each order n; orders that
 * land on the same frequency (fractional ratios, negative orders folding over 0) add with their sign. Amplitudes are relative to the carrier.
 */
export function fmComponents(ratio: number, beta: number, orders = 14): { f: number; orders: number[]; amp: number }[] {
  const groups = new Map<number, { f: number; sum: number; orders: number[] }>();
  for (let n = -orders; n <= orders; n++) {
    const f = 1 + ratio * n;
    if (Math.abs(f) < 1e-9) continue;
    const key = Math.round(Math.abs(f) * 1000);
    const g = groups.get(key) ?? { f: Math.abs(f), sum: 0, orders: [] };
    g.sum += Math.sign(f) * besselJ(n, beta);
    g.orders.push(n);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ f: g.f, orders: g.orders, amp: Math.abs(g.sum) })).sort((a, b) => a.f - b.f);
}

export function score(oldOnly: Float32Array, newOnly: Float32Array, actual: Float32Array, startSample: number, fade: number, windowSamples?: number) {
  const result = analyzeCrossfade({ oldOnly, newOnly, actual, sampleRate: SR, startSample, durationSamples: Math.round(fade * SR), windowSamples });
  if (!result.controls.passed) throw new Error("Crossfade controls failed.");
  return result;
}

/** The two flag conditions, as plain text (shown in the tool results). */
export const FLAG_RULES = {
  table:
    "a click when EITHER the output departs from the ideal crossfade of old and new by more than 5% of the size of the change (dRel > 0.05) OR the crossfade fraction jumps by more than 0.2 between neighbouring samples (mStep > 0.2)",
  linear:
    "a click when the blend fraction moves by more than 0.5 within 2 ms (blendJump > 0.5), read wherever the two sounds differ by at least 10% of their largest difference",
  smoothCarrier:
    "a click when the largest jump around the change is more than 1.5 times the largest jump in the untouched 40 ms before and after it (briefRatio > 1.5); valid on a sine carrier only",
} as const;

/**
 * The most the blend fraction m = (A - O) / (N - O) moves between two readable samples at most `gap` apart, over [from, to). A sample is readable when
 * |N - O| is at least `minRel` of its largest value in the range (elsewhere the fraction is noise); a switch is seen as soon as readable samples sit on
 * both sides of it within `gap`.
 */
export function blendJump(
  O: Float32Array,
  N: Float32Array,
  A: Float32Array,
  from: number,
  to: number,
  o: { gap?: number; minRel?: number } = {},
): number {
  const gap = o.gap ?? 96; // 2 ms at 48 kHz: the 5 ms glide moves the fraction by 0.32 in that time at most, a switch by 1
  const minRel = o.minRel ?? 0.1;
  const i0 = Math.max(0, from);
  const i1 = Math.min(A.length, to);
  let fmax = 0;
  for (let i = i0; i < i1; i++) fmax = Math.max(fmax, Math.abs(N[i]! - O[i]!));
  if (fmax < 1e-6) return 0;
  let jump = 0;
  let prevI = -Infinity;
  let prevM = 0;
  for (let i = i0; i < i1; i++) {
    const F = N[i]! - O[i]!;
    if (Math.abs(F) < minRel * fmax) continue;
    const m = (A[i]! - O[i]!) / F;
    if (i - prevI <= gap) jump = Math.max(jump, Math.abs(m - prevM));
    prevI = i;
    prevM = m;
  }
  return jump;
}

/** The first frame at or after `from` where the two renders differ by at least half of their largest difference in the next `win` samples: a switch there has to show. */
export function readableFrame(O: Float32Array, N: Float32Array, from: number, win: number): number {
  const end = Math.min(O.length, from + win);
  let fmax = 0;
  for (let i = from; i < end; i++) fmax = Math.max(fmax, Math.abs(N[i]! - O[i]!));
  for (let i = from; i < end; i++) if (Math.abs(N[i]! - O[i]!) >= 0.5 * fmax) return i;
  return from;
}
export type ScoreKind = "table" | "linear" | "smoothCarrier";
export const isClick = (s: CrossfadeResult, kind: ScoreKind): boolean =>
  kind === "table" ? s.click : kind === "linear" ? s.mStep > 0.5 : s.briefRatio > 1.5;
