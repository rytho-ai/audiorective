/**
 * `@audiorective/analysis/loudness`: integrated loudness, true peak and sample peak. Results are `LoudnessResult`. `measureLoudness` is the
 * synchronous measurement; `loudnessAnalyzer` is the same behind the analyzer socket. Pure, so it runs anywhere, including in a Worker.
 */
import type { PCMData } from "@audiorective/core";
import { normalizeAnalysis, type AnalyzerInfo, type DescribedAnalyzer, type LoudnessResult } from "./index";
import { BUILTIN } from "./catalog";
import { durationOf } from "./socket";
import { kWeighting, PHASES, TAPS } from "./bs1770";

/** The built-in loudness analyzers (the same list as `catalog("loudness")` without your own). */
export const loudnessCatalog: readonly AnalyzerInfo[] = BUILTIN.loudness;

const SILENCE_POWER = 1e-10;
const BLOCK_SECONDS = 0.4;
const HOP_SECONDS = 0.1;

/** K-weights one channel (see {@link kWeighting}). */
function kWeight(input: Float32Array, sampleRate: number): Float64Array {
  const { b, a, c } = kWeighting(sampleRate);
  const out = new Float64Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let u1 = 0;
  let u2 = 0;
  for (let index = 0; index < input.length; index++) {
    const x = input[index];
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    const v = y - c[0] * u1 - c[1] * u2;
    out[index] = v - 2 * u1 + u2;
    u2 = u1;
    u1 = v;
  }
  return out;
}

/**
 * Integrated loudness: K-weight every channel, take the mean square of each 400 ms block (75% overlap, a block every 100 ms), sum the channels
 * (every channel weighs 1, as for mono and stereo), then apply the two gates of the standard: blocks quieter than -70 LUFS go, then blocks
 * more than 10 LU below the average of the rest go. The loudness of what remains is `-0.691 + 10 log10(mean power)`.
 */
function integratedLufs(channels: readonly Float32Array[], sampleRate: number): number | null {
  const frames = channels[0]?.length ?? 0;
  const block = Math.round(BLOCK_SECONDS * sampleRate);
  const hop = Math.round(HOP_SECONDS * sampleRate);
  if (frames < block) return null;
  const weighted = channels.map((channel) => kWeight(channel, sampleRate));
  const prefix = new Float64Array(frames + 1);
  for (let frame = 0; frame < frames; frame++) {
    let energy = 0;
    for (const channel of weighted) energy += channel[frame] * channel[frame];
    prefix[frame + 1] = prefix[frame] + energy;
  }
  const powers: number[] = [];
  for (let start = 0; start + block <= frames; start += hop) powers.push((prefix[start + block] - prefix[start]) / block);
  const lufs = (power: number) => -0.691 + 10 * Math.log10(power);
  const absolute = powers.filter((power) => power > SILENCE_POWER && lufs(power) > -70);
  if (!absolute.length) return null;
  const threshold = lufs(absolute.reduce((sum, power) => sum + power, 0) / absolute.length) - 10;
  const gated = absolute.filter((power) => lufs(power) > threshold);
  return gated.length ? lufs(gated.reduce((sum, power) => sum + power, 0) / gated.length) : null;
}

/** Highest absolute value of the signal at the three in-between positions of every sample gap. The positions on the samples are the sample peak. */
function betweenSamplesPeak(channel: Float32Array): number {
  let peak = 0;
  // The filter delays the output by 6 input samples, so run 12 samples past the end to read the signal's last gaps.
  for (let n = 0; n < channel.length + TAPS; n++) {
    for (let p = 1; p < 4; p++) {
      const row = PHASES[p];
      let sum = 0;
      for (let k = 0; k < TAPS; k++) {
        const i = n - k;
        if (i >= 0 && i < channel.length) sum += row[k] * channel[i];
      }
      const magnitude = Math.abs(sum);
      if (magnitude > peak) peak = magnitude;
    }
  }
  return peak;
}

const toDb = (amplitude: number): number | null => (amplitude > 0 ? 20 * Math.log10(amplitude) : null);

/**
 * Measures the integrated loudness (BS.1770-4 with the two gates), the true peak (4 times oversampling with the interpolation filter of the standard's
 * Annex 2, at every sample rate) and the sample peak of `audio`. Every channel counts with weight 1 (mono and stereo; surround weights are not applied).
 * The true peak is at least the sample peak. Pure, synchronous and free of DOM, so it runs anywhere, including in a Worker; the cost is linear in the length (a minute of stereo at 48 kHz takes well under a second).
 */
export function measureLoudness(audio: PCMData): LoudnessResult {
  const { channels, sampleRate } = audio;
  let samplePeak = 0;
  let betweenPeak = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) samplePeak = Math.max(samplePeak, Math.abs(channel[i]));
    betweenPeak = Math.max(betweenPeak, betweenSamplesPeak(channel));
  }
  return {
    integratedLUFS: integratedLufs(channels, sampleRate),
    truePeakDbTP: toDb(Math.max(samplePeak, betweenPeak)),
    samplePeakDbFS: toDb(samplePeak),
  };
}

/**
 * The built-in loudness analyzer: `measureLoudness` behind the socket, so loudness can be requested like any other kind (and swapped for a server through
 * `httpAnalyzer("loudness", ...)`). It measures every channel at the audio's own rate (id `"loudness/bs1770"`). Rejects with the signal's reason when
 * `options.signal` is already aborted.
 */
export const loudnessAnalyzer: DescribedAnalyzer<"loudness"> = Object.assign(
  async (audio: PCMData, options?: { readonly signal?: AbortSignal }) => {
    options?.signal?.throwIfAborted();
    return normalizeAnalysis("loudness", measureLoudness(audio), durationOf(audio));
  },
  { info: BUILTIN.loudness[0] },
);
