import { describe, expect, test } from "vitest";
import { pcmFromAudioBuffer } from "../src";

/** A structural stand-in for an AudioBuffer, so the test runs in plain Node. */
function fakeBuffer(channels: Float32Array[], sampleRate = 48000) {
  return { sampleRate, numberOfChannels: channels.length, getChannelData: (index: number) => channels[index]! };
}

describe("pcmFromAudioBuffer", () => {
  test("returns planar PCM with the buffer's sample rate and every channel", () => {
    const left = Float32Array.of(0.1, 0.2, 0.3);
    const right = Float32Array.of(-0.1, -0.2, -0.3);
    const pcm = pcmFromAudioBuffer(fakeBuffer([left, right], 44100));
    expect(pcm.sampleRate).toBe(44100);
    expect(pcm.channels).toHaveLength(2);
    expect(Array.from(pcm.channels[1]!)).toEqual(Array.from(right));
  });

  test("shares the buffer's memory by default", () => {
    const left = Float32Array.of(0, 0);
    const pcm = pcmFromAudioBuffer(fakeBuffer([left]));
    expect(pcm.channels[0]).toBe(left);
  });

  test("copy: true returns independent arrays", () => {
    const left = Float32Array.of(0.5, 0.5);
    const pcm = pcmFromAudioBuffer(fakeBuffer([left]), { copy: true });
    expect(pcm.channels[0]).not.toBe(left);
    left[0] = 1;
    expect(pcm.channels[0]![0]).toBe(0.5);
  });

  test("works on a real AudioBuffer shape when one exists", () => {
    if (typeof AudioBuffer === "undefined") return;
    const buffer = new AudioBuffer({ length: 4, numberOfChannels: 1, sampleRate: 8000 });
    expect(pcmFromAudioBuffer(buffer).channels[0]).toHaveLength(4);
  });
});
