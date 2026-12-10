/**
 * The pitch detector and the live tracker behind `dspPitchAnalyzer` and `LivePitch`. Written from the paper: P. McLeod and G. Wyvill, "A smarter way to find
 * pitch", Proceedings of the International Computer Music Conference, 2005 (the normalised square difference function, key maxima and the peak-picking
 * constant). YIN (de Cheveigne and Kawahara, 2002) and pYIN (Mauch and Dixon, 2014) were considered and measured against, not used.
 */
import { planFor, transform } from "./spectral";

/** The 12 note names of an octave, sharps only, from C. */
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/** A frequency as the nearest note of the equal-tempered scale. */
export interface PitchNote {
  /** The nearest MIDI note number (A4 is 69, middle C is 60). */
  readonly midi: number;
  /** Its name in scientific pitch notation with a sharp spelling: `"A4"`, `"C#3"`, `"B0"` (middle C is `"C4"`). */
  readonly note: string;
  /** How far `hz` is from that note, in cents, from -50 up to 50 (100 cents are a semitone). */
  readonly cents: number;
}

/** The name of a MIDI note number in scientific pitch notation: `noteName(69)` is `"A4"`, `noteName(61)` is `"C#4"`. */
export function noteName(midi: number): string {
  const index = ((Math.round(midi) % 12) + 12) % 12;
  return `${NOTE_NAMES[index]}${Math.floor(Math.round(midi) / 12) - 1}`;
}

/** Fractional MIDI number of `hz` for a tuning where A4 is `a4` Hz. */
export const midiOfHz = (hz: number, a4: number): number => 69 + 12 * Math.log2(hz / a4);

/** The nearest note of `hz`, with its name and the offset in cents. See `noteFromHz`. */
export function nearestNote(hz: number, a4: number): PitchNote {
  const exact = midiOfHz(hz, a4);
  const midi = Math.round(exact);
  return { midi, note: noteName(midi), cents: (exact - midi) * 100 };
}

// ---------------------------------------------------------------- the detector

/** How many periods of the lowest pitch the analysis window holds. The normalised difference at the longest lag still overlaps 1.25 periods of signal. */
const WINDOW_PERIODS = 2.25;
/** McLeod's key-maximum constant: the first peak at least this fraction of the highest one is the pitch period (0.93 is what tuners use). */
const PEAK_RATIO = 0.93;

/** What one frame of audio says about its pitch. */
export interface PitchEstimate {
  /** The pitch in Hz, or 0 when the frame has no periodic peak in range. Not yet judged by clarity: compare `clarity` with your own threshold. */
  readonly hz: number;
  /** Height of the chosen peak of the normalised square difference function, 0 to 1: about 1 for a clean periodic tone, near 0 for noise. 0 when no peak was found. */
  readonly clarity: number;
  /** RMS level of the frame (after removing its mean), linear: 1 is a full-scale sine's peak amplitude, so a full-scale sine reads about 0.707. */
  readonly rms: number;
}

/** A pitch detector for one sample rate and range. Reuses its buffers: not reentrant. */
export interface PitchDetector {
  /** Samples one frame holds: `ceil(2.25 * sampleRate / minHz)`. */
  readonly frameSize: number;
  /** The estimate of the `frameSize` samples of `samples` that start at `start` (samples before 0 or past the end count as 0). */
  detect(samples: ArrayLike<number>, start: number): PitchEstimate;
}

/**
 * McLeod and Wyvill's pitch method (2005): the normalised square difference function `2 r(t) / m(t)` of one frame, computed through an FFT
 * autocorrelation, the first of its key maxima that reaches 0.93 of the highest one, refined by a parabola through the three points around it.
 * Written from the paper. A frame holds 2.25 periods of `minHz`; lags run from `sampleRate / maxHz` to `sampleRate / minHz`.
 */
export function createPitchDetector(sampleRate: number, minHz: number, maxHz: number): PitchDetector {
  const tauMax = Math.ceil(sampleRate / minHz);
  const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));
  const size = Math.ceil(WINDOW_PERIODS * tauMax);
  let fftSize = 2;
  while (fftSize < size + tauMax + 2) fftSize *= 2;
  const plan = planFor(fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const energy = new Float64Array(size + 1); // energy[k]: the sum of the first k squared samples
  const nsdf = new Float64Array(tauMax + 2);
  const last = tauMax + 1; // lags 0 ... last exist in nsdf; peaks are searched below it, so each has both neighbours

  function detect(samples: ArrayLike<number>, start: number): PitchEstimate {
    let mean = 0;
    for (let i = 0; i < size; i++) {
      const at = start + i;
      const value = at >= 0 && at < samples.length ? samples[at] : 0;
      re[i] = value;
      mean += value;
    }
    mean /= size;
    re.fill(0, size);
    im.fill(0);
    for (let i = 0; i < size; i++) {
      const value = re[i] - mean;
      re[i] = value;
      energy[i + 1] = energy[i] + value * value;
    }
    const rms = Math.sqrt(energy[size] / size);
    if (!(energy[size] > 1e-20)) return { hz: 0, clarity: 0, rms: 0 };

    transform(plan, re, im);
    for (let i = 0; i < fftSize; i++) {
      re[i] = re[i] * re[i] + im[i] * im[i];
      im[i] = 0;
    }
    transform(plan, re, im); // the power spectrum is real and even, so the forward transform is the inverse up to the scale
    for (let tau = 0; tau <= last; tau++) {
      const m = energy[size - tau] + (energy[size] - energy[tau]);
      nsdf[tau] = m > 0 ? (2 * re[tau]) / fftSize / m : 0;
    }

    // Key maxima: the highest point of each stretch where the function is above zero, after the first stretch (the one around lag 0).
    let tau = 1;
    while (tau < last && nsdf[tau] > 0) tau++;
    const peaks: number[] = [];
    let highest = -Infinity;
    while (tau < last) {
      while (tau < last && nsdf[tau] <= 0) tau++;
      if (tau >= last) break;
      let peak = tau;
      while (tau < last && nsdf[tau] > 0) {
        if (nsdf[tau] > nsdf[peak]) peak = tau;
        tau++;
      }
      if (peak >= tauMin && peak > 0) {
        peaks.push(peak);
        if (nsdf[peak] > highest) highest = nsdf[peak];
      }
    }
    if (peaks.length === 0) return { hz: 0, clarity: 0, rms };
    const wanted = PEAK_RATIO * highest;
    const lag = peaks.find((peak) => nsdf[peak] >= wanted) ?? peaks[0];

    const a = nsdf[lag - 1];
    const b = nsdf[lag];
    const c = nsdf[lag + 1];
    const curvature = a - 2 * b + c;
    let offset = 0;
    let height = b;
    if (curvature < 0) {
      offset = (0.5 * (a - c)) / curvature;
      if (offset > 1 || offset < -1) offset = 0;
      else height = b - 0.25 * (a - c) * offset;
    }
    return { hz: sampleRate / (lag + offset), clarity: Math.min(1, Math.max(0, height)), rms };
  }

  return { frameSize: size, detect };
}

// ---------------------------------------------------------------- the live tracker

/**
 * What a tuner shows right now: a union on `voiced`, so `if (reading.voiced)` narrows `hz`, `midi`, `note` and `cents` to non-null values.
 * A reading that is not voiced has `null` in all four.
 */
export type PitchReading =
  | {
      /** A steady pitch is heard. */
      readonly voiced: true;
      /** The pitch in Hz, smoothed over a few updates. */
      readonly hz: number;
      /** The nearest MIDI note number (A4 is 69, middle C is 60). */
      readonly midi: number;
      /** The nearest note's name with a sharp spelling and its octave (`"E2"`, `"A#3"`). */
      readonly note: string;
      /** How far `hz` is from that note in cents (a hundredth of a semitone), about -50 to 50 (a held note stays at its name up to 60). */
      readonly cents: number;
      /** How periodic the latest frame was, 0 to 1 (see `PitchEstimate.clarity`). */
      readonly clarity: number;
    }
  | {
      /** No steady pitch is heard. */
      readonly voiced: false;
      readonly hz: null;
      readonly midi: null;
      readonly note: null;
      readonly cents: null;
      /** How periodic the latest frame was, 0 to 1; given also while not voiced. */
      readonly clarity: number;
    };

const SILENT: PitchReading = Object.freeze({ voiced: false, hz: null, midi: null, note: null, cents: null, clarity: 0 });

/** The reading before any audio has been heard: not voiced, clarity 0. */
export const SILENT_READING: PitchReading = SILENT;

/** Options of the live tracker. */
export interface LiveTrackerOptions {
  readonly sampleRate: number;
  readonly minHz: number;
  readonly maxHz: number;
  /** Seconds between readings. */
  readonly hop: number;
  readonly minClarity: number;
  /** Frequency of A4 in Hz. */
  readonly a4: number;
  /** Frames quieter than this RMS (linear) are not voiced. */
  readonly floor: number;
  /** Seconds the last reading is kept through frames that are not voiced. Default 0.06. */
  readonly hold?: number;
}

/** A tracker fed with consecutive audio: `push` returns one reading per hop. */
export interface LiveTracker {
  /** Samples between readings. */
  readonly hopSamples: number;
  /** Samples in the analysis window. */
  readonly frameSize: number;
  /** Feeds the next samples of the signal; returns the readings that completed, one per `hopSamples` samples (none when fewer arrived). */
  push(samples: ArrayLike<number>): PitchReading[];
  /** Forgets the audio and the held note. */
  reset(): void;
}

const MEDIAN = 5;
/** A new frame this far (in cents) from the held note is a candidate for a new note, not a correction of the old. */
const JUMP_CENTS = 80;
/** Consecutive frames that must agree on a jump before the reading follows it. */
const JUMP_FRAMES = 3;
/** Default seconds a reading is held through frames that are not voiced (a dip in the clarity of a decaying string). */
const HOLD_SECONDS = 0.06;
/** A held note keeps its name up to this far from it (cents): the tuner does not flicker between two names at the half-way point. */
const STICKY_CENTS = 60;

const centsOf = (hz: number, a4: number): number => 1200 * Math.log2(hz / a4);
const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[sorted.length >> 1];
};

/**
 * The state machine behind `LivePitch`, free of Web Audio so it can be tested and reused. It keeps the last `frameSize` samples, estimates the pitch every
 * `hop` seconds and turns the estimates into a steady reading: the median of the last 5 voiced frames (cents), a jump of 80 cents or more is followed only
 * after 3 frames agree on it (an octave error of one frame is ignored), frames that are not voiced are bridged for `hold` seconds (default 60 ms) before the reading goes silent, and
 * the note name sticks while the pitch stays within 60 cents of it.
 */
export function createLiveTracker(options: LiveTrackerOptions): LiveTracker {
  const { sampleRate, a4 } = options;
  const detector = createPitchDetector(sampleRate, options.minHz, options.maxHz);
  const frameSize = detector.frameSize;
  const hopSamples = Math.max(1, Math.round(options.hop * sampleRate));
  const holdFrames = Math.round((options.hold ?? HOLD_SECONDS) / options.hop);
  const ring = new Float64Array(frameSize);
  const frame = new Float64Array(frameSize);
  let written = 0; // the ring position of the next sample, which is also where the oldest one sits
  let sinceReading = 0;
  let recent: number[] = []; // cents of the last voiced frames
  let pending: number[] = []; // cents of consecutive frames that disagree with `recent`
  let missed = Infinity;
  let held: PitchReading = SILENT;
  let heldMidi: number | null = null;

  function analyse(): PitchReading {
    // The newest `frameSize` samples in time order.
    for (let i = 0; i < frameSize; i++) frame[i] = ring[(written + i) % frameSize];
    const estimate = detector.detect(frame, 0);
    const voiced = estimate.hz > 0 && estimate.clarity >= options.minClarity && estimate.rms >= options.floor;
    if (!voiced) {
      pending = [];
      missed++;
      if (missed <= holdFrames && held.voiced) return (held = { ...held, clarity: estimate.clarity });
      recent = [];
      heldMidi = null;
      return (held = { ...SILENT, clarity: estimate.clarity });
    }
    missed = 0;
    const cents = centsOf(estimate.hz, a4);
    if (recent.length > 0 && Math.abs(cents - median(recent)) >= JUMP_CENTS) {
      if (pending.length > 0 && Math.abs(cents - median(pending)) >= JUMP_CENTS) pending = [];
      pending.push(cents);
      if (pending.length < JUMP_FRAMES) return (held = { ...held, clarity: estimate.clarity });
      recent = pending;
      pending = [];
      heldMidi = null;
    } else {
      pending = [];
      recent.push(cents);
      if (recent.length > MEDIAN) recent.shift();
    }
    const smooth = median(recent);
    const exact = 69 + smooth / 100; // `smooth` is in cents from A4, so the fractional MIDI number is 69 + cents / 100
    let midi = Math.round(exact);
    if (heldMidi !== null && Math.abs(exact - heldMidi) * 100 < STICKY_CENTS) midi = heldMidi;
    heldMidi = midi;
    return (held = {
      voiced: true,
      hz: a4 * 2 ** (smooth / 1200),
      midi,
      note: noteName(midi),
      cents: (exact - midi) * 100,
      clarity: estimate.clarity,
    });
  }

  return {
    hopSamples,
    frameSize,
    push(samples) {
      const out: PitchReading[] = [];
      for (let i = 0; i < samples.length; i++) {
        ring[written % frameSize] = samples[i];
        written = (written + 1) % frameSize;
        if (++sinceReading === hopSamples) {
          sinceReading = 0;
          out.push(analyse());
        }
      }
      return out;
    },
    reset() {
      ring.fill(0);
      written = 0;
      sinceReading = 0;
      recent = [];
      pending = [];
      missed = Infinity;
      held = SILENT;
      heldMidi = null;
    },
  };
}
