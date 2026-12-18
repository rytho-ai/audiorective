import { expect, test } from "vitest";
import { RollingAudioBuffer } from "../src/AudioRecorder";

test("absolute writes own their samples, silence holes and expire old ranges", () => {
  const ring = new RollingAudioBuffer({ channels: 2, capacityFrames: 5 });
  const left = Float32Array.of(1, 2);
  ring.write({ startFrame: 9, channels: [left, Float32Array.of(-1, -2)] });
  left.fill(0);
  const saved = ring.read(9, 11)!;
  ring.write({ startFrame: 13, channels: [Float32Array.of(5, 6), Float32Array.of(-5, -6)] });
  expect([ring.startFrame, ring.endFrame]).toEqual([10, 15]);
  expect(ring.read(9, 11)).toBeNull();
  expect(ring.read(14, 16)).toBeNull();
  expect(ring.sampleAt(0, 9)).toBeUndefined();
  expect(ring.sampleAt(1, 14)).toBe(-6);
  expect(ring.read(10, 15)).toEqual([Float32Array.of(2, 0, 0, 5, 6), Float32Array.of(-2, 0, 0, -5, -6)]);
  expect(saved[0]).toEqual(Float32Array.of(1, 2));
  ring.write({ startFrame: 100, channels: [Float32Array.of(9), Float32Array.of(7)] });
  expect(ring.latest(10)[0]).toEqual(Float32Array.of(0, 0, 0, 0, 9));
});

test("mono render blocks support partial, oversized and wrapped reads and reset", () => {
  const ring = new RollingAudioBuffer({ channels: 1, capacityFrames: 4 });
  expect(ring.latest(5)[0]).toHaveLength(0);
  ring.write(Float32Array.of(1, 2));
  expect(ring.latest(4)[0]).toEqual(Float32Array.of(1, 2));
  ring.write(Float32Array.of(3, 4, 5, 6, 7, 8));
  const take = ring.latest(3);
  expect(take[0]).toEqual(Float32Array.of(6, 7, 8));
  take[0]!.fill(0);
  expect(ring.latest(4)[0]).toEqual(Float32Array.of(5, 6, 7, 8));
  ring.clear();
  expect(ring.read(4, 8)).toBeNull();
  expect(ring.endFrame).toBe(0);
  ring.write(Float32Array.of(9));
  expect(ring.latest(4)[0]).toEqual(Float32Array.of(9));
});

test("invalid blocks cannot corrupt history", () => {
  expect(() => new RollingAudioBuffer({ channels: 1, capacityFrames: 0 })).toThrow(RangeError);
  const ring = new RollingAudioBuffer({ channels: 2, capacityFrames: 4 });
  const one = Float32Array.of(1);
  ring.write({ startFrame: 2, channels: [one, one] });
  expect(() => ring.write({ startFrame: 2, channels: [one, one] })).toThrow(RangeError);
  expect(() => ring.write({ startFrame: 4, channels: [one, new Float32Array(0)] })).toThrow(RangeError);
  expect(() => ring.write(one)).toThrow(RangeError);
  expect(ring.latest(5)).toEqual([one, one]);
});
