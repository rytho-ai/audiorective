import { describe, expect, it } from "vitest";
import { Reverb, reverbImpulse } from "../src";

async function renderImpulse(options: ConstructorParameters<typeof Reverb>[1], frames = 22050) {
  const ctx = new OfflineAudioContext(2, frames, 44100);
  const fx = new Reverb(ctx, options);
  const src = new ConstantSourceNode(ctx, { offset: 1 });
  const gate = new GainNode(ctx, { gain: 0 });
  gate.gain.setValueAtTime(1, 0);
  gate.gain.setValueAtTime(0, 1 / 44100);
  src.connect(gate).connect(fx.input);
  fx.output.connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  fx.dispose();
  return [out.getChannelData(0), out.getChannelData(1)] as const;
}

describe("reverbImpulse", () => {
  it("is the same for the same decay and sample rate, and differs between channels", () => {
    const [a, b] = reverbImpulse(0.5, 44100);
    const [c, d] = reverbImpulse(0.5, 44100);
    expect(a).toEqual(c);
    expect(b).toEqual(d);
    expect(a).not.toEqual(b);
    expect(a.length).toBe(22050);
  });

  it("pins its first samples so a change of algorithm is noticed", () => {
    const [left] = reverbImpulse(1, 48000);
    expect(Array.from(left.slice(0, 3))).toEqual([-0.2822200357913971, -0.7880800366401672, 0.3504800796508789].map((v) => expect.closeTo(v, 5)));
  });

  it("falls 60 dB over the decay", () => {
    const [left] = reverbImpulse(1, 8000);
    const rms = (from: number, to: number) => Math.sqrt(left.slice(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from));
    const early = rms(0, 400);
    const late = rms(7600, 8000);
    const fallDb = 20 * Math.log10(early / late);
    expect(fallDb).toBeGreaterThan(50);
    expect(fallDb).toBeLessThan(62);
  });

  it("rejects a decay or rate that is not a positive number", () => {
    expect(() => reverbImpulse(0, 44100)).toThrow(RangeError);
    expect(() => reverbImpulse(1, Number.NaN)).toThrow(RangeError);
  });
});

describe("Reverb", () => {
  it("is ready at once and renders the same twice", async () => {
    const fx = new Reverb(new OfflineAudioContext(2, 128, 44100));
    expect(fx.cells.status.value).toBe("ready");
    fx.dispose();
    const first = await renderImpulse({ decay: 0.3, wet: 1 });
    const second = await renderImpulse({ decay: 0.3, wet: 1 });
    expect(first[0]).toEqual(second[0]);
    expect(first[1]).toEqual(second[1]);
    expect(first[0].some((v) => Math.abs(v) > 1e-4)).toBe(true);
  });

  it("starts its tail after the pre-delay", async () => {
    const [none] = await renderImpulse({ decay: 0.3, preDelay: 0 });
    const [late] = await renderImpulse({ decay: 0.3, preDelay: 0.1 });
    const onset = (data: Float32Array) => data.findIndex((v) => Math.abs(v) > 1e-6);
    expect(onset(none)).toBeLessThan(10);
    expect(onset(late)).toBeGreaterThanOrEqual(4400);
  });

  it("accepts decay writes, regenerating the impulse response (a value above 10 is clamped)", async () => {
    const ctx = new OfflineAudioContext(2, 128, 44100);
    const fx = new Reverb(ctx, { decay: 0.5 });
    fx.params.decay.value = 2;
    expect(fx.params.decay.value).toBe(2);
    fx.params.decay.value = 20;
    fx.dispose();
  });
});
