// Measurement maths on rendered samples: no audio, no DOM (unit-tested). Every number the offline tools report comes from these.
export const SR = 48000;

export const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));

/** Amplitude of the component at `f` Hz (Hann-windowed projection of y[i0..i1)). */
export function toneAmp(y: ArrayLike<number>, f: number, i0: number, i1: number, sr = SR): number {
  let re = 0,
    im = 0,
    ws = 0;
  for (let i = i0; i < i1; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - i0)) / (i1 - i0));
    const ph = (2 * Math.PI * f * i) / sr;
    re += w * y[i]! * Math.cos(ph);
    im += w * y[i]! * Math.sin(ph);
    ws += w;
  }
  return (2 * Math.hypot(re, im)) / ws;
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

const maxJump = (a: ArrayLike<number>, i0: number, i1: number) => {
  let m = 0;
  for (let i = Math.max(1, i0); i < Math.min(a.length, i1); i++) m = Math.max(m, Math.abs(a[i]! - a[i - 1]!));
  return m;
};

export interface ClickScore {
  /** Largest jump around the change over the largest jump in the untouched audio before and after it (blind on steep waves; used on smooth carriers). */
  briefRatio: number;
  /** |A - ((1-m) O + m N)| / max|N - O|: departure from the ideal crossfade of the old and the new render (A is the render with the change). */
  dRel: number;
  /** Largest step of the crossfade fraction m = (A - O) / (N - O) between neighbouring well-conditioned samples (0 = none seen). */
  mStep: number;
  /** max|N - O|: how different the two sounds are. A score of 0 on a change of ~0 means nothing. */
  change: number;
}

/**
 * Three renders of the same notes: O untouched, N with the new sound from the start, A changed at `frame` over `fade` seconds.
 * A clean change is a straight crossfade from O to N: dRel stays near 0 and m moves smoothly.
 */
export function score(
  O: ArrayLike<number>,
  N: ArrayLike<number>,
  A: ArrayLike<number>,
  frame: number,
  fade: number,
  win = Math.round(0.15 * SR),
): ClickScore {
  const fadeN = Math.max(1, Math.round(fade * SR));
  const w = Math.round(0.02 * SR);
  const i0 = frame - 2,
    i1 = frame + Math.max(fadeN, win) + 2;
  const before = maxJump(A, frame - 2 * w, frame - 1),
    after = maxJump(A, i1, i1 + 2 * w);
  const briefRatio = maxJump(A, frame - w, frame + fadeN + w) / Math.max(1e-9, Math.max(before, after));
  let fmax = 0;
  for (let i = i0; i < i1; i++) fmax = Math.max(fmax, Math.abs(N[i]! - O[i]!));
  let dmax = 0,
    mStep = 0,
    prev = NaN;
  for (let i = i0; i < i1; i++) {
    const m = Math.min(1, Math.max(0, (i - frame) / fadeN));
    dmax = Math.max(dmax, Math.abs(A[i]! - ((1 - m) * O[i]! + m * N[i]!)));
    const F = N[i]! - O[i]!;
    if (Math.abs(F) > 0.25 * fmax && fmax > 1e-6) {
      const mm = (A[i]! - O[i]!) / F;
      if (!Number.isNaN(prev)) mStep = Math.max(mStep, Math.abs(mm - prev));
      prev = mm;
    } else prev = NaN;
  }
  return { briefRatio, dRel: fmax > 1e-4 ? dmax / fmax : 0, mStep, change: fmax };
}

/** The two flag conditions, as plain text (shown in the tool results). */
export const FLAG_RULES = {
  table:
    "a click when EITHER the output departs from the ideal crossfade of old and new by more than 5% of the size of the change (dRel > 0.05) OR the crossfade fraction jumps by more than 0.2 between neighbouring samples (mStep > 0.2)",
  linear: "a click when the blend fraction jumps by more than 0.2 between neighbouring samples (mStep > 0.2)",
  smoothCarrier:
    "a click when the largest jump around the change is more than 1.5 times the largest jump in the untouched 40 ms before and after it (briefRatio > 1.5); valid on a sine carrier only",
} as const;

export type ScoreKind = "table" | "linear" | "smoothCarrier";
export const isClick = (s: ClickScore, kind: ScoreKind): boolean =>
  kind === "table" ? s.dRel > 0.05 || s.mStep > 0.2 : kind === "linear" ? s.mStep > 0.2 : s.briefRatio > 1.5;
