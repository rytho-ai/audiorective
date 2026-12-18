import { describe, it, expect } from "vitest";
import { Chorus, Phaser, EffectChain } from "../src";

type Arm = { input: AudioNode; output: AudioNode; dispose?(): void };
async function render(build: (ctx: OfflineAudioContext) => Arm, sampleRate = 48000) {
  const ctx = new OfflineAudioContext(2, sampleRate, sampleRate);
  const arm = build(ctx);
  const buffer = ctx.createBuffer(2, sampleRate, sampleRate);
  const left = buffer.getChannelData(0);
  left[0] = 1;
  for (let n = 1; n < sampleRate / 3; n++) left[n] = 0.2 * Math.sin((2 * Math.PI * 330 * n) / sampleRate);
  const source = new AudioBufferSourceNode(ctx, { buffer });
  source.connect(arm.input);
  arm.output.connect(ctx.destination);
  source.start();
  const result = await ctx.startRendering();
  arm.dispose?.();
  expect(result.getChannelData(1).every((v) => v === 0)).toBe(true);
  return result.getChannelData(0);
}
function difference(a: Float32Array, b: Float32Array) {
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i]! - b[i]!));
  return max;
}

describe("Chorus", () => {
  it("leaves the original in time and mixes an 8 ms delayed copy at depth zero", async () => {
    const mixed = await render((ctx) => new Chorus(ctx, { depth: 0 }));
    const dry = await render((ctx) => new Chorus(ctx, { wet: 0 }));
    const delayed = await render((ctx) => new Chorus(ctx, { depth: 0, wet: 1 }));
    expect(mixed[0]).toBeCloseTo(0.5);
    expect(delayed[384]).toBeCloseTo(1, 3);
    expect(
      difference(
        mixed,
        dry.map((v, i) => (v + delayed[i]!) * 0.5),
      ),
    ).toBeLessThan(1e-5);
    expect(difference(dry, await render((ctx) => new Chorus(ctx, { bypass: true })))).toBe(0);
  });
  it.each([44100, 48000])("matches the Guitar Rig oscillator and delay at %i Hz", async (rate) => {
    const legacy = await render((ctx) => {
      const delay = new DelayNode(ctx, { delayTime: 0.008, maxDelayTime: 0.05 });
      const lfo = new OscillatorNode(ctx, { frequency: 1.5 });
      lfo.connect(new GainNode(ctx, { gain: 0.003 })).connect(delay.delayTime);
      lfo.start();
      return { input: delay, output: delay };
    }, rate);
    const fx = await render((ctx) => new Chorus(ctx, { wet: 1 }), rate);
    expect(difference(legacy, fx)).toBeLessThan(0.0001);
    const changed = await render((ctx) => {
      const chorus = new Chorus(ctx, { wet: 1 });
      chorus.params.rate.value = 3;
      chorus.params.depth.value = 5;
      return chorus;
    }, rate);
    expect(difference(changed, fx)).toBeGreaterThan(0.1);
  });
  it("automates the sweep in milliseconds while keeping the dry path on time", async () => {
    const fixed = await render((ctx) => new Chorus(ctx, { depth: 0, wet: 0.5 }));
    const swept = await render((ctx) => {
      const chorus = new Chorus(ctx, { depth: 0, wet: 0.5 });
      chorus.params.depth.setValueAtTime(0, 0.06);
      chorus.params.depth.linearRampToValueAtTime(5, 0.12);
      return chorus;
    });
    expect(difference(swept.subarray(0, 2400), fixed.subarray(0, 2400))).toBeLessThan(1e-5);
    expect(difference(swept, fixed)).toBeGreaterThan(0.05);
  });
  it("round trips millisecond values, rate and feedback in a chain", async () => {
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const original = new EffectChain(ctx, [new Chorus(ctx, { depth: 5, rate: 2 }), new Phaser(ctx, { feedback: 0.45 })]);
    const target = new EffectChain(ctx, []);
    expect(await target.restore(original.toJSON(), { types: { Chorus: (c) => new Chorus(c), Phaser: (c) => new Phaser(c) } })).toEqual([]);
    expect(target.toJSON()).toEqual(original.toJSON());
    original.dispose();
    target.dispose();
  });
});
describe("Phaser regeneration", () => {
  it.each([44100, 48000])("matches the Studio return before blending at %i Hz", async (rate) => {
    const legacy = await render((ctx) => {
      const fx = new Phaser(ctx);
      fx.output
        .connect(new DelayNode(ctx, { delayTime: 0.005, maxDelayTime: 0.1 }))
        .connect(new GainNode(ctx, { gain: 0.45 }))
        .connect(fx.input);
      return fx;
    }, rate);
    const feedback = await render((ctx) => new Phaser(ctx, { feedback: 0.45 }), rate);
    const plain = await render((ctx) => new Phaser(ctx), rate);
    expect(difference(feedback, legacy)).toBeLessThan(0.0001);
    expect(difference(plain, feedback)).toBeGreaterThan(0.01);
    expect(difference(plain, await render((ctx) => new Phaser(ctx, { feedback: 0 }), rate))).toBe(0);
    const dry = await render((ctx) => new Phaser(ctx, { wet: 0 }), rate);
    const blend = await render((ctx) => new Phaser(ctx, { feedback: 0.45, wet: 0.25 }), rate);
    expect(
      difference(
        blend,
        dry.map((x, i) => x * 0.75 + feedback[i]! * 0.25),
      ),
    ).toBeLessThan(1e-5);
  });
  it("schedules feedback independently of the dry signal and preserves bypass", async () => {
    const plain = await render((ctx) => new Phaser(ctx));
    const regen = await render((ctx) => {
      const p = new Phaser(ctx);
      p.params.feedback.setValueAtTime(0.5, 0.08);
      return p;
    });
    expect(difference(plain.subarray(0, 3200), regen.subarray(0, 3200))).toBeLessThan(1e-5);
    expect(difference(plain, regen)).toBeGreaterThan(0.01);
    const bypass = await render((ctx) => new Phaser(ctx, { bypass: true, feedback: 0.75 }));
    const dry = await render((ctx) => new Phaser(ctx, { wet: 0 }));
    expect(difference(bypass, dry)).toBe(0);
  });
  it("caps an excessive return and lets a sustained input decay after release", async () => {
    const limit = await render((ctx) => new Phaser(ctx, { feedback: 0.75 }));
    const excess = await render((ctx) => {
      const p = new Phaser(ctx);
      p.params.feedback.value = 5;
      return p;
    });
    expect(difference(limit, excess)).toBe(0);
    expect(excess.subarray(-1000).every((x) => Math.abs(x) < 0.001)).toBe(true);
  });
});
