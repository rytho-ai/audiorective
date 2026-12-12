import { describe, expect, it } from "vitest";
import { Distortion } from "../src";

// The default curve is defined on -1..1: a sample beyond that is clamped, also at distortion 0 ("unity within +-1").
// Measured (offline, 48 kHz, constant input, distortion 0): 0.5, 1, 1.5, -1.5, 3 -> 0.5, 1.0, 1.0, -1.0, 1.0 on "none", "2x" and "4x".
async function level(oversample: "none" | "2x" | "4x", input: number): Promise<number> {
  const ctx = new OfflineAudioContext(1, 8192, 48000);
  const fx = new Distortion(ctx, { distortion: 0, oversample });
  await fx.ready;
  const source = new ConstantSourceNode(ctx, { offset: input });
  source.connect(fx.input);
  source.start();
  fx.output.connect(ctx.destination);
  return (await ctx.startRendering()).getChannelData(0)[8000]!;
}

describe("Distortion at drive 0", () => {
  it.each(["none", "2x", "4x"] as const)("%s: passes a signal within +-1 and clamps one beyond it", async (oversample) => {
    expect(await level(oversample, 0.5)).toBeCloseTo(0.5, 3);
    expect(await level(oversample, 1.5)).toBeCloseTo(1, 3);
    expect(await level(oversample, -1.5)).toBeCloseTo(-1, 3);
    expect(await level(oversample, 3)).toBeCloseTo(1, 3);
  });
});
