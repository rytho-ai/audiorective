/**
 * Half-band filter design for the oversampled shaper. A half-band low-pass has its cutoff at a quarter of its own
 * sample rate and every second tap (except the centre) exactly zero, so a polyphase stage costs about half of a plain FIR.
 */

/** The oversampling factors the shaper worklet runs. */
export type OversampleFactor = "2x" | "4x";

/** Kaiser window shape for every stage: about 60 dB of stop-band rejection for the tap counts below. */
const KAISER_BETA = 6;

/**
 * Tap counts per stage, outermost stage first (the stage that works at the lower rate).
 * The 2x filter has 23 taps; 4x chains a 35-tap stage (base rate to 2x) and a 9-tap one (2x to 4x, whose outer taps are zero, so seven effective).
 * Each count is chosen so the round trip delay is a whole number of base-rate samples.
 */
const STAGE_LENGTHS: Readonly<Record<OversampleFactor, readonly number[]>> = { "2x": [23], "4x": [35, 9] };

function bessel0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 50; k++) {
    term *= (x / 2 / k) ** 2;
    sum += term;
  }
  return sum;
}

/** Kaiser-windowed half-band low-pass of an odd `length`, scaled to unity gain at DC. */
export function halfbandTaps(length: number): Float64Array {
  const centre = (length - 1) / 2;
  const taps = new Float64Array(length);
  let sum = 0;
  for (let n = 0; n < length; n++) {
    const m = n - centre;
    const sinc = m === 0 ? 0.5 : Math.sin((Math.PI * m) / 2) / (Math.PI * m);
    const r = m / (centre + 1e-9);
    taps[n] = (sinc * bessel0(KAISER_BETA * Math.sqrt(Math.max(0, 1 - r * r)))) / bessel0(KAISER_BETA);
    sum += taps[n]!;
  }
  for (let n = 0; n < length; n++) taps[n]! /= sum;
  return taps;
}

/** The taps of every stage for `factor`, outermost stage first. */
export function oversampleStages(factor: OversampleFactor): number[][] {
  return STAGE_LENGTHS[factor].map((length) => Array.from(halfbandTaps(length)));
}

/**
 * Samples (at the context's rate) between an impulse entering the shaper and its peak leaving it: the up and down filters
 * of every stage, `(length - 1)` taps at that stage's rate each, converted to base-rate samples. Whole by construction.
 */
export function oversampleLatency(factor: OversampleFactor): number {
  return STAGE_LENGTHS[factor].reduce((sum, length, stage) => sum + (length - 1) / 2 ** stage / 2, 0);
}
