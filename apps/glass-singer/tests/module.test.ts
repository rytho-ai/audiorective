import { describe, expect, it, vi } from "vitest";
import { kernel } from "../src/voice/module";
import { Singer, unpackPlan } from "../src/voice/singer.js";

const RATE = 48000;

/** Runs the kernel as the worklet does, on a gate and a pitch in semitones, and counts what it tells the singer. */
function sing(seconds: number, signal: (t: number) => readonly [gate: number, midi: number]) {
  Object.assign(globalThis, { Singer, unpackPlan, sampleRate: RATE });
  const state = kernel.state!();
  const on = vi.spyOn(state.singer, "noteOn");
  const off = vi.spyOn(state.singer, "noteOff");
  const plan = { length: 1, at: () => 0, read: () => 0 };
  const io = {
    state,
    outputs: {},
    params: { body: 0, vowel: 0, vibrato: 0, level: 1 },
    tables: { plan },
    connected: {},
    voice: 0,
    sampleRate: RATE,
    report() {},
  };
  for (let i = 0; i < seconds * RATE; i++) {
    const [gate, midi] = signal(i / RATE);
    kernel.sample({ ...io, inputs: { gate, pitch: (midi - 60) / 12, velocity: 0.8 } });
  }
  return { on: on.mock.calls.length, off: off.mock.calls.length };
}

describe("the module", () => {
  it("goes on singing over the 4 ms in which MidiToCv drops the gate for a new note", () => {
    expect(sing(0.4, (t) => [t < 0.35 && !(t >= 0.2 && t < 0.204) ? 1 : 0, t < 0.204 ? 48 : 52])).toEqual({ on: 2, off: 1 });
  });
  it("ends a note that is let go", () => {
    expect(sing(0.4, (t) => [t < 0.1 || (t >= 0.2 && t < 0.3) ? 1 : 0, 48])).toEqual({ on: 2, off: 2 });
  });
});
