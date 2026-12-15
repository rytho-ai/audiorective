import { controls, validate, type MeasurementControls } from "./measurement";

/** Three sample-aligned mono renders of the same performance. */
export interface CrossfadeOptions {
  /** Render containing the change. */
  actual: Float32Array;
  /** Render with the original setting throughout. */
  oldOnly: Float32Array;
  /** Render with the target setting throughout. */
  newOnly: Float32Array;
  /** Samples per second. */
  sampleRate: number;
  /** Zero-based sample where the linear fade starts. */
  startSample: number;
  /** Positive number of samples until the target has full weight. */
  durationSamples: number;
  /** Samples to examine from the start, at least the fade length. Default 150 ms, clipped to available audio. */
  windowSamples?: number;
}

const maxJump = (a: ArrayLike<number>, i0: number, i1: number) => {
  let m = 0;
  for (let i = Math.max(1, i0); i < Math.min(a.length, i1); i++) m = Math.max(m, Math.abs(a[i]! - a[i - 1]!));
  return m;
};

/** Diagnostics for a linear blend. */
export interface CrossfadeResult {
  /** Largest jump around the change over the largest jump in the untouched audio before and after it (blind on steep waves; used on smooth carriers). */
  briefRatio: number;
  /** |A - ((1-m) O + m N)| / max|N - O|: departure from the ideal crossfade of the old and the new render (A is the render with the change). */
  dRel: number;
  /** Largest step of the crossfade fraction m = (A - O) / (N - O) between neighbouring well-conditioned samples (0 = none seen). */
  mStep: number;
  /** max|N - O|: how different the two sounds are. A score of 0 on a change of ~0 means nothing. */
  change: number;
  /** Departure above 5% or a blend jump above 0.2. */
  click: boolean;
  /** Hard step and unchanged copy on a known transition. */
  controls: MeasurementControls;
}

/**
 * Compare a linear crossfade with the two aligned, unchanged renders.
 * The result flags a click when the relative departure `dRel` is above 0.05 or the blend fraction jump `mStep` is above 0.2.
 * The fraction is evaluated only where the two renders differ by more than a quarter of their maximum separation, so check `change`: nearly identical renders give little evidence.
 * Check `controls.passed` first. The controls score a known hard step and an unchanged copy; for a real engine, also render a deliberate hard switch and a no-change trial at several phases.
 */
export function analyzeCrossfade(options: CrossfadeOptions): CrossfadeResult {
  const { actual, oldOnly, newOnly, sampleRate, startSample, durationSamples, windowSamples = Math.round(0.15 * sampleRate) } = options;
  for (const x of [actual, oldOnly, newOnly]) validate(x, sampleRate);
  if (
    actual.length !== oldOnly.length ||
    actual.length !== newOnly.length ||
    !Number.isInteger(startSample) ||
    startSample < 0 ||
    !Number.isInteger(durationSamples) ||
    durationSamples < 1 ||
    startSample + durationSamples >= actual.length ||
    !Number.isInteger(windowSamples) ||
    windowSamples < 0
  )
    throw new RangeError("devtools: expected aligned equal-length renders, a fade inside the buffer and a nonnegative sample window");
  const result = score(oldOnly, newOnly, actual, startSample, durationSamples, windowSamples, sampleRate);
  const clean = Float32Array.from({ length: 128 }, (_, i) => (i % 16 < 8 ? -0.25 : 0.25));
  const target = clean.map((x) => x + 0.4);
  const hit = clean.slice();
  hit.set(target.subarray(32), 32);
  const positive = score(clean, target, hit, 32, 32, 64, sampleRate).click;
  const negative = !score(clean, clean, clean.slice(), 32, 32, 64, sampleRate).click;
  return { ...result, controls: controls(positive, negative) };
}

function score(O: Float32Array, N: Float32Array, A: Float32Array, frame: number, fadeN: number, win: number, sampleRate: number) {
  const w = Math.round(0.02 * sampleRate);
  const i0 = Math.max(0, frame - 2),
    i1 = Math.min(A.length, frame + Math.max(fadeN, win) + 2);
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
  const dRel = fmax > 1e-4 ? dmax / fmax : 0;
  return { briefRatio, dRel, mStep, change: fmax, click: dRel > 0.05 || mStep > 0.2 };
}
