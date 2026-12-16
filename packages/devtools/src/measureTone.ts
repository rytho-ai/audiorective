import { controls, validate, type MeasurementControls } from "./measurement";

/** Single-frequency peak level of a mono buffer. */
export interface ToneLevel {
  /** Linear peak amplitude (1 is full scale). */
  amplitude: number;
  /** Peak decibels relative to full scale, -Infinity for silence. */
  peakDbFS: number;
  /** Unit sine at the requested frequency within 0.01 dB, and silence. */
  controls: MeasurementControls;
}

/**
 * Hann-windowed projection at exactly hz, strictly between zero and half the sample rate in Hz, with window gain compensation.
 * Use a steady segment spanning several cycles and well-separated tones, because a nearby component leaks into the reading.
 * The controls measure a unit sine at the same frequency and length (within 0.01 dB) and silence.
 * For harmonics, repeat at multiples of the fundamental below half the sample rate.
 * Check `controls.passed` before trusting the reading.
 */
export function measureTone(
  samples: Float32Array,
  options: {
    /** Samples per second. */
    sampleRate: number;
    /** Frequency in Hz, strictly below Nyquist and above zero. */
    hz: number;
  },
): ToneLevel {
  const { hz, sampleRate } = options;
  validate(samples, sampleRate);
  if (!(hz > 0 && hz < sampleRate / 2)) throw new RangeError("devtools: hz must be between zero and half the sample rate (exclusive)");
  const phaseStep = 2 * Math.PI * (hz / sampleRate);
  const probe = new Float32Array(samples.length);
  const negative = amplitudeAt(probe, phaseStep) === 0;
  for (let i = 0; i < probe.length; i++) probe[i] = Math.sin(phaseStep * i);
  const positive = Math.abs(20 * Math.log10(amplitudeAt(probe, phaseStep))) <= 0.01;
  const amplitude = amplitudeAt(samples, phaseStep);
  return { amplitude, peakDbFS: 20 * Math.log10(amplitude), controls: controls(positive, negative) };
}

function amplitudeAt(y: Float32Array, phaseStep: number): number {
  let re = 0,
    im = 0,
    ws = 0;
  for (let i = 0; i < y.length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / y.length);
    const ph = phaseStep * i;
    re += w * y[i]! * Math.cos(ph);
    im += w * y[i]! * Math.sin(ph);
    ws += w;
  }
  return (2 * Math.hypot(re, im)) / ws;
}
