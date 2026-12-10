import type { PCMData } from "@audiorective/core";

/** The test notes: name and equal-tempered frequency (A4 = 440 Hz). */
export const NOTES = { B0: 30.868, E1: 41.203, E2: 82.407, A2: 110, E4: 329.628, A4: 440, C6: 1046.502 } as const;

export const pcm = (samples: Float32Array, sampleRate: number): PCMData => ({ sampleRate, channels: [samples] });

export const centsBetween = (hz: number, reference: number): number => 1200 * Math.log2(hz / reference);

export function sine(hz: number, seconds: number, rate: number, amplitude = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / rate);
  return out;
}

/** A sum of harmonics: `amplitudes[h - 1]` is the amplitude of harmonic h; normalised to a peak of 0.5. */
export function harmonics(hz: number, seconds: number, rate: number, amplitudes: readonly number[]): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate));
  amplitudes.forEach((amplitude, index) => {
    const h = index + 1;
    if (amplitude === 0 || hz * h >= rate / 2) return;
    const w = (2 * Math.PI * hz * h) / rate;
    for (let i = 0; i < out.length; i++) out[i] += amplitude * Math.sin(w * i + h);
  });
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < out.length; i++) out[i] *= 0.5 / peak;
  return out;
}

/** Phase delay in samples of the first-order allpass (a + z^-1) / (1 + a z^-1) at angular frequency w. */
function allpassDelay(a: number, w: number): number {
  const phase = Math.atan2(-Math.sin(w), a + Math.cos(w)) - Math.atan2(-a * Math.sin(w), 1 + a * Math.cos(w));
  let delay = -phase;
  while (delay < 0) delay += 2 * Math.PI;
  return delay / w;
}

/**
 * A Karplus-Strong plucked string with a harmonic-rich, decaying tone. The loop delay (a whole-sample ring, a two-point average of 0.5 samples and an allpass
 * tuned by bisection at f0) is exactly one period at `hz`, so the true fundamental is known to far better than a cent. Decays by `dbPerSecond` at f0
 * and faster above it; normalised to a peak of 0.5 at the start.
 */
export function pluck(hz: number, seconds: number, rate: number, seed = 1, dbPerSecond = -12): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate));
  const period = rate / hz;
  const length = Math.floor(period - 1);
  const want = period - 0.5 - length;
  const w0 = (2 * Math.PI) / period;
  let lo = -0.95;
  let hi = 0.95;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (allpassDelay(mid, w0) > want) lo = mid;
    else hi = mid;
  }
  const a = (lo + hi) / 2;
  const ring = new Float64Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    ring[i] = (state / 4294967296) * 2 - 1;
  }
  const decay = 10 ** ((dbPerSecond * (period / rate)) / 20);
  let index = 0;
  let x1 = 0;
  let y1 = 0;
  let previous = 0;
  for (let i = 0; i < out.length; i++) {
    const delayed = ring[index];
    const allpassed = a * delayed + x1 - a * y1;
    x1 = delayed;
    y1 = allpassed;
    const value = decay * 0.5 * (allpassed + previous);
    previous = allpassed;
    ring[index] = value;
    index = (index + 1) % length;
    out[i] = value;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < out.length; i++) out[i] *= 0.5 / peak;
  return out;
}

/** Deterministic white noise in [-amplitude, amplitude]. */
export function noise(seconds: number, rate: number, amplitude = 0.3, seed = 5): Float32Array {
  let state = seed >>> 0;
  return Float32Array.from({ length: Math.round(seconds * rate) }, () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return amplitude * ((state / 4294967296) * 2 - 1);
  });
}

/** A one-pole low-passed copy of `noise`: strongly correlated from sample to sample, the hard case for "unvoiced". */
export function colouredNoise(seconds: number, rate: number, pole: number): Float32Array {
  const white = noise(seconds, rate, 0.3, 11);
  let y = 0;
  return white.map((x) => (y = pole * y + (1 - pole) * x * 3));
}

/** Silence of `seconds`, then `tone` (so the tone starts at `seconds`). */
export function after(seconds: number, rate: number, tone: Float32Array): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate) + tone.length);
  out.set(tone, Math.round(seconds * rate));
  return out;
}

/** An exponential glide from `from` to `to` Hz over the length of the signal; returns the signal and the frequency at time t. */
export function glide(from: number, to: number, seconds: number, rate: number): { samples: Float32Array; hzAt(t: number): number } {
  const hzAt = (t: number) => from * (to / from) ** (t / seconds);
  const out = new Float32Array(Math.round(seconds * rate));
  const k = Math.log(to / from) / seconds;
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * from * (Math.exp((k * i) / rate) - 1)) / k);
  return { samples: out, hzAt };
}
