// A periodic voice repeats steep edges. Measure only the part without a twin one cycle away.
import { controls, validate, type MeasurementControls } from "./measurement";

const FRAME = 128;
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
function orphanEdgePeaks(x: Float32Array, sampleRate: number, frame = FRAME): Float32Array {
  const e = secondDifference(x);
  const N = e.length;
  const R = Math.max(1, Math.round((EDGE_TOL_SAMPLES_48K * sampleRate) / 48000));
  const m = slidingMax(e, R, R);
  const tMin = Math.max(2, Math.round(T_MIN_SEC * sampleRate));
  const tMax = Math.min(N, Math.round(T_MAX_SEC * sampleRate));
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

/** Scan mono pitched audio, optionally discounting background edges from one source of reference audio. */
export interface ScanOptions {
  /** Samples per second, 8000–384000. */
  sampleRate: number;
  /** Strict excess threshold in full-scale units, at least 0.01. Default 0.2. */
  threshold?: number;
  /** Seconds from the start, inclusive. Default 0. */
  startSeconds?: number;
  /** End in seconds, exclusive. Default buffer duration. */
  endSeconds?: number;
  /** One or more equal-length, aligned steady renders. Omit for a reference-free scan. Not allowed together with `dry`. */
  references?: readonly Float32Array[];
  /** Original input instead of aligned renders, for a delayed processor. */
  dry?: {
    /** Mono input captured alongside the output. */
    samples: Float32Array;
    /** Processor delay in samples, nonnegative. */
    latencySamples: number;
    /** Input radius on either side in samples, nonnegative. */
    spreadSamples: number;
  };
}

/** Isolated edges above a local background, in 128-sample frames. */
export interface ClickScan {
  /** Largest excess in full-scale units, floored at zero. */
  peak: number;
  /** Start of the first peak frame in seconds, or startSeconds for zero excess. */
  timeSeconds: number;
  /** Number of frames strictly above threshold. */
  framesAboveThreshold: number;
  /** Number of frames examined. */
  frames: number;
  /** Fraction of examined frames whose background meets or exceeds threshold (0..1). */
  blindShare: number;
  /** Signed excess per frame on the original timeline, zero outside the scan. */
  perFrame: Float32Array;
  /** A 0.4 full-scale step and an untouched signal at the selected threshold. */
  controls: MeasurementControls;
}

function background(count: number, { sampleRate, references, dry }: ScanOptions) {
  const ceiling = new Float32Array(count);
  if (dry) {
    const lag = Math.round(dry.latencySamples / FRAME);
    const radius = Math.ceil(dry.spreadSamples / FRAME) + 1;
    const local = slidingMax(orphanEdgePeaks(dry.samples, sampleRate), radius, radius);
    for (let f = 0; f < count; f++) ceiling[f] = local[Math.max(0, f - lag)] ?? 0;
  }
  for (const ref of references ?? []) {
    const local = slidingMax(orphanEdgePeaks(ref, sampleRate), 1, 1);
    for (let f = 0; f < count; f++) ceiling[f] = Math.max(ceiling[f], local[f]);
  }
  return ceiling;
}

function scan(samples: Float32Array, options: ScanOptions) {
  const { sampleRate, startSeconds = 0, endSeconds = samples.length / sampleRate, threshold = 0.2 } = options;
  const perFrame = orphanEdgePeaks(samples, sampleRate);
  const ceiling = background(perFrame.length, options);
  const first = Math.floor((startSeconds * sampleRate) / FRAME);
  const end = Math.min(perFrame.length, Math.ceil((endSeconds * sampleRate) / FRAME));
  let peak = 0,
    timeSeconds = startSeconds,
    framesAboveThreshold = 0,
    blind = 0;
  perFrame.fill(0, 0, first);
  perFrame.fill(0, end);
  for (let f = first; f < end; f++) {
    const excess = perFrame[f] - ceiling[f];
    perFrame[f] = excess;
    if (excess > peak) {
      peak = excess;
      timeSeconds = (f * FRAME) / sampleRate;
    }
    if (excess > threshold) framesAboveThreshold++;
    if (ceiling[f] >= threshold) blind++;
  }
  const frames = end - first;
  return { peak, timeSeconds, framesAboveThreshold, frames, blindShare: frames ? blind / frames : 0, perFrame };
}

/**
 * Find sharp edges without periodic twins (70–1100 Hz), for checking a voice or pitch shifter. Scans complete 128-sample frames overlapping the requested interval; a trailing partial frame cannot set the reference ceiling.
 * Each frame chooses the period with the least unmatched second difference, and counts when its peak exceeds the background by more than `threshold`.
 * Noise and consonants can cause false alarms. Small clicks can hide in noisy frames, especially when `blindShare` is high.
 * Omit `references` and `dry` for a zero background. For a setting change, pass `references: [oldOnly, newOnly]` to subtract the largest aligned background across those renders and the two neighbouring frames.
 * For a delayed live capture, pass `dry: { samples, latencySamples, spreadSamples }` instead: the search shifts back by the processor delay and covers the spread on each side plus one frame.
 * Check `controls.passed` first.
 */
export function scanClicks(samples: Float32Array, options: ScanOptions): ClickScan {
  const { sampleRate, dry, references, threshold = 0.2, startSeconds = 0, endSeconds = samples.length / sampleRate } = options;
  validate(samples, sampleRate);
  if (
    !(
      sampleRate >= 8000 &&
      sampleRate <= 384000 &&
      threshold >= HOT &&
      Number.isFinite(threshold) &&
      startSeconds >= 0 &&
      startSeconds * sampleRate < Math.floor(samples.length / FRAME) * FRAME &&
      startSeconds < endSeconds &&
      endSeconds <= samples.length / sampleRate
    )
  )
    throw new RangeError(
      "devtools: expected 8000–384000 Hz, threshold at least 0.01 and an interval overlapping a complete frame inside the recording",
    );
  if (
    (references && (dry || !references.length || references.some((r) => r.length !== samples.length))) ||
    (dry && (dry.samples.length < FRAME || ![dry.latencySamples, dry.spreadSamples].every((x) => Number.isFinite(x) && x >= 0)))
  )
    throw new RangeError("devtools: use aligned equal-length references or one dry input with nonnegative latency and spread");
  for (const ref of references ?? []) validate(ref, sampleRate);
  if (dry) validate(dry.samples, sampleRate);
  const clean = Float32Array.from({ length: 1024 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * i) / 128));
  const hit = clean.map((v, i) => (i < 512 ? v : v + 0.4));
  const probe: ScanOptions = {
    sampleRate,
    threshold,
    references: references ? [clean] : undefined,
    dry: dry ? { ...dry, samples: clean } : undefined,
  };
  const positive = scan(hit, probe).framesAboveThreshold > 0;
  const negative = scan(clean.slice(), probe).framesAboveThreshold === 0;
  return { ...scan(samples, options), controls: controls(positive, negative) };
}
