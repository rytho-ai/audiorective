/** Constants and filters of ITU-R BS.1770-4 shared by `measureLoudness` (offline) and `LiveLoudness` (its worklet gets them as data). */

/** Coefficients of the two K-weighting biquads for one sample rate: the shelf `b`/`a` and the high-pass poles `c` (its zeros are fixed at 1, -2, 1). */
export interface KWeighting {
  readonly b: readonly number[];
  readonly a: readonly number[];
  readonly c: readonly number[];
}

/**
 * BS.1770 K-weighting: a high-shelf biquad (head effects, +4 dB above about 1.7 kHz) followed by a high-pass biquad (38 Hz).
 * The coefficients of the standard are for 48 kHz; these are the same filters derived for any sample rate (Brecht De Man's
 * parameterisation: centre frequency, Q and gain of each stage), which reproduces the standard at 48 kHz.
 */
export function kWeighting(sampleRate: number): KWeighting {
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
  return { b, a, c };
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
export const PHASES = [PHASE_0, PHASE_1, [...PHASE_1].reverse(), [...PHASE_0].reverse()];
export const TAPS = 12;
