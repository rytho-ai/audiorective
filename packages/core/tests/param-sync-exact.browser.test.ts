import { describe, expect, it } from "vitest";
import { SchedulableParam } from "../src";

// An AudioParam holds 32 bits. The read-back that follows the audio thread must not swap the number a caller wrote for its float32 neighbour.
describe("SchedulableParam read-back", () => {
  const make = (value: number) => {
    const ctx = new AudioContext();
    const gain = new GainNode(ctx);
    const p = new SchedulableParam({ default: value, audioContext: ctx, audioParam: gain.gain });
    return { ctx, gain, p };
  };

  it("keeps the number that was written and does not tell subscribers it moved", async () => {
    const { ctx, p } = make(1);
    p.value = 1234.5678;
    let calls = 0;
    p.subscribe(() => calls++);
    expect(p.read()).toBe(Math.fround(1234.5678));
    p.syncFromAudio();
    p.syncFromAudio();
    expect(p.value).toBe(1234.5678);
    expect(calls).toBe(0);
    await ctx.close();
  });

  it("keeps a default that 32 bits cannot hold", async () => {
    const { ctx, p } = make(3.73);
    p.syncFromAudio();
    expect(p.value).toBe(3.73);
    await ctx.close();
  });

  it("still follows the audio thread when the AudioParam moved on its own", async () => {
    const { ctx, gain, p } = make(1);
    gain.gain.value = 0.25;
    p.syncFromAudio();
    expect(p.value).toBe(0.25);
    gain.gain.value = 0.3;
    p.syncFromAudio();
    expect(p.value).toBe(Math.fround(0.3));
    await ctx.close();
  });
});
