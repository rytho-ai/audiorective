import { spectrum } from "../src/engine/measure";

/** Largest sample-to-sample step of `y` in [from, to). */
export function maxStep(y: Float32Array, from: number, to: number): number {
  let step = 0;
  for (let i = Math.max(1, from); i < Math.min(y.length, to); i++) step = Math.max(step, Math.abs(y[i]! - y[i - 1]!));
  return step;
}

/** Longest run of samples below `thr` in [from, to). */
export function longestSilence(y: Float32Array, from: number, to: number, thr = 1e-4): number {
  let run = 0;
  let best = 0;
  for (let i = from; i < Math.min(y.length, to); i++) {
    if (Math.abs(y[i]!) < thr) best = Math.max(best, ++run);
    else run = 0;
  }
  return best;
}

export const rmsDb = (y: Float32Array, from: number, to: number): number => {
  let e = 0;
  for (let i = from; i < to; i++) e += y[i]! * y[i]!;
  return 10 * Math.log10(e / (to - from) + 1e-30);
};

/** A loop of `hz` at amplitude `amp` with a whole number of cycles in one second (no seam). */
export function sineSecond(ctx: BaseAudioContext, hz: number, amp: number): AudioBuffer {
  const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = amp * Math.sin((2 * Math.PI * hz * i) / ctx.sampleRate);
  return b;
}

/** The strongest spectral line that is not a harmonic of `f0`, in dB relative to the fundamental: what aliasing leaves behind. */
export function strongestNonHarmonicDb(y: Float32Array, sampleRate: number, f0: number, start: number): number {
  const N = 32768;
  const mag = spectrum(y, start, N);
  const bin = (hz: number) => (hz * N) / sampleRate;
  let fund = 0;
  for (let k = Math.round(bin(f0)) - 4; k <= Math.round(bin(f0)) + 4; k++) fund = Math.max(fund, mag[k]!);
  let worst = 0;
  for (let k = 13; k < mag.length; k++) {
    const h = Math.round(k / bin(f0));
    if (h >= 1 && Math.abs(k - h * bin(f0)) <= 9) continue;
    worst = Math.max(worst, mag[k]!);
  }
  return 20 * Math.log10(worst / fund);
}
