import { expect, test } from "vitest";
import { demo } from "../src/demo";

// Only the Web Audio buffer allocation is mocked. Exercise the real render.
const audio = {
  createBuffer(channels: number, length: number, sampleRate: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, sampleRate, getChannelData: (c: number) => data[c] };
  },
} as BaseAudioContext;

test.each([50, 88, 190])("the demo is four bars at %i BPM and the wrap carries the tail", (bpm) => {
  const mix = demo(audio, bpm, 0);
  expect(mix.length).toBe(Math.round(((16 * 60) / bpm) * mix.sampleRate));
  for (const c of [0, 1]) {
    const data = mix.getChannelData(c);
    expect(data.every((x) => Math.abs(x) < 1)).toBe(true);
    expect(Math.abs(data[0] - data.at(-1)!)).toBeLessThan(0.02);
  }
});

test("the three solo sources add back to the same beat", () => {
  const parts = [0, 1, 2, 3].map((part) => demo(audio, 88, part));
  for (const c of [0, 1]) {
    const [mix, keys, drums, bass] = parts.map((b) => b.getChannelData(c));
    for (const solo of [keys, drums, bass]) expect(solo.some((x) => Math.abs(x) > 0.05)).toBe(true);
    let error = 0;
    for (let i = 0; i < mix.length; i++) error = Math.max(error, Math.abs(mix[i] - keys[i] - drums[i] - bass[i]));
    expect(error).toBeLessThan(1e-6);
  }
});
