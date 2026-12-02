import { expect, test } from "vitest";
import { resamplePCM } from "@audiorective/core";
import { logMelFrames, logMelSpectrogram, melFrameCount, MEL_BANDS } from "../src/beat-this/mel";
import reference from "./fixtures/beat-this-reference.json";

/** The deterministic test signal of `make_fixture.py` (see scripts/convert-beat-this.md). */
function signal(rate: number): Float32Array {
  const n = Math.floor(rate * 1.5);
  const out = new Float32Array(n);
  let state = 12345;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const noise = state / 4294967296 - 0.5;
    out[i] =
      0.3 * Math.sin(2 * Math.PI * 220 * t) +
      0.2 * Math.sin(2 * Math.PI * 3150 * t + 0.5) +
      0.5 * Math.exp(-60 * (t % 0.5)) * Math.sin(2 * Math.PI * 1800 * t) +
      0.1 * noise;
  }
  return out;
}

const decode = (b64: string): Float32Array => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new Float32Array(bytes.buffer);
};

function compare(mel: Float32Array, expected: Float32Array, bands = MEL_BANDS) {
  let max = 0;
  let sum = 0;
  reference.frameIndices.forEach((frame, row) => {
    for (let m = 0; m < bands; m++) {
      const d = Math.abs(mel[frame * MEL_BANDS + m] - expected[row * MEL_BANDS + m]);
      max = Math.max(max, d);
      sum += d;
    }
  });
  return { max, mean: sum / (reference.frameIndices.length * bands) };
}

test("the frame count is 1 + floor(samples / 441), as torch.stft with center padding", () => {
  expect(melFrameCount(0)).toBe(0);
  expect(melFrameCount(33075)).toBe(reference.frames);
  expect(logMelSpectrogram(signal(22050)).length).toBe(reference.frames * MEL_BANDS);
});

test("parity: the log-mel of a 22.05 kHz signal matches torchaudio within 1e-3", () => {
  const mel = logMelSpectrogram(signal(22050));
  const { max, mean } = compare(mel, decode(reference.melAt22050));
  console.info(`front end vs torchaudio at 22.05 kHz: max |diff| ${max.toExponential(2)}, mean ${mean.toExponential(2)}`);
  expect(max).toBeLessThan(1e-3);
  // the per-frame means of every frame, not only the stored rows, catch an error anywhere in the signal
  const means = reference.frameMeans22050;
  for (let f = 0; f < reference.frames; f++) {
    let sum = 0;
    for (let m = 0; m < MEL_BANDS; m++) sum += mel[f * MEL_BANDS + m];
    expect(Math.abs(sum / MEL_BANDS - means[f])).toBeLessThan(1e-3);
  }
});

test("parity: a 44.1 kHz signal through core's resamplePCM matches the soxr path in all but the top bands", () => {
  const resampled = resamplePCM({ channels: [signal(44100)], sampleRate: 44100 }, 22050).channels[0];
  expect(resampled.length).toBe(33075);
  const mel = logMelSpectrogram(resampled);
  const expected = decode(reference.melAt44100);
  // Bands 0-123 (up to about 10.4 kHz) agree to 0.01. The last four sit in the resampler's roll-off just below the 11.025 kHz Nyquist
  // frequency, where resamplePCM attenuates more than soxr; the band at 11 kHz is off by up to 1.5 on this white-noise signal.
  const body = compare(mel, expected, 124);
  const all = compare(mel, expected);
  console.info(
    `resample + front end vs soxr + torchaudio: bands 0-123 max |diff| ${body.max.toExponential(2)}, all bands max ${all.max.toFixed(2)}, mean ${all.mean.toExponential(2)}`,
  );
  expect(body.max).toBeLessThan(0.01);
  expect(all.max).toBeLessThan(2);
  expect(all.mean).toBeLessThan(0.02);
});

test("a range of frames equals the same rows of the whole spectrogram", () => {
  const x = signal(22050);
  const whole = logMelSpectrogram(x);
  const part = logMelFrames(x, 10, 20);
  expect(Array.from(part)).toEqual(Array.from(whole.subarray(10 * MEL_BANDS, 20 * MEL_BANDS)));
});

test("a signal shorter than the window still gives finite frames (reflection wraps)", () => {
  const mel = logMelSpectrogram(Float32Array.from({ length: 100 }, (_, i) => Math.sin(i)));
  expect(mel.length).toBe(1 * MEL_BANDS);
  expect(Array.from(mel).every(Number.isFinite)).toBe(true);
  expect(logMelSpectrogram(new Float32Array(0)).length).toBe(0);
});
