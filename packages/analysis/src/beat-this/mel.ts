/**
 * The Beat This! front end: a mono signal at 22 050 Hz becomes a log-mel spectrogram, one row per 20 ms.
 *
 * The numbers match `beat_this.preprocessing.LogMelSpect` (torchaudio `MelSpectrogram`) exactly:
 *
 * - `n_fft = 1024`, `hop = 441` (50 frames per second), periodic Hann window `w[i] = 0.5 - 0.5 cos(2 pi i / 1024)`.
 * - `center = true`: the signal is padded by 512 samples on each side by reflection (`pad_mode = "reflect"`, no repeat of the edge sample),
 *   so frame `t` is centred on sample `t * 441` and there are `1 + floor(n / 441)` frames.
 * - `power = 1` and `normalized = "frame_length"`: the magnitude `|STFT|` divided by `sqrt(n_fft) = 32`. (The window-energy
 *   normalisation `sqrt(sum w^2)` is a different option and is wrong here.)
 * - 128 mel bands from 30 Hz to 11 000 Hz on the Slaney mel scale, triangular filters without area normalisation (`norm = None`).
 * - `log1p(1000 * mel)`.
 */

/** Sample rate the model was trained at, in hertz. */
export const MODEL_SAMPLE_RATE = 22050;
/** Model frames per second. */
export const FRAMES_PER_SECOND = 50;
/** Mel bands per frame (the model input width). */
export const MEL_BANDS = 128;

const N_FFT = 1024;
const HOP = 441;
const BINS = N_FFT / 2 + 1;
const F_MIN = 30;
const F_MAX = 11000;
const LOG_MULTIPLIER = 1000;
const MAGNITUDE_SCALE = 1 / Math.sqrt(N_FFT);

/** Slaney mel scale: linear below 1 kHz (200/3 Hz per mel), logarithmic above (`ln 6.4 / 27` per mel). */
const hzToMel = (hz: number): number => (hz < 1000 ? hz / (200 / 3) : 15 + Math.log(hz / 1000) / (Math.log(6.4) / 27));
const melToHz = (mel: number): number => (mel < 15 ? mel * (200 / 3) : 1000 * Math.exp((Math.log(6.4) / 27) * (mel - 15)));

/** One triangular filter: weights for FFT bins `first ... first + weights.length - 1`. */
interface MelFilter {
  readonly first: number;
  readonly weights: Float64Array;
}

/** `torchaudio.functional.melscale_fbanks(513, 30, 11000, 128, 22050, norm=None, mel_scale="slaney")`, stored sparse. */
function buildFilters(): MelFilter[] {
  const edges: number[] = [];
  const lo = hzToMel(F_MIN);
  const hi = hzToMel(F_MAX);
  for (let i = 0; i < MEL_BANDS + 2; i++) edges.push(melToHz(lo + ((hi - lo) * i) / (MEL_BANDS + 1)));
  const filters: MelFilter[] = [];
  for (let m = 0; m < MEL_BANDS; m++) {
    const [left, centre, right] = [edges[m], edges[m + 1], edges[m + 2]];
    const weights: number[] = [];
    let first = -1;
    for (let k = 0; k < BINS; k++) {
      const hz = (k * MODEL_SAMPLE_RATE) / 2 / (BINS - 1);
      const w = Math.max(0, Math.min((hz - left) / (centre - left), (right - hz) / (right - centre)));
      if (w > 0) {
        if (first < 0) first = k;
        weights.push(w);
      } else if (first >= 0) break;
    }
    filters.push({ first: Math.max(first, 0), weights: Float64Array.from(weights) });
  }
  return filters;
}

interface Tables {
  readonly window: Float64Array;
  readonly reverse: Uint16Array;
  readonly cos: Float64Array;
  readonly sin: Float64Array;
  readonly filters: readonly MelFilter[];
}

let tables: Tables | undefined;

function getTables(): Tables {
  if (tables) return tables;
  const window = new Float64Array(N_FFT);
  const reverse = new Uint16Array(N_FFT);
  const cos = new Float64Array(N_FFT / 2);
  const sin = new Float64Array(N_FFT / 2);
  const bits = Math.log2(N_FFT);
  for (let i = 0; i < N_FFT; i++) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    reverse[i] = r;
  }
  for (let i = 0; i < N_FFT / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / N_FFT);
    sin[i] = -Math.sin((2 * Math.PI * i) / N_FFT);
  }
  tables = { window, reverse, cos, sin, filters: buildFilters() };
  return tables;
}

/** In-place radix-2 FFT of `re + i im` (length 1024). */
function fft(t: Tables, re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < N_FFT; i++) {
    const j = t.reverse[i];
    if (j > i) {
      let tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
      tmp = im[i];
      im[i] = im[j];
      im[j] = tmp;
    }
  }
  for (let size = 2; size <= N_FFT; size <<= 1) {
    const half = size >> 1;
    const step = N_FFT / size;
    for (let start = 0; start < N_FFT; start += size) {
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const c = t.cos[k * step];
        const d = t.sin[k * step];
        const tr = re[b] * c - im[b] * d;
        const ti = re[b] * d + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/** Number of spectrogram frames of `samples` samples at 22 050 Hz: `1 + floor(samples / 441)`. */
export function melFrameCount(samples: number): number {
  return samples === 0 ? 0 : 1 + Math.floor(samples / HOP);
}

/** Reflect padding without repeating the edge sample, valid for any index (the signal mirrors back and forth). */
function reflect(index: number, length: number): number {
  if (length === 1) return 0;
  const period = 2 * (length - 1);
  const i = ((index % period) + period) % period;
  return i < length ? i : period - i;
}

/**
 * Frames `from` up to (not including) `to` of the log-mel spectrogram of `signal` (mono, 22 050 Hz), row-major `[frame][band]`
 * as a `Float32Array` of `(to - from) * 128` values. Computing in ranges lets a caller yield to the event loop between slices.
 */
export function logMelFrames(signal: Float32Array, from: number, to: number): Float32Array {
  const t = getTables();
  const frames = Math.max(0, to - from);
  const out = new Float32Array(frames * MEL_BANDS);
  if (signal.length === 0) return out;
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const magnitude = new Float64Array(BINS);
  for (let f = 0; f < frames; f++) {
    const start = (from + f) * HOP - N_FFT / 2;
    for (let i = 0; i < N_FFT; i++) {
      const index = start + i;
      re[i] = (index >= 0 && index < signal.length ? signal[index] : signal[reflect(index, signal.length)]) * t.window[i];
      im[i] = 0;
    }
    fft(t, re, im);
    for (let k = 0; k < BINS; k++) magnitude[k] = Math.hypot(re[k], im[k]) * MAGNITUDE_SCALE;
    for (let m = 0; m < MEL_BANDS; m++) {
      const { first, weights } = t.filters[m];
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += weights[k] * magnitude[first + k];
      out[f * MEL_BANDS + m] = Math.log1p(LOG_MULTIPLIER * sum);
    }
  }
  return out;
}

/** The whole log-mel spectrogram of `signal` (mono, 22 050 Hz): `melFrameCount(signal.length) * 128` values, row-major `[frame][band]`. */
export function logMelSpectrogram(signal: Float32Array): Float32Array {
  return logMelFrames(signal, 0, melFrameCount(signal.length));
}
