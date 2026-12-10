/**
 * `@audiorective/analysis/pitch`: the fundamental frequency (F0) of one voice or instrument over time. Results are `PitchResult`. `dspPitchAnalyzer` is the
 * built-in analyzer with no model, a `DescribedAnalyzer<"pitch", DspPitchNative>`; `noteFromHz` names a frequency as a note and the cents off it. The live
 * counterpart, a tuner reading from an `AudioNode`, is `LivePitch` in `@audiorective/analysis/live`. Pure TypeScript with no DOM dependency, so it runs in a Worker.
 */

import { defineAnalyzer, type AnalyzerInfo, type DescribedAnalyzer } from "./index";
import { BUILTIN } from "./catalog";
import { createPitchDetector, nearestNote, noteName, type PitchNote } from "./dsp-pitch";

export type { PitchNote } from "./dsp-pitch";

/** The built-in pitch analyzers (the same list as `catalog("pitch")` without your own). */
export const pitchCatalog: readonly AnalyzerInfo[] = BUILTIN.pitch;

/**
 * The nearest note of a frequency in the equal-tempered scale, and how far off it is. `noteFromHz(82.41)` is `{ midi: 40, note: "E2", cents: 0.01 }`; `a4` is
 * the tuning (default 440 Hz). Sharps only (`"A#3"`, never `"Bb3"`); the octave follows scientific pitch notation (middle C is `"C4"`, MIDI 60). Throws
 * `RangeError` for a frequency that is not a positive finite number.
 */
export function noteFromHz(hz: number, a4 = 440): PitchNote {
  if (!(Number.isFinite(hz) && hz > 0)) throw new RangeError(`noteFromHz needs a positive frequency in Hz, got ${hz}.`);
  if (!(Number.isFinite(a4) && a4 > 0)) throw new RangeError(`noteFromHz needs a positive a4 in Hz, got ${a4}.`);
  return nearestNote(hz, a4);
}

/** The frequency in Hz of a MIDI note number for a tuning where A4 is `a4` Hz: `hzFromMidi(69)` is 440. */
export function hzFromMidi(midi: number, a4 = 440): number {
  return a4 * 2 ** ((midi - 69) / 12);
}

/** The name of a MIDI note number: `noteName(40)` is `"E2"`. */
export { noteName };

/** Options of `dspPitchAnalyzer`; every field is optional. */
export interface DspPitchOptions {
  /**
   * Lowest pitch to look for, in Hz. Default 30 (the low B of a 5-string bass is 30.9 Hz). It sets the analysis window, 2.25 periods of it: 75 ms at 30 Hz,
   * 32 ms at 70 Hz. A higher value means a shorter window, so quicker changes are resolved. A pitch below it reads as a harmonic, an octave or more too high.
   */
  minHz?: number;
  /** Highest pitch to look for, in Hz. Default 2000. At most a quarter of the sample rate. */
  maxHz?: number;
  /** Seconds between frames. Default 0.01. */
  hop?: number;
  /** A frame is voiced (its `hz` is set) only when its clarity is at least this, 0 to 1. Default 0.8. Frames below it keep their `clarity` for your own threshold. */
  minClarity?: number;
  /** A frame quieter than this RMS level in dBFS is unvoiced. Default -60. */
  minLevelDb?: number;
  /** Odd number of frames of the median filter that removes isolated octave jumps from the curve; 1 turns it off. Default 5. */
  smoothing?: number;
}

/** What the DSP pitch tracker produced, untouched (`native()`): the per-frame detection before the voicing threshold and the smoothing. */
export interface DspPitchNative {
  /** Seconds between frames. */
  readonly hop: number;
  /** Seconds of audio each frame analyses (centred on its time). */
  readonly window: number;
  /** Frame times in seconds. */
  readonly times: Float64Array;
  /** The detected pitch of each frame in Hz, 0 where no periodic peak was found. Not judged by clarity or level. */
  readonly hz: Float64Array;
  /** Clarity of each frame, 0 to 1. */
  readonly clarity: Float64Array;
  /** RMS level of each frame, linear. */
  readonly rms: Float64Array;
}

/**
 * The built-in pitch analyzer with no model, no download and no dependency (so it runs in a Worker): the McLeod pitch method (McLeod and Wyvill, 2005; written
 * from the paper) on frames every `hop` seconds. Each frame is `2.25 / minHz` seconds long and centred on its time (a frame near either end of the audio is
 * moved inside it); its normalised square difference function is computed through an FFT, the first peak within 7 % of the highest is the period, and a parabola
 * through the three points around it gives the fractional lag. `clarity` is the height of that peak. A frame is voiced when its clarity is at least `minClarity`
 * and its level at least `minLevelDb`; a median filter over `smoothing` frames then removes isolated octave jumps. Id `"pitch/dsp"`, works at the audio's own rate.
 *
 * Monophonic only: a chord or a mix has no single pitch, and the result is then whichever period dominates. A fundamental that is weak or missing reads as
 * its audible pitch (the period of the harmonics), and a louder layer an octave below wins. Calls yield to the event loop about every 25 ms, so `options.signal`
 * takes effect while it runs and rejects with the signal's reason; `options.onProgress(fraction)` reports 0 to 1 with no stage. Takes no model and holds nothing: `dispose()`
 * resolves at once. Throws `RangeError` when an option is out of range.
 */
export function dspPitchAnalyzer(options: DspPitchOptions = {}): DescribedAnalyzer<"pitch", DspPitchNative> {
  const { minHz = 30, maxHz = 2000, hop = 0.01, minClarity = 0.8, minLevelDb = -60, smoothing = 5 } = options;
  if (!(Number.isFinite(minHz) && minHz > 0)) throw new RangeError(`minHz must be a positive number, got ${minHz}.`);
  if (!(Number.isFinite(maxHz) && maxHz > minHz)) throw new RangeError(`maxHz must be a number above minHz, got ${maxHz}.`);
  if (!(Number.isFinite(hop) && hop > 0)) throw new RangeError(`hop must be a positive number of seconds, got ${hop}.`);
  if (!(minClarity >= 0 && minClarity <= 1)) throw new RangeError(`minClarity must be from 0 to 1, got ${minClarity}.`);
  if (!Number.isFinite(minLevelDb)) throw new RangeError(`minLevelDb must be a number in dBFS, got ${minLevelDb}.`);
  if (!(Number.isInteger(smoothing) && smoothing >= 1 && smoothing % 2 === 1))
    throw new RangeError(`smoothing must be an odd whole number of frames, got ${smoothing}.`);
  const floor = 10 ** (minLevelDb / 20);

  return defineAnalyzer<"pitch", DspPitchNative>("pitch", BUILTIN.pitch.find((entry) => entry.id === "pitch/dsp")!, {
    async run({ mono, sampleRate }, { signal, onProgress }) {
      if (maxHz > sampleRate / 4) throw new RangeError(`maxHz (${maxHz}) must be at most a quarter of the sample rate (${sampleRate / 4}).`);
      const detector = createPitchDetector(sampleRate, minHz, maxHz);
      const size = detector.frameSize;
      const duration = mono.length / sampleRate;
      const count = mono.length === 0 ? 0 : Math.floor(duration / hop + 1e-9) + 1;
      const times = new Float64Array(count);
      const hz = new Float64Array(count);
      const clarity = new Float64Array(count);
      const rms = new Float64Array(count);
      let lastYield = performance.now();
      signal?.throwIfAborted();
      for (let i = 0; i < count; i++) {
        if (performance.now() - lastYield > 25) {
          onProgress(i / count);
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          signal?.throwIfAborted();
          lastYield = performance.now();
        }
        const time = Math.min(i * hop, duration); // the last frame can land a rounding error past the end
        // Centred on `time`, moved inside the audio at the ends (and a clip shorter than a frame is padded with silence).
        const start = Math.max(0, Math.min(Math.round(time * sampleRate) - (size >> 1), mono.length - size));
        const estimate = detector.detect(mono, start);
        times[i] = time;
        hz[i] = estimate.hz;
        clarity[i] = estimate.clarity;
        rms[i] = estimate.rms;
      }
      onProgress(1);
      return { hop, window: size / sampleRate, times, hz, clarity, rms };
    },
    toResult({ hop: step, times, hz, clarity, rms }) {
      const voiced = (i: number): boolean => hz[i] > 0 && clarity[i] >= minClarity && rms[i] >= floor;
      const cents = Float64Array.from(hz, (value) => (value > 0 ? 1200 * Math.log2(value) : 0));
      const half = smoothing >> 1;
      const frames = Array.from(times, (time, i) => {
        if (!voiced(i)) return { time, hz: null, clarity: clarity[i] };
        const near: number[] = [];
        for (let j = Math.max(0, i - half); j <= Math.min(times.length - 1, i + half); j++) if (voiced(j)) near.push(cents[j]);
        if (near.length < 3 || smoothing === 1) return { time, hz: hz[i], clarity: clarity[i] };
        near.sort((a, b) => a - b);
        return { time, hz: 2 ** (near[near.length >> 1] / 1200), clarity: clarity[i] };
      });
      const heard = frames.flatMap((frame) => (frame.hz === null ? [] : [frame.hz])).sort((a, b) => a - b);
      return {
        hop: step,
        frames,
        medianHz: heard.length === 0 ? null : heard[heard.length >> 1],
        voicedRatio: frames.length === 0 ? 0 : heard.length / frames.length,
      };
    },
  });
}
