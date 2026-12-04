import type { PCMData } from "@audiorective/core";
import { createStft } from "./spectral";

/** The 12 pitch-class names, sharps only, from C. */
export const PITCH_CLASSES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/** Tuning of the chroma: A4 = 440 Hz, three bins per semitone. */
const BINS_PER_SEMITONE = 3;
const CHROMA_BINS = 12 * BINS_PER_SEMITONE;

/** Knobs of the chroma front end; the defaults are the shipped ones. Internal, used by the measurement harness. */
export interface ChromaOptions {
  /** Transform size; default picked from the sample rate (about 0.37 s). */
  fftSize?: number;
  /** Frame hop in samples; default `fftSize`. */
  hop?: number;
  minHz?: number;
  maxHz?: number;
  /** Strongest spectral peaks kept per frame. */
  maxPeaks?: number;
  /** Harmonics each peak also supports (as the 1st..nth harmonic of a lower pitch). */
  harmonics?: number;
  /** Weight of harmonic `h` relative to the 1st: `harmonicDecay ** (h - 1)`. */
  harmonicDecay?: number;
  /** Whiten the peaks by the local spectral envelope. */
  whiten?: boolean;
  /** Exponent applied to peak magnitudes (before whitening division, after if whitened). */
  compress?: number;
  /** One-pole high-pass cut-off in Hz applied before the transform; 0 for none. */
  highPassHz?: number;
  /** Estimate a tuning offset of up to a third of a semitone from the track's chroma. */
  detune?: boolean;
  /** Peaks quieter than this fraction of the frame's strongest peak are ignored. */
  peakFloor?: number;
  /** A peak counts only if the neighbouring frames hold at least this fraction of its magnitude near the same bin; 0 for off. */
  persist?: number;
  /** How a frame's chroma is scaled before summing: `max` (default), `none`, or `sqrt`. */
  frameNorm?: "max" | "none" | "sqrt";
}

/**
 * The averaged pitch-class profile of `audio`: 12 values from C to B, each the energy summed over the track, scaled to a maximum of 1.
 * Returns `null` for silence. Follows the front end of Faraldo et al., "Key Estimation in Electronic Dance Music" (ECIR 2016; thesis
 * chapter 6, 2017): long non-overlapping frames, spectral peaks, optional whitening, a harmonic pitch class profile with three bins per
 * semitone and a once-per-track detuning correction. Written from the descriptions in those texts.
 */
export async function trackChroma(
  audio: PCMData,
  options: ChromaOptions = {},
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<Float64Array | null> {
  const rate = audio.sampleRate;
  const samples = audio.channels[0]?.length ?? 0;
  if (samples === 0) return null;
  const size = options.fftSize ?? 2 ** Math.round(Math.log2(rate * 0.186));
  const hop = options.hop ?? size / 2;
  const minHz = options.minHz ?? 25;
  const maxHz = Math.min(options.maxHz ?? 3500, rate / 2 - 1);
  const maxPeaks = options.maxPeaks ?? 30;
  const harmonics = options.harmonics ?? 4;
  const decay = options.harmonicDecay ?? 0.8;
  const whiten = options.whiten ?? false;
  const compress = options.compress ?? 1;
  const floor = options.peakFloor ?? 1e-4;

  const mono = new Float32Array(samples);
  for (const channel of audio.channels) for (let i = 0; i < samples; i++) mono[i] += channel[i] / audio.channels.length;
  if (options.highPassHz) {
    const a = Math.exp((-2 * Math.PI * options.highPassHz) / rate);
    // two cascaded one-pole high-passes
    for (let pass = 0; pass < 2; pass++) {
      let x1 = 0;
      let y1 = 0;
      for (let i = 0; i < samples; i++) {
        const x = mono[i];
        const y = a * (y1 + x - x1);
        x1 = x;
        y1 = y;
        mono[i] = y;
      }
    }
  }

  const persist = options.persist ?? 0.3;
  const frameNorm = options.frameNorm ?? "max";
  const stft = createStft(size, hop, "hann");
  const ring = [new Float64Array(stft.bins), new Float64Array(stft.bins), new Float64Array(stft.bins)];
  const frames = stft.frameCount(samples);
  const mag = new Float64Array(stft.bins);
  const binHz = rate / size;
  const first = Math.max(1, Math.floor(minHz / binHz));
  const last = Math.min(stft.bins - 2, Math.ceil(maxHz / binHz));
  const env = new Float64Array(stft.bins);
  const sum = new Float64Array(CHROMA_BINS);
  const frame = new Float64Array(CHROMA_BINS);
  const peakBin: number[] = [];
  const peakFreq: number[] = [];
  const peakMag: number[] = [];
  let counted = 0;
  let lastYield = performance.now();
  signal?.throwIfAborted();

  for (let t = 0; t < frames; t++) {
    if (performance.now() - lastYield > 25) {
      onProgress?.(t / frames);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      lastYield = performance.now();
    }
    // frames are centred on t * hop; keep those whose centre lies in the audio
    if (persist > 0) {
      // ring holds frames t-1, t, t+1 at index frame % 3
      if (t === 0) {
        stft.magnitudes(mono, 0, ring[0]);
        ring[2].set(ring[0]);
      }
      stft.magnitudes(mono, Math.min(t + 1, frames - 1), ring[(t + 1) % 3]);
      mag.set(ring[t % 3]);
    } else stft.magnitudes(mono, t, mag);
    let top = 0;
    for (let k = first; k <= last; k++) if (mag[k] > top) top = mag[k];
    if (top <= 0) continue;
    if (whiten) {
      // spectral envelope: running mean of magnitude over a band that widens with frequency (about a minor third each side)
      let prefix = 0;
      const cum = new Float64Array(stft.bins + 1);
      for (let k = 0; k < stft.bins; k++) {
        prefix += mag[k];
        cum[k + 1] = prefix;
      }
      for (let k = first; k <= last; k++) {
        const half = Math.max(2, Math.round(k * 0.19));
        const lo = Math.max(0, k - half);
        const hi = Math.min(stft.bins - 1, k + half);
        env[k] = (cum[hi + 1] - cum[lo]) / (hi - lo + 1);
      }
    }
    peakBin.length = 0;
    for (let k = first; k <= last; k++) {
      const m = mag[k];
      if (!(m > mag[k - 1] && m >= mag[k + 1] && m > top * floor)) continue;
      if (persist > 0) {
        const prev = ring[(t + 2) % 3];
        const next = ring[(t + 1) % 3];
        const near = (f: Float64Array) => Math.max(f[k - 1], f[k], f[k + 1]);
        if (near(prev) < persist * m || near(next) < persist * m) continue;
      }
      peakBin.push(k);
    }
    // keep the strongest peaks
    if (peakBin.length > maxPeaks) {
      peakBin.sort((a, b) => mag[b] - mag[a]);
      peakBin.length = maxPeaks;
    }
    peakFreq.length = 0;
    peakMag.length = 0;
    for (const k of peakBin) {
      const a = Math.log(mag[k - 1] + 1e-12);
      const b = Math.log(mag[k] + 1e-12);
      const c = Math.log(mag[k + 1] + 1e-12);
      const denom = a - 2 * b + c;
      const shift = denom === 0 ? 0 : (0.5 * (a - c)) / denom;
      peakFreq.push((k + shift) * binHz);
      const m = whiten ? mag[k] / (env[k] + 1e-12) : mag[k] / top;
      peakMag.push(m ** compress);
    }
    frame.fill(0);
    for (let p = 0; p < peakFreq.length; p++) {
      for (let h = 1; h <= harmonics; h++) {
        const pitch = peakFreq[p] / h;
        if (pitch < minHz) break;
        const position = CHROMA_BINS * Math.log2(pitch / 440);
        const weight = peakMag[p] * decay ** (h - 1);
        // cosine window one semitone wide over the neighbouring bins
        const centre = Math.round(position);
        for (let d = -BINS_PER_SEMITONE; d <= BINS_PER_SEMITONE; d++) {
          const dist = (centre + d - position) / BINS_PER_SEMITONE;
          if (Math.abs(dist) > 1) continue;
          const bin = (((centre + d) % CHROMA_BINS) + CHROMA_BINS) % CHROMA_BINS;
          frame[bin] += weight * Math.cos((Math.PI / 2) * dist) ** 2;
        }
      }
    }
    let frameMax = 0;
    for (let i = 0; i < CHROMA_BINS; i++) if (frame[i] > frameMax) frameMax = frame[i];
    if (frameMax <= 0) continue;
    const scale = frameNorm === "max" ? 1 / frameMax : frameNorm === "sqrt" ? 1 / Math.sqrt(frameMax) : 1 / top;
    for (let i = 0; i < CHROMA_BINS; i++) sum[i] += frame[i] * scale;
    counted++;
  }
  onProgress?.(1);
  if (counted === 0) return null;

  // detuning: the strongest bin is the tonic or the fifth, which sit on semitone centres; shift by the offset of that bin from its centre
  let shift = 0;
  if (options.detune ?? true) {
    let best = 0;
    for (let i = 1; i < CHROMA_BINS; i++) if (sum[i] > sum[best]) best = i;
    const r = best % BINS_PER_SEMITONE;
    shift = r === 0 ? 0 : r === 1 ? 1 : -1;
  }
  const out = new Float64Array(12);
  // bin 0 is A (440 Hz); pitch class of semitone s from A is (s + 9) % 12
  for (let s = 0; s < 12; s++) {
    let v = 0;
    for (let d = -1; d <= 1; d++) v += sum[(((s * BINS_PER_SEMITONE + d + shift) % CHROMA_BINS) + CHROMA_BINS) % CHROMA_BINS];
    out[(s + 9) % 12] = v;
  }
  const max = Math.max(...out);
  for (let i = 0; i < 12; i++) out[i] /= max;
  return out;
}

/** A pair of 12-value key profiles, the weight of each pitch class relative to the tonic (index 0). */
export interface KeyProfile {
  readonly major: readonly number[];
  readonly minor: readonly number[];
}

/** Krumhansl and Kessler (1982) probe-tone ratings, as tabulated in Krumhansl, "Cognitive Foundations of Musical Pitch" (1990). */
export const KRUMHANSL: KeyProfile = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};

/** Temperley (1999), "What's Key for Key?", Music Perception 17(1): the revised profiles of the Krumhansl-Schmuckler model. */
export const TEMPERLEY: KeyProfile = {
  major: [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0],
  minor: [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0],
};

/** Faraldo et al. (2016; thesis 2017, fig. 6.5 top): median averaged chroma of 925 EDM tracks, "EDMA". */
export const EDMA: KeyProfile = {
  major: [1.0, 0.29, 0.5, 0.4, 0.6, 0.56, 0.32, 0.8, 0.32, 0.45, 0.42, 0.39],
  minor: [1.0, 0.31, 0.44, 0.58, 0.33, 0.49, 0.29, 0.78, 0.43, 0.29, 0.53, 0.32],
};

/** Faraldo et al. (thesis 2017, fig. 6.12 top): median chroma of 600 Beatport tracks, half major, half minor, "BRAW". */
export const BRAW: KeyProfile = {
  major: [1.0, 0.16, 0.42, 0.16, 0.53, 0.37, 0.16, 0.77, 0.17, 0.38, 0.21, 0.3],
  minor: [1.0, 0.23, 0.36, 0.39, 0.29, 0.38, 0.2, 0.74, 0.27, 0.22, 0.42, 0.23],
};

/** Faraldo et al. (thesis 2017, fig. 6.12 bottom): BRAW with the non-diatonic degrees zeroed, "BGATE". */
export const BGATE: KeyProfile = {
  major: [1.0, 0.0, 0.42, 0.0, 0.53, 0.37, 0.0, 0.77, 0.0, 0.38, 0.21, 0.3],
  minor: [1.0, 0.0, 0.36, 0.39, 0.0, 0.38, 0.0, 0.74, 0.27, 0.0, 0.42, 0.23],
};

/** A scored candidate key. */
export interface KeyScore {
  readonly tonic: (typeof PITCH_CLASSES)[number];
  readonly mode: "major" | "minor";
  readonly score: number;
}

/** Pearson correlation of `chroma` with `profile` rotated to start on `tonic`. */
function correlate(chroma: ArrayLike<number>, profile: readonly number[], tonic: number): number {
  let cm = 0;
  let pm = 0;
  for (let i = 0; i < 12; i++) {
    cm += chroma[i];
    pm += profile[(i - tonic + 12) % 12];
  }
  cm /= 12;
  pm /= 12;
  let num = 0;
  let cd = 0;
  let pd = 0;
  for (let i = 0; i < 12; i++) {
    const c = chroma[i] - cm;
    const p = profile[(i - tonic + 12) % 12] - pm;
    num += c * p;
    cd += c * c;
    pd += p * p;
  }
  return cd === 0 || pd === 0 ? 0 : num / Math.sqrt(cd * pd);
}

/** All 24 keys scored against `profile` (Pearson correlation, -1 to 1), best first. */
export function scoreKeys(chroma: ArrayLike<number>, profile: KeyProfile): KeyScore[] {
  const list: KeyScore[] = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    list.push({ tonic: PITCH_CLASSES[tonic], mode: "major", score: correlate(chroma, profile.major, tonic) });
    list.push({ tonic: PITCH_CLASSES[tonic], mode: "minor", score: correlate(chroma, profile.minor, tonic) });
  }
  return list.sort((a, b) => b.score - a.score);
}
