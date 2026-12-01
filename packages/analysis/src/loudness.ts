import type { PCMData } from "@audiorective/core";

/** Loudness and peak level of a piece of audio, measured as ITU-R BS.1770-4 defines them. Each value is `null` when it is undefined for the audio. */
export interface LoudnessResult {
  /** Gated integrated loudness in LUFS. `null` for silence and for audio shorter than one 400 ms block. */
  readonly integratedLUFS: number | null;
  /** True peak in dBTP: the highest level of the signal between the samples, from 4 times oversampling. At least `samplePeakDbFS`. `null` for digital silence. */
  readonly truePeakDbTP: number | null;
  /** Sample peak in dBFS: the highest absolute sample over all channels. `null` for digital silence. */
  readonly samplePeakDbFS: number | null;
}

const SILENCE_POWER = 1e-10;
const BLOCK_SECONDS = 0.4;
const HOP_SECONDS = 0.1;

/**
 * BS.1770 K-weighting: a high-shelf biquad (head effects, +4 dB above about 1.7 kHz) followed by a high-pass biquad (38 Hz).
 * The coefficients of the standard are for 48 kHz; these are the same filters derived for any sample rate (Brecht De Man's
 * parameterisation: centre frequency, Q and gain of each stage), which reproduces the standard at 48 kHz.
 */
function kWeight(input: Float32Array, sampleRate: number): Float64Array {
  let K = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  let Q = 0.7071752369554196;
  const Vh = 10 ** (3.999843853973347 / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const b = [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0];
  const a = [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  K = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  Q = 0.5003270373238773;
  a0 = 1 + K / Q + K * K;
  const c = [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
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

/**
 * The 48-tap interpolation filter of BS.1770-4 Annex 2 (4 times oversampling), as 4 polyphase rows of 12 taps. Row `p` makes the output
 * sample a quarter step (p/4) after an input sample. Rows 2 and 3 are the reverse of rows 1 and 0, as the filter is symmetric.
 */
const PHASE_0 = [
  0.001708984375, 0.010986328125, -0.0196533203125, 0.033203125, -0.0594482421875, 0.1373291015625, 0.97216796875, -0.102294921875, 0.047607421875,
  -0.026611328125, 0.014892578125, 0.00830078125,
];
const PHASE_1 = [
  -0.0291748046875, 0.029296875, -0.0517578125, 0.089111328125, -0.16650390625, 0.465087890625, 0.77978515625, -0.2003173828125, 0.1015625,
  -0.0582275390625, 0.0330810546875, -0.0189208984375,
];
const PHASES = [PHASE_0, PHASE_1, [...PHASE_1].reverse(), [...PHASE_0].reverse()];
const TAPS = 12;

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
