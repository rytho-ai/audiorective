import { describe, expect, test } from "vitest";
import { varispeedAudio } from "../src/varispeed";

const RATE = 48000;
const sine = (hz: number, frames: number) => Float32Array.from({ length: frames }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE));

describe("varispeedAudio, fast", () => {
  test.each([2, 1.2, 0.8, 0.5])("at ratio %s it is the source at the new speed, close to the filtered version", (ratio) => {
    const frames = RATE;
    const output = Math.round(frames * ratio);
    const knots = [
      { sourceFrame: 0, outputFrame: 0 },
      { sourceFrame: frames, outputFrame: output },
    ];
    const source = { sampleRate: RATE, channels: [sine(440, frames), sine(1000, frames)] };
    const fast = varispeedAudio(source, knots, "fast");
    const clean = varispeedAudio(source, knots);
    fast.channels.forEach((channel, c) => {
      expect(channel).toHaveLength(output);
      let worst = 0;
      for (let i = 200; i < output - 200; i++) worst = Math.max(worst, Math.abs(channel[i] - clean.channels[c][i]));
      expect(worst).toBeLessThan(0.001);
    });
  });

  test("every knot lands on its frame, and a segment at the recording's own speed is copied exactly", () => {
    const source = sine(300, 3000);
    const { channels } = varispeedAudio(
      { sampleRate: RATE, channels: [source] },
      [
        { sourceFrame: 0, outputFrame: 0 },
        { sourceFrame: 1000, outputFrame: 1000 },
        { sourceFrame: 3000, outputFrame: 5000 },
      ],
      "fast",
    );
    expect(channels[0]).toHaveLength(5000);
    expect(channels[0].subarray(0, 1000)).toEqual(source.subarray(0, 1000));
    expect(channels[0][1000]).toBeCloseTo(source[1000], 6);
    expect(channels[0][3000]).toBeCloseTo(source[2000], 6);
  });

  test("a one-sample segment does not read outside the source", () => {
    const { channels } = varispeedAudio(
      { sampleRate: RATE, channels: [Float32Array.of(0.25)] },
      [
        { sourceFrame: 0, outputFrame: 0 },
        { sourceFrame: 1, outputFrame: 4 },
      ],
      "fast",
    );
    expect([...channels[0]]).toEqual([0.25, 0.25, 0.25, 0.25]);
  });
});
