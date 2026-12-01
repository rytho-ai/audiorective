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
 * The transform, window and mel filters are the shared ones of `../spectral` (the same code `measureSpectrogram` runs).
 */
import { createStft, melFilters, type MelFilter } from "../spectral";

/** Sample rate the model was trained at, in hertz. */
export const MODEL_SAMPLE_RATE = 22050;
/** Model frames per second. */
export const FRAMES_PER_SECOND = 50;
/** Mel bands per frame (the model input width). */
export const MEL_BANDS = 128;

const N_FFT = 1024;
const HOP = 441;
const F_MIN = 30;
const F_MAX = 11000;
const LOG_MULTIPLIER = 1000;
const MAGNITUDE_SCALE = 1 / Math.sqrt(N_FFT);

interface FrontEnd {
  readonly stft: ReturnType<typeof createStft>;
  readonly filters: readonly MelFilter[];
}

let frontEnd: FrontEnd | undefined;

function getFrontEnd(): FrontEnd {
  if (frontEnd) return frontEnd;
  const stft = createStft(N_FFT, HOP, "hann");
  frontEnd = { stft, filters: melFilters(stft.bins, MEL_BANDS, MODEL_SAMPLE_RATE, F_MIN, F_MAX) };
  return frontEnd;
}

/** Number of spectrogram frames of `samples` samples at 22 050 Hz: `1 + floor(samples / 441)`. */
export function melFrameCount(samples: number): number {
  return samples === 0 ? 0 : 1 + Math.floor(samples / HOP);
}

/**
 * Frames `from` up to (not including) `to` of the log-mel spectrogram of `signal` (mono, 22 050 Hz), row-major `[frame][band]`
 * as a `Float32Array` of `(to - from) * 128` values. Computing in ranges lets a caller yield to the event loop between slices.
 */
export function logMelFrames(signal: Float32Array, from: number, to: number): Float32Array {
  const { stft, filters } = getFrontEnd();
  const frames = Math.max(0, to - from);
  const out = new Float32Array(frames * MEL_BANDS);
  if (signal.length === 0) return out;
  const magnitude = new Float64Array(stft.bins);
  for (let f = 0; f < frames; f++) {
    stft.magnitudes(signal, from + f, magnitude);
    for (let k = 0; k < stft.bins; k++) magnitude[k] *= MAGNITUDE_SCALE;
    for (let m = 0; m < MEL_BANDS; m++) {
      const { first, weights } = filters[m];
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
