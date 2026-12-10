import type { PCMData } from "@audiorective/core";

/** The shape of a window applied to a frame before the transform. */
export type WindowKind = "hann" | "hamming" | "blackman" | "rectangular";

/** Thrown by `fft`, `windowFunction` and `measureSpectrogram` when an argument is out of range; `argument` names it. */
export class SpectrumArgumentError extends RangeError {
  /** The name of the offending argument, for example `fftSize` or `hop`. */
  readonly argument: string;
  constructor(argument: string, message: string) {
    super(message);
    this.name = "SpectrumArgumentError";
    this.argument = argument;
  }
}

const isPowerOfTwo = (n: number): boolean => Number.isInteger(n) && n >= 2 && (n & (n - 1)) === 0;

function assertSize(name: string, size: number): void {
  if (!isPowerOfTwo(size) || size > 65536) throw new SpectrumArgumentError(name, `${name} must be a power of two from 2 to 65536, got ${size}.`);
}

/**
 * The samples of a window of `length` points. `periodic` (default `true`) is the form for spectral analysis, where the window repeats
 * with period `length` (`0.5 - 0.5 cos(2 pi i / length)` for Hann); `false` is the symmetric form for filter design (period `length - 1`).
 */
export function windowFunction(kind: WindowKind, length: number, periodic = true): Float64Array {
  if (!Number.isInteger(length) || length < 1)
    throw new SpectrumArgumentError("length", `length must be a whole number of at least 1, got ${length}.`);
  const out = new Float64Array(length);
  const period = periodic ? length : Math.max(length - 1, 1);
  for (let i = 0; i < length; i++) {
    const x = (2 * Math.PI * i) / period;
    switch (kind) {
      case "hann":
        out[i] = 0.5 - 0.5 * Math.cos(x);
        break;
      case "hamming":
        out[i] = 0.54 - 0.46 * Math.cos(x);
        break;
      case "blackman":
        out[i] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
        break;
      case "rectangular":
        out[i] = 1;
        break;
    }
  }
  return out;
}

/** Twiddle factors and bit reversal of one transform size. */
export interface FftPlan {
  readonly size: number;
  readonly reverse: Uint32Array;
  readonly cos: Float64Array;
  readonly sin: Float64Array;
}

const plans = new Map<number, FftPlan>();

export function planFor(size: number): FftPlan {
  let plan = plans.get(size);
  if (plan) return plan;
  const reverse = new Uint32Array(size);
  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  const bits = Math.log2(size);
  for (let i = 0; i < size; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    reverse[i] = r;
  }
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size);
    sin[i] = -Math.sin((2 * Math.PI * i) / size);
  }
  plan = { size, reverse, cos, sin };
  plans.set(size, plan);
  return plan;
}

/** In-place radix-2 transform of `re + i im`; both arrays have `plan.size` entries. */
export function transform(plan: FftPlan, re: Float64Array, im: Float64Array): void {
  const n = plan.size;
  for (let i = 0; i < n; i++) {
    const j = plan.reverse[i];
    if (j > i) {
      let tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
      tmp = im[i];
      im[i] = im[j];
      im[j] = tmp;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const c = plan.cos[k * step];
        const d = plan.sin[k * step];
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

/** The spectrum of one real frame: bins `0 ... size / 2` (DC up to Nyquist), unnormalised. */
export interface FftResult {
  /** Real parts of bins `0 ... size / 2`: `size / 2 + 1` values. */
  readonly real: Float32Array;
  /** Imaginary parts of the same bins; bins 0 and `size / 2` are 0. */
  readonly imag: Float32Array;
  /** Magnitudes `sqrt(real^2 + imag^2)` of the same bins. A sine of amplitude `A` on bin `k` reads `A * size / 2` there (rectangular window). */
  readonly magnitude: Float32Array;
}

/**
 * The discrete Fourier transform of one real frame, `X[k] = sum x[n] e^(-2 pi i k n / size)`, with no scaling and no window (multiply the frame by
 * {@link windowFunction} first). `frame.length` must be a power of two from 2 to 65536. Because the input is real, the upper half of the spectrum
 * mirrors the lower, so only bins `0 ... size / 2` come back. Bin `k` is at `k * sampleRate / size` hertz. Parseval holds in this form:
 * `sum x[n]^2 = (|X[0]|^2 + 2 sum_{k=1}^{size/2-1} |X[k]|^2 + |X[size/2]|^2) / size`. Computed in 64-bit floats, returned as 32-bit.
 */
export function fft(frame: ArrayLike<number>): FftResult {
  const size = frame.length;
  assertSize("frame.length", size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) re[i] = frame[i];
  transform(planFor(size), re, im);
  const bins = size / 2 + 1;
  const real = new Float32Array(bins);
  const imag = new Float32Array(bins);
  const magnitude = new Float32Array(bins);
  for (let k = 0; k < bins; k++) {
    real[k] = re[k];
    imag[k] = im[k];
    magnitude[k] = Math.hypot(re[k], im[k]);
  }
  return { real, imag, magnitude };
}

/** Reflect padding without repeating the edge sample, valid for any index (the signal mirrors back and forth). */
function reflect(index: number, length: number): number {
  if (length === 1) return 0;
  const period = 2 * (length - 1);
  const i = ((index % period) + period) % period;
  return i < length ? i : period - i;
}

/**
 * A short-time Fourier transform with centred frames: frame `t` is centred on sample `t * hop`, reflected at both ends. So frame `t` covers
 * samples `t * hop - size / 2` up to `t * hop + size / 2` and is stamped with its centre, `frameTime(t, sampleRate)`; the first frame is centred on
 * the first sample, and a frame's start time is `frameTime(t, sampleRate) - size / 2 / sampleRate`.
 */
export interface Stft {
  /** Transform size in samples. */
  readonly size: number;
  /** Samples between the centres of neighbouring frames. */
  readonly hop: number;
  /** Bins per frame: `size / 2 + 1`. */
  readonly bins: number;
  /** Frames of a signal of `samples` samples: `1 + floor(samples / hop)`, 0 for none. */
  frameCount(samples: number): number;
  /** The time in seconds of the centre of frame `frame` for audio at `sampleRate`: `frame * hop / sampleRate`. */
  frameTime(frame: number, sampleRate: number): number;
  /** Writes the magnitudes `|STFT|` of frame `frame` of `signal` (unnormalised, window applied) into `out` (`bins` values). */
  magnitudes(signal: Float32Array, frame: number, out: Float64Array): void;
}

/** Builds the transform for `size`, `hop` and `window` (a name, or the `size` samples to use). */
export function createStft(size: number, hop: number, window: WindowKind | Float64Array): Stft {
  assertSize("fftSize", size);
  if (!Number.isInteger(hop) || hop < 1) throw new SpectrumArgumentError("hop", `hop must be a whole number of samples of at least 1, got ${hop}.`);
  const weights = typeof window === "string" ? windowFunction(window, size) : window;
  const plan = planFor(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const bins = size / 2 + 1;
  return {
    size,
    hop,
    bins,
    frameTime: (frame, sampleRate) => (frame * hop) / sampleRate,
    frameCount: (samples) => (samples === 0 ? 0 : 1 + Math.floor(samples / hop)),
    magnitudes(signal, frame, out) {
      const start = frame * hop - size / 2;
      for (let i = 0; i < size; i++) {
        const index = start + i;
        re[i] = (index >= 0 && index < signal.length ? signal[index] : signal[reflect(index, signal.length)]) * weights[i];
        im[i] = 0;
      }
      transform(plan, re, im);
      for (let k = 0; k < bins; k++) out[k] = Math.hypot(re[k], im[k]);
    },
  };
}

/** Slaney mel scale: linear below 1 kHz (200/3 Hz per mel), logarithmic above (`ln 6.4 / 27` per mel). */
export const hzToMel = (hz: number): number => (hz < 1000 ? hz / (200 / 3) : 15 + Math.log(hz / 1000) / (Math.log(6.4) / 27));
/** Inverse of {@link hzToMel}. */
export const melToHz = (mel: number): number => (mel < 15 ? mel * (200 / 3) : 1000 * Math.exp((Math.log(6.4) / 27) * (mel - 15)));

/** One triangular filter: weights for FFT bins `first ... first + weights.length - 1`. */
export interface MelFilter {
  readonly first: number;
  readonly weights: Float64Array;
  /** Centre of the triangle in hertz. */
  readonly centre: number;
}

/**
 * `torchaudio.functional.melscale_fbanks(bins, minHz, maxHz, bands, sampleRate, norm=None, mel_scale="slaney")`, stored sparse: `bands` triangles
 * whose corners are evenly spaced on the Slaney mel scale from `minHz` to `maxHz`, unit height, no area normalisation.
 */
export function melFilters(bins: number, bands: number, sampleRate: number, minHz: number, maxHz: number): MelFilter[] {
  const lo = hzToMel(minHz);
  const hi = hzToMel(maxHz);
  const edges: number[] = [];
  for (let i = 0; i < bands + 2; i++) edges.push(melToHz(lo + ((hi - lo) * i) / (bands + 1)));
  const filters: MelFilter[] = [];
  for (let m = 0; m < bands; m++) {
    const [left, centre, right] = [edges[m], edges[m + 1], edges[m + 2]];
    const weights: number[] = [];
    let first = -1;
    for (let k = 0; k < bins; k++) {
      const hz = (k * sampleRate) / 2 / (bins - 1);
      const w = Math.max(0, Math.min((hz - left) / (centre - left), (right - hz) / (right - centre)));
      if (w > 0) {
        if (first < 0) first = k;
        weights.push(w);
      } else if (first >= 0) break;
    }
    filters.push({ first: Math.max(first, 0), weights: Float64Array.from(weights), centre });
  }
  return filters;
}

/** Options of {@link melFilterbank}. */
export interface MelFilterbankOptions {
  /** Sample rate of the audio the magnitudes come from. */
  readonly sampleRate: number;
  /** The transform size the magnitudes come from: a power of two from 2 to 65536. They have `fftSize / 2 + 1` bins. */
  readonly fftSize: number;
  /** Number of mel bands, at least 1. */
  readonly bands: number;
  /** Lowest frequency in hertz. Default 0. */
  readonly fMin?: number;
  /** Highest frequency in hertz, at most the Nyquist frequency. Default the Nyquist frequency. */
  readonly fMax?: number;
}

/** A mel filterbank: triangular filters evenly spaced on the Slaney mel scale, unit height, no area normalisation. */
export interface MelFilterbank {
  /** Number of bands, the length of what `apply` returns. */
  readonly bands: number;
  /** The centre of each band in hertz. */
  readonly centres: Float32Array;
  /** Applies the filters to one magnitude spectrum (`fftSize / 2 + 1` bins, linear amplitude), giving one value per band, still linear. */
  apply(magnitude: ArrayLike<number>): Float32Array;
}

/**
 * Builds a mel filterbank for magnitude spectra of `fftSize` at `sampleRate` (the same filters as
 * `torchaudio.functional.melscale_fbanks(norm=None, mel_scale="slaney")`). Throws `SpectrumArgumentError` for a size that is not a power of two,
 * `bands` below 1 or a frequency range that is not `0 <= fMin < fMax <= sampleRate / 2`.
 */
export function melFilterbank(options: MelFilterbankOptions): MelFilterbank {
  const { sampleRate, fftSize, bands } = options;
  assertSize("fftSize", fftSize);
  if (!Number.isInteger(bands) || bands < 1) throw new SpectrumArgumentError("bands", `bands must be a whole number of at least 1, got ${bands}.`);
  const fMin = options.fMin ?? 0;
  const fMax = options.fMax ?? sampleRate / 2;
  if (!(fMin >= 0 && fMax > fMin && fMax <= sampleRate / 2))
    throw new SpectrumArgumentError(
      "fMax",
      `fMin and fMax must satisfy 0 <= fMin < fMax <= ${sampleRate / 2} (the Nyquist frequency), got ${fMin} and ${fMax}.`,
    );
  const bins = fftSize / 2 + 1;
  const filters = melFilters(bins, bands, sampleRate, fMin, fMax);
  return {
    bands,
    centres: Float32Array.from(filters, (filter) => filter.centre),
    apply(magnitude) {
      const out = new Float32Array(bands);
      for (let m = 0; m < bands; m++) {
        const { first, weights } = filters[m];
        let sum = 0;
        for (let k = 0; k < weights.length; k++) sum += weights[k] * magnitude[first + k];
        out[m] = sum;
      }
      return out;
    },
  };
}

/** Options of {@link measureSpectrogram}. */
export interface SpectrogramOptions {
  /** Transform size, a power of two from 2 to 65536. Default 2048. */
  fftSize?: number;
  /** Samples between the centres of neighbouring frames, at least 1. Default `fftSize / 4`. */
  hop?: number;
  /** The window applied to each frame. Default `"hann"`. */
  window?: WindowKind;
  /**
   * `"linear"` (default): one row per FFT bin (`fftSize / 2 + 1`), values are amplitudes. `"log"`: the same bins in decibels. `"mel"`: `melBands`
   * rows spaced evenly on the Slaney mel scale, values in decibels.
   */
  scale?: "linear" | "log" | "mel";
  /** Mel rows for `scale: "mel"`, at least 1. Default 128. */
  melBands?: number;
  /** Lowest frequency of the mel rows in hertz. Default 0. */
  minHz?: number;
  /** Highest frequency of the mel rows in hertz, at most the Nyquist frequency. Default the Nyquist frequency. */
  maxHz?: number;
}

/** A spectrogram: `frames` rows in time, `bins` columns in frequency, row-major in `data`. */
export interface Spectrogram {
  /** Number of frames (time steps): `1 + floor(samples / hop)`, 0 for empty audio. */
  readonly frames: number;
  /** Values per frame: FFT bins for `"linear"` and `"log"`, `melBands` for `"mel"`. */
  readonly bins: number;
  /** `frames * bins` values, frame after frame: the value of frame `t` and bin `b` is `data[t * bins + b]`. Amplitudes for `"linear"`, decibels for `"log"` and `"mel"`. */
  readonly data: Float32Array;
  /** The time of the centre of every frame in seconds: `t * hop / sampleRate`. */
  readonly times: Float32Array;
  /** The frequency of every bin in hertz: the FFT bin frequency, or the centre of the mel triangle. */
  readonly frequencies: Float32Array;
}

/** Floor of the decibel scales, so silence reads -120 dB instead of -Infinity. */
const FLOOR_DB = -120;
const toDb = (amplitude: number): number => Math.max(FLOOR_DB, 20 * Math.log10(Math.max(amplitude, 1e-12)));

/**
 * The short-time Fourier magnitude spectrogram of `audio` (every channel averaged to mono). Frames are centred: frame `t` is centred on sample
 * `t * hop`, with the signal reflected at both ends, so the first frame is centred on the first sample and there are `1 + floor(samples / hop)`
 * frames (the framing of `torch.stft(center=True)` and of the Beat This! front end). Amplitudes are scaled so that a sine of amplitude `A` peaks at `A`
 * in its bin whatever the window and size (the window's coherent gain is divided out). `"log"` and `"mel"` give decibels relative to a full-scale
 * sine (0 dB), floored at -120 dB. The mel rows are triangular filters over the amplitude bins with unit height, so a sine on a filter's centre
 * reads about its amplitude. Pure, synchronous and free of DOM.
 */
export function measureSpectrogram(audio: PCMData, options: SpectrogramOptions = {}): Spectrogram {
  const size = options.fftSize ?? 2048;
  assertSize("fftSize", size);
  const hop = options.hop ?? Math.max(1, size / 4);
  const window = options.window ?? "hann";
  const scale = options.scale ?? "linear";
  const stft = createStft(size, hop, window);
  const { sampleRate } = audio;
  const samples = audio.channels[0]?.length ?? 0;
  const mono = new Float32Array(samples);
  for (const channel of audio.channels) for (let i = 0; i < samples; i++) mono[i] += channel[i] / audio.channels.length;
  const weights = windowFunction(window, size);
  let gain = 0;
  for (const w of weights) gain += w;
  const scaleFactor = 2 / gain;
  const nyquist = sampleRate / 2;
  let filters: MelFilter[] | undefined;
  let bins = stft.bins;
  if (scale === "mel") {
    const bands = options.melBands ?? 128;
    const minHz = options.minHz ?? 0;
    const maxHz = options.maxHz ?? nyquist;
    if (!Number.isInteger(bands) || bands < 1)
      throw new SpectrumArgumentError("melBands", `melBands must be a whole number of at least 1, got ${bands}.`);
    if (!(minHz >= 0 && maxHz > minHz && maxHz <= nyquist))
      throw new SpectrumArgumentError(
        "maxHz",
        `minHz and maxHz must satisfy 0 <= minHz < maxHz <= ${nyquist} (the Nyquist frequency), got ${minHz} and ${maxHz}.`,
      );
    filters = melFilters(stft.bins, bands, sampleRate, minHz, maxHz);
    bins = bands;
  }
  const frames = stft.frameCount(samples);
  const data = new Float32Array(frames * bins);
  const magnitude = new Float64Array(stft.bins);
  for (let f = 0; f < frames; f++) {
    stft.magnitudes(mono, f, magnitude);
    if (filters) {
      for (let m = 0; m < bins; m++) {
        const { first, weights: taps } = filters[m];
        let sum = 0;
        for (let k = 0; k < taps.length; k++) sum += taps[k] * magnitude[first + k];
        data[f * bins + m] = toDb(sum * scaleFactor);
      }
    } else {
      for (let k = 0; k < bins; k++) {
        const value = magnitude[k] * scaleFactor;
        data[f * bins + k] = scale === "log" ? toDb(value) : value;
      }
    }
  }
  const times = Float32Array.from({ length: frames }, (_, t) => (t * hop) / sampleRate);
  const frequencies = filters
    ? Float32Array.from(filters, (filter) => filter.centre)
    : Float32Array.from({ length: bins }, (_, k) => (k * sampleRate) / size);
  return { frames, bins, data, times, frequencies };
}
