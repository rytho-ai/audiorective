import { afterEach, expect, test, vi } from "vitest";
import { RangeLoop } from "@audiorective/clock";
import { AudioRecorder } from "../src/AudioRecorder";

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
});

const RATE = 48_000;
const TOTAL = 24_000;

/** Records a source whose sample at frame n is n + 1, so each placed sample names the frame it came from. */
async function recordOver(options: { loopFrames: number; loopStartFrame: number; latencyFrames: number; stopFrame: number }) {
  const { loopFrames, loopStartFrame, latencyFrames, stopFrame } = options;
  const context = new OfflineAudioContext(1, TOTAL, RATE);
  const recorder = new AudioRecorder(context, { channels: 1 });
  cleanup.push(() => recorder.dispose());
  const buffer = new AudioBuffer({ length: TOTAL, sampleRate: RATE, numberOfChannels: 1 });
  buffer.copyToChannel(
    Float32Array.from({ length: TOTAL }, (_, frame) => frame + 1),
    0,
  );
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(recorder.input);
  source.start();

  const lane = new Float32Array(loopFrames).fill(-1);
  const loop = new RangeLoop({ start: 0, end: loopFrames }, loopStartFrame + latencyFrames);
  const recording = recorder.record({
    when: 0,
    onChunk: ({ startFrame, channels: [samples] }) => {
      for (const { when, start, end } of loop.slices(startFrame, startFrame + samples.length)) {
        const offset = when - startFrame;
        lane.set(samples.subarray(offset, offset + end - start), start);
      }
    },
  });
  await vi.waitFor(() => expect(recorder.cells.startsAt.value).toBe(0));
  const stopped = recorder.stop({ result: "span", when: stopFrame / RATE });
  await context.startRendering();
  const span = await stopped;
  await recording;
  expect([span.startFrame, span.endFrame]).toEqual([0, stopFrame]);
  return lane;
}

/** The newest recorded frame that falls on each loop position, or -1 where no pass has reached. */
function expected(options: { loopFrames: number; loopStartFrame: number; latencyFrames: number; stopFrame: number }) {
  const lane = new Float32Array(options.loopFrames).fill(-1);
  const first = options.loopStartFrame + options.latencyFrames;
  for (let frame = first; frame < options.stopFrame; frame++) lane[(frame - first) % options.loopFrames] = frame + 1;
  return lane;
}

test.each([
  ["replaces only what the last pass reached", { loopFrames: 7_001, loopStartFrame: 5_003, latencyFrames: 0, stopFrame: 20_011 }],
  ["moves the audio and the split earlier by the latency", { loopFrames: 7_001, loopStartFrame: 5_003, latencyFrames: 611, stopFrame: 20_011 }],
  ["wraps a chunk longer than the loop", { loopFrames: 1_009, loopStartFrame: 300, latencyFrames: 0, stopFrame: 10_007 }],
  ["keeps the earlier audio where the first pass has not arrived", { loopFrames: 9_000, loopStartFrame: 5_003, latencyFrames: 0, stopFrame: 9_999 }],
])("a live take in a loop %s", async (_name, options) => {
  expect(await recordOver(options)).toEqual(expected(options));
});
