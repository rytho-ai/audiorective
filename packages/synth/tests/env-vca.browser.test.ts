import { describe, expect, it } from "vitest";
import { createEnv, createVca, Env, Vca, Vco } from "../src";
import { control, RATE, render } from "./measure";

/** First time at or after `from` where `x` satisfies `test`, in seconds (whole samples). */
const timeOf = (x: Float32Array, from: number, test: (v: number) => boolean) => {
  for (let i = Math.round(from * RATE); i < x.length; i++) if (test(x[i]!)) return i / RATE;
  return NaN;
};
const within = (measured: number, expected: number, tolerance = 0.05) => Math.abs(measured - expected) / expected < tolerance;

async function envelope(params: { attack: number; decay: number; sustain: number; release: number }, gate: Array<[number, number]>, seconds: number) {
  const [env, inv] = await render(seconds, ["env", "inv"], async (ctx) => {
    await Env.load(ctx);
    const e = new Env(ctx, { params });
    control(ctx, gate).connect(e.jacks.gate.node);
    return e;
  });
  return { env: env!, inv: inv! };
}

describe("Env times", () => {
  it("rises in the attack time, falls to sustain in the decay time and to rest in the release time, each within 5 %", async () => {
    const p = { attack: 0.2, decay: 0.3, sustain: 0.5, release: 0.4 };
    const { env, inv } = await envelope(
      p,
      [
        [0, 0],
        [0.1, 1],
        [1.5, 0],
      ],
      3,
    );
    // attack: linear 0 -> 1, measured between 10 % and 90 % and scaled to the full ramp
    const a10 = timeOf(env, 0.1, (v) => v >= 0.1);
    const a90 = timeOf(env, 0.1, (v) => v >= 0.9);
    const attack = (a90 - a10) / 0.8;
    // decay: exponential, 99 % of the way to sustain after `decay`: from the peak to sustain + 1 % of the distance
    const peak = timeOf(env, 0.1, (v) => v >= 0.9999);
    const decayed = timeOf(env, peak, (v) => v <= 0.5 + 0.005);
    // release: 99 % of the way to 0 after `release`, i.e. sustain x 0.01
    const released = timeOf(env, 1.5, (v) => v <= 0.5 * 0.01);
    const errors = [attack / p.attack - 1, (decayed - peak) / p.decay - 1, (released - 1.5) / p.release - 1];
    console.info(
      `env times: attack ${(errors[0]! * 100).toFixed(2)} %, decay ${(errors[1]! * 100).toFixed(2)} %, release ${(errors[2]! * 100).toFixed(2)} %`,
    );
    expect(within(attack, p.attack)).toBe(true);
    expect(within(decayed - peak, p.decay)).toBe(true);
    expect(within(released - 1.5, p.release)).toBe(true);
    // sustain level, and inv is env negated
    expect(env[Math.round(1.4 * RATE)]).toBeCloseTo(0.5, 3);
    expect(inv[Math.round(1.4 * RATE)]).toBeCloseTo(-0.5, 3);
  });

  it("restarts the attack on a rising retrig edge while the gate stays high", async () => {
    const [env] = await render(1.2, ["env"], async (ctx) => {
      await Env.load(ctx);
      const e = new Env(ctx, { params: { attack: 0.01, decay: 0.05, sustain: 0.3, release: 0.1 } });
      control(ctx, [
        [0, 0],
        [0.1, 1],
      ]).connect(e.jacks.gate.node);
      control(ctx, [
        [0, 0],
        [0.6, 1],
        [0.7, 0],
      ]).connect(e.jacks.retrig.node);
      return e;
    });
    expect(env![Math.round(0.55 * RATE)]).toBeCloseTo(0.3, 3);
    expect(env!.slice(Math.round(0.6 * RATE), Math.round(0.65 * RATE)).reduce((m, v) => Math.max(m, v), 0)).toBeGreaterThan(0.95);
  });

  it("is polyphonic: each voice has its own gate and its own stage", async () => {
    const ctx = new OfflineAudioContext(2, RATE, RATE);
    await Env.load(ctx);
    const e = new Env(ctx, { voices: 2, params: { attack: 0.01, decay: 0.05, sustain: 0.6, release: 0.1 } });
    const gates = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    control(ctx, [
      [0, 0],
      [0.1, 1],
    ]).connect(gates, 0, 0);
    control(ctx, [
      [0, 0],
      [0.3, 1],
    ]).connect(gates, 0, 1);
    gates.connect(e.jacks.gate.node);
    e.jacks.env.node.connect(ctx.destination);
    const out = await ctx.startRendering();
    const at = (c: number, s: number) => out.getChannelData(c)[Math.round(s * RATE)]!;
    expect(at(0, 0.2)).toBeCloseTo(0.6, 3);
    expect(at(1, 0.2)).toBe(0);
    expect(at(1, 0.5)).toBeCloseTo(0.6, 3);
  });

  it("reads any gate that crosses a tenth of a high gate, in another signal convention too", async () => {
    const Scaled = createEnv({ scale: { high: 2 } });
    const [env] = await render(0.6, ["env"], async (ctx) => {
      await Scaled.load(ctx);
      const e = new Scaled(ctx, { params: { attack: 0.01, decay: 0.05, sustain: 1, release: 0.1 } });
      control(ctx, [
        [0, 0],
        [0.1, 0.25],
      ]).connect(e.jacks.gate.node);
      return e;
    });
    expect(env![Math.round(0.4 * RATE)]).toBeCloseTo(2, 3);
  });
});

describe("Vca", () => {
  it("multiplies in by level plus cv times the control signal, per voice", async () => {
    const [out] = await render(0.5, ["out"], async (ctx) => {
      await Vca.load(ctx);
      await Vco.load(ctx);
      const vca = new Vca(ctx, { params: { level: 0.1, cv: 0.5 } });
      control(ctx, [[0, 0.5]]).connect(vca.jacks.in.node);
      control(ctx, [
        [0, 0],
        [0.25, 1],
      ]).connect(vca.jacks.cv.node);
      return vca;
    });
    expect(out![Math.round(0.1 * RATE)]).toBeCloseTo(0.5 * 0.1, 5);
    expect(out![Math.round(0.4 * RATE)]).toBeCloseTo(0.5 * (0.1 + 0.5 * 1), 5);
  });

  it("opens by cv at the peak of a full control signal in any convention", async () => {
    const Scaled = createVca({ scale: { high: 2 } });
    const [out] = await render(0.3, ["out"], async (ctx) => {
      await Scaled.load(ctx);
      const vca = new Scaled(ctx, { params: { level: 0, cv: 0.9 } });
      control(ctx, [[0, 1]]).connect(vca.jacks.in.node);
      control(ctx, [[0, 2]]).connect(vca.jacks.cv.node);
      return vca;
    });
    expect(out![Math.round(0.2 * RATE)]).toBeCloseTo(0.9, 5);
  });
});
