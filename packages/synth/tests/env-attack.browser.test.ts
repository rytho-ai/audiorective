import { describe, expect, it } from "vitest";
import { createEnv, createLfo, Env } from "../src";
import { control, RATE, render } from "./measure";

// A short attack is as long as the knob says, down to the bottom of its range (1 ms), and reaches full level. A rack that reads "the attack
// floors at 6.4 ms" is looking at something between the knob and the envelope, not at the kernel: the stage is per sample.

/** Rise time in seconds from the first sample above 0 to the first at 99.9 % of the largest, and that largest value. */
function rise(env: Float32Array, from: number) {
  let peak = 0;
  for (let i = from; i < env.length; i++) if (env[i]! > peak) peak = env[i]!;
  let first = from;
  while (first < env.length && env[first]! <= 0) first++;
  let full = first;
  while (full < env.length && env[full]! < peak * 0.999) full++;
  return { seconds: (full - first + 1) / RATE, peak };
}

describe("Env short attacks", () => {
  it.each([0.001, 0.002, 0.003, 0.005, 0.0064, 0.01])(
    "a gate step with an attack of %f s rises in that time within 5 % and reaches full level",
    async (attack) => {
      const [env] = await render(0.5, ["env"], async (ctx) => {
        await Env.load(ctx);
        const e = new Env(ctx, { params: { attack, decay: 0.3, sustain: 1, release: 0.1 } });
        control(ctx, [
          [0, 0],
          [0.1, 1],
        ]).connect(e.jacks.gate.node);
        return e;
      });
      const { seconds, peak } = rise(env!, Math.round(0.1 * RATE));
      expect(peak).toBeGreaterThanOrEqual(0.999);
      expect(Math.abs(seconds - attack) / attack).toBeLessThan(0.05);
    },
  );

  it.each([
    ["the library's scale", undefined, 1],
    ["a rack's 10 V gates", { octave: 0.2, high: 2 }, 2],
  ])("an LFO square as the gate, %s: attacks of 1, 2 and 3 ms rise in time and reach full level", async (_name, scale, high) => {
    const E = createEnv({ scale });
    const L = createLfo({ scale });
    for (const attack of [0.001, 0.002, 0.003]) {
      const [env] = await render(2, ["env"], async (ctx) => {
        await E.load(ctx);
        await L.load(ctx);
        const e = new E(ctx, { params: { attack, decay: 0.3, sustain: 1, release: 0.1 } });
        const l = new L(ctx, { params: { rate: 1, level: 1 } });
        l.jacks.sqr.node.connect(e.jacks.gate.node);
        return e;
      });
      // the square is high for the first half second and again from 1 s: measure the second gate
      const { seconds, peak } = rise(env!, Math.round(0.9 * RATE) + Math.round(0.1 * RATE));
      expect(peak).toBeGreaterThanOrEqual(0.999 * high);
      expect(Math.abs(seconds - attack) / attack).toBeLessThan(0.05);
    }
  });

  it("reaches full level when the gate is no longer than the attack", async () => {
    const [env] = await render(0.5, ["env"], async (ctx) => {
      await Env.load(ctx);
      const e = new Env(ctx, { params: { attack: 0.002, decay: 0.3, sustain: 1, release: 0.1 } });
      control(ctx, [
        [0, 0],
        [0.1, 1],
        [0.1025, 0],
      ]).connect(e.jacks.gate.node);
      return e;
    });
    let peak = 0;
    for (const v of env!) if (v > peak) peak = v;
    expect(peak).toBeGreaterThanOrEqual(0.999);
  });

  it("the attack param runs down to 1 ms", () => {
    expect(Env.describe().params.attack).toMatchObject({ min: 0.001, scale: "log", unit: "s" });
  });
});
