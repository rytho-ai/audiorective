import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { fft, measureSpectrogram, SpectrumArgumentError, windowFunction } from "../src/index";
import { hzToMel, melToHz } from "../src/spectral";

const sine = (seconds: number, rate: number, frequency: number, amplitude: number): PCMData => ({
  sampleRate: rate,
  channels: [Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / rate))],
});
const argmax = (values: ArrayLike<number>, from = 0, to = values.length) => {
  let best = from;
  for (let i = from; i < to; i++) if (values[i] > values[best]) best = i;
  return best;
};

describe("fft", () => {
  test("a sine centred on bin 64 of 1024 lands there with magnitude A * size / 2", () => {
    const frame = Float32Array.from({ length: 1024 }, (_, n) => 0.5 * Math.sin((2 * Math.PI * 64 * n) / 1024));
    const { magnitude, real, imag } = fft(frame);
    expect(magnitude.length).toBe(513);
    expect(argmax(magnitude)).toBe(64);
    expect(magnitude[64]).toBeCloseTo(256, 3);
    // sin gives a purely imaginary bin (-i A N / 2), and every other bin is empty
    expect(real[64]).toBeCloseTo(0, 3);
    expect(imag[64]).toBeCloseTo(-256, 3);
    for (let k = 0; k < 513; k++) if (k !== 64) expect(magnitude[k]).toBeLessThan(1e-3);
  });

  test("a 1 kHz sine at 48 kHz lands in the nearest bin of 2048", () => {
    const frame = Float32Array.from({ length: 2048 }, (_, n) => Math.sin((2 * Math.PI * 1000 * n) / 48000));
    const bin = argmax(fft(frame).magnitude);
    expect(bin).toBe(Math.round((1000 * 2048) / 48000)); // 43, at 1008.8 Hz
  });

  test("Parseval: the energy of the frame equals the energy of the one-sided spectrum", () => {
    let state = 7;
    const frame = Float32Array.from({ length: 512 }, () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 4294967296 - 0.5;
    });
    const { magnitude } = fft(frame);
    const time = frame.reduce((sum, x) => sum + x * x, 0);
    let spectrum = magnitude[0] ** 2 + magnitude[256] ** 2;
    for (let k = 1; k < 256; k++) spectrum += 2 * magnitude[k] ** 2;
    expect(spectrum / 512 / time).toBeCloseTo(1, 5);
  });

  test("a delta transforms to a flat spectrum, and DC to bin 0", () => {
    const delta = new Float32Array(64);
    delta[0] = 1;
    expect(Array.from(fft(delta).magnitude).every((m) => Math.abs(m - 1) < 1e-6)).toBe(true);
    expect(fft(new Float32Array(64).fill(0.25)).magnitude[0]).toBeCloseTo(16, 5);
  });

  test("a length that is not a power of two throws SpectrumArgumentError", () => {
    expect(() => fft(new Float32Array(1000))).toThrow(SpectrumArgumentError);
    expect(() => fft(new Float32Array(1000))).toThrow("frame.length must be a power of two from 2 to 65536, got 1000.");
  });
});

describe("windowFunction", () => {
  test("periodic Hann is 0.5 - 0.5 cos(2 pi i / N) and sums to N / 2; the symmetric form ends in zero", () => {
    const hann = windowFunction("hann", 8);
    expect(hann[0]).toBe(0);
    expect(hann[4]).toBeCloseTo(1, 12);
    expect(hann.reduce((a, b) => a + b, 0)).toBeCloseTo(4, 12);
    expect(windowFunction("hann", 8, false)[7]).toBeCloseTo(0, 12);
    expect(windowFunction("rectangular", 4)).toEqual(new Float64Array([1, 1, 1, 1]));
    expect(windowFunction("hamming", 8)[0]).toBeCloseTo(0.08, 12);
    expect(windowFunction("blackman", 8)[0]).toBeCloseTo(0, 12);
  });
});

describe("measureSpectrogram", () => {
  test("a 1500 Hz sine at 48 kHz peaks in the bin of 1500 Hz in every frame, at its amplitude", () => {
    const s = measureSpectrogram(sine(1, 48000, 1500, 0.5));
    expect(s.bins).toBe(1025);
    expect(s.frames).toBe(1 + Math.floor(48000 / 512));
    expect(s.data.length).toBe(s.frames * s.bins);
    const column = 64; // 1500 Hz * 2048 / 48000
    // Frame 0 is centred on the first sample, where the reflected half of the window is the sine turned upside down, so its peak cancels: start at frame 1.
    for (let t = 1; t < s.frames; t++) {
      const row = s.data.subarray(t * s.bins, (t + 1) * s.bins);
      expect(argmax(row)).toBe(column);
      if (t >= 2 && t <= s.frames - 3) expect(row[column]).toBeCloseTo(0.5, 2); // frames whose window lies inside the audio
    }
    expect(s.frequencies[column]).toBeCloseTo(1500, 6);
    expect(s.frequencies[1024]).toBe(24000);
  });

  test("the time axis is the centre of each frame: t * hop / sampleRate", () => {
    const s = measureSpectrogram(sine(1, 44100, 440, 0.5), { fftSize: 1024, hop: 441 });
    expect(s.frames).toBe(101);
    expect(s.times[0]).toBe(0);
    expect(s.times[1]).toBeCloseTo(0.01, 7);
    expect(s.times[100]).toBeCloseTo(1, 6);
  });

  test("a tone that starts at 0.5 s shows up in the frames at and after 0.5 s only", () => {
    const rate = 16000;
    const tone = sine(1, rate, 2000, 0.5);
    tone.channels[0].fill(0, 0, rate / 2);
    const s = measureSpectrogram(tone, { fftSize: 512, hop: 256 });
    const column = Math.round((2000 * 512) / rate);
    const early = s.times.findIndex((t) => t >= 0.4); // window reaches 0.4 + 0.016 s: still silent
    const late = s.times.findIndex((t) => t >= 0.6);
    expect(s.data[early * s.bins + column]).toBeLessThan(1e-6);
    expect(s.data[late * s.bins + column]).toBeGreaterThan(0.4);
  });

  test("log scale is decibels of the amplitude: a 0.5 sine reads -6.02 dB, silence the -120 dB floor", () => {
    const s = measureSpectrogram(sine(0.5, 48000, 1500, 0.5), { scale: "log" });
    expect(s.data[5 * s.bins + 64]).toBeCloseTo(-6.02, 1);
    const silent = measureSpectrogram({ sampleRate: 48000, channels: [new Float32Array(4800)] }, { scale: "log" });
    expect(Math.max(...silent.data)).toBe(-120);
  });

  test("mel scale: edges are evenly spaced on the Slaney scale, and a sine peaks in the band nearest its frequency", () => {
    const s = measureSpectrogram(sine(1, 22050, 1000, 0.5), { fftSize: 2048, scale: "mel", melBands: 40, minHz: 50, maxHz: 10000 });
    expect(s.bins).toBe(40);
    expect(s.frequencies.length).toBe(40);
    const mels = Array.from(s.frequencies, hzToMel);
    const step = mels[1] - mels[0];
    expect(step).toBeGreaterThan(0);
    mels.forEach((m, i) => expect(m - mels[i - 1] || step).toBeCloseTo(step, 3));
    // the corner just below the first centre is minHz, and just above the last centre is maxHz
    expect(melToHz(mels[0] - step)).toBeCloseTo(50, 3);
    expect(melToHz(mels[39] + step)).toBeCloseTo(10000, 2);
    const row = s.data.subarray(10 * s.bins, 11 * s.bins);
    const band = argmax(row);
    expect(Math.abs(s.frequencies[band] - 1000)).toBeLessThan(((melToHz(mels[band] + step) - melToHz(mels[band] - step)) / 2) * 1.01);
    expect(row[band]).toBeGreaterThan(-8);
  });

  test("stereo is averaged: a sine on one channel reads half its amplitude", () => {
    const one = sine(0.5, 48000, 1500, 0.5).channels[0];
    const s = measureSpectrogram({ sampleRate: 48000, channels: [one, new Float32Array(one.length)] });
    expect(s.data[3 * s.bins + 64]).toBeCloseTo(0.25, 2);
  });

  test("empty audio has no frames; bad options throw SpectrumArgumentError", () => {
    const s = measureSpectrogram({ sampleRate: 48000, channels: [new Float32Array(0)] });
    expect(s.frames).toBe(0);
    expect(s.data.length).toBe(0);
    const audio = sine(0.1, 48000, 440, 0.5);
    expect(() => measureSpectrogram(audio, { fftSize: 1000 })).toThrow("fftSize must be a power of two from 2 to 65536, got 1000.");
    expect(() => measureSpectrogram(audio, { hop: 0 })).toThrow("hop must be a whole number of samples of at least 1, got 0.");
    expect(() => measureSpectrogram(audio, { scale: "mel", melBands: 0 })).toThrow("melBands must be a whole number of at least 1, got 0.");
    expect(() => measureSpectrogram(audio, { scale: "mel", maxHz: 30000 })).toThrow(SpectrumArgumentError);
  });
});
