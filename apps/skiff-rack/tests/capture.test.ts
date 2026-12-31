import { beforeEach, expect, it, vi } from "vitest";
import { WavRecording } from "../src/engine/capture";
import { OutModule } from "../src/engine/modules";
import type { RackEngine } from "../src/engine/rack-engine";

const RATE = 100;
let chunk: (frames: number) => void;

vi.mock("../src/engine/modules", () => ({
  OutModule: class {
    connect() {}
    disconnect() {}
  },
}));
vi.mock("@audiorective/recorder", () => ({
  AudioRecorder: class {
    cells = { state: { value: "recording" } };
    record({ onChunk }: { onChunk(chunk: { channels: Float32Array[] }): void }) {
      chunk = (frames) => onChunk({ channels: [new Float32Array(frames), new Float32Array(frames)] });
      return new Promise(() => {});
    }
    async stop() {
      return { startFrame: 0, endFrame: 0 };
    }
    dispose() {}
  },
}));

let recording: WavRecording;
beforeEach(async () => {
  const out = new (OutModule as unknown as new () => OutModule)();
  const engine = { ctx: { sampleRate: RATE }, modules: new Map([["out", out]]), resume: async () => {} };
  recording = new WavRecording(engine as unknown as RackEngine, 1000);
  await recording.start();
});

it("asks once to be stopped, a second before the file is full", () => {
  const full = vi.fn();
  recording.onFull = full;
  chunk(899);
  expect(full).not.toHaveBeenCalled();
  chunk(1);
  chunk(50);
  expect(full).toHaveBeenCalledTimes(1);
});

it("keeps a valid file when frames arrive past the limit", async () => {
  chunk(990);
  chunk(50);
  chunk(50);
  const { blob, frames, seconds } = await recording.stop();
  const view = new DataView(await blob.arrayBuffer());
  expect({ frames, seconds }).toEqual({ frames: 1000, seconds: 10 });
  expect(blob.size).toBe(44 + 1000 * 6);
  expect(view.getUint32(40, true)).toBe(1000 * 6);
});
