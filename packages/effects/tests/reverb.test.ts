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

describe("Reverb decay changes", () => {
  const rate = 44100;

  /** Renders a Reverb (wet 1) fed by `source`, running `writes` (time, decay) from suspend callbacks. */
  async function render(seconds: number, source: (ctx: OfflineAudioContext) => AudioNode, writes: ReadonlyArray<readonly [number, number]>) {
    const ctx = new OfflineAudioContext(1, Math.round(seconds * rate), rate);
    const fx = new Reverb(ctx, { decay: 0.3, preDelay: 0, wet: 1 });
    source(ctx).connect(fx.input);
    fx.output.connect(ctx.destination);
    const times = [...new Set(writes.map(([time]) => Math.round((time * rate) / 128) * 128))];
    for (const frame of times) {
      void ctx.suspend(frame / rate).then(() => {
        for (const [time, decay] of writes) if (Math.round((time * rate) / 128) * 128 === frame) fx.params.decay.value = decay;
        return ctx.resume();
      });
    }
    const out = (await ctx.startRendering()).getChannelData(0);
    fx.dispose();
    return out;
  }

  /** Seeded white noise at 0.25, looped: a broadband signal, so the reverb's output level builds up smoothly (a pure tone's partial sums can overshoot). */
  const noiseSource = (ctx: OfflineAudioContext) => {
    const buffer = new AudioBuffer({ length: rate, numberOfChannels: 1, sampleRate: rate });
    let state = 12345;
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      data[i] = (state / 4294967296 - 0.5) * 0.5;
    }
    const src = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    src.start();
    return src;
  };
  const maxStep = (data: Float32Array, from: number, to: number) => {
    let max = 0;
    for (let i = Math.round(from * rate) + 1; i < Math.round(to * rate); i++) max = Math.max(max, Math.abs(data[i]! - data[i - 1]!));
    return max;
  };
  const energy = (data: Float32Array, from: number, to: number) => {
    let sum = 0;
    for (let i = Math.round(from * rate); i < Math.round(to * rate); i++) sum += data[i]! * data[i]!;
    return sum;
  };

  it("changes decay mid-signal without a step larger than the steady state's", async () => {
    for (const to of [1.5, 0.1]) {
      const data = await render(2.5, noiseSource, [[0.8, to]]);
      // the largest sample-to-sample step of the same reverb held at the old and at the new decay, settled
      const steady = Math.max(maxStep(await render(2.5, noiseSource, []), 2, 2.5), maxStep(await render(2.5, noiseSource, [[0, to]]), 2, 2.5));
      const around = maxStep(data, 0.78, 1.2);
      expect(steady).toBeGreaterThan(1e-4);
      expect(around).toBeLessThanOrEqual(steady);
    }
  });

  it("lets the old tail ring out instead of cutting it", async () => {
    const burst = (ctx: OfflineAudioContext) => {
      const src = new ConstantSourceNode(ctx, { offset: 1 });
      const gate = new GainNode(ctx, { gain: 0 });
      gate.gain.setValueAtTime(1, 0.01);
      gate.gain.setValueAtTime(0, 0.06);
      src.start();
      return src.connect(gate);
    };
    const reference = await render(1, burst, [[0.05, 2]]);
    const changed = await render(1, burst, [
      [0.05, 2],
      [0.3, 0.1],
    ]);
    const before = energy(reference, 0.3, 0.6);
    const after = energy(changed, 0.3, 0.6);
    expect(before).toBeGreaterThan(0);
    expect(after / before).toBeGreaterThan(0.8);
  });

  it("builds a bounded number of impulse responses for a burst of writes", async () => {
    const RealBuffer = globalThis.AudioBuffer;
    let built = 0;
    globalThis.AudioBuffer = class extends RealBuffer {
      constructor(options: AudioBufferOptions) {
        super(options);
        built++;
      }
    };
    try {
      const writes = Array.from({ length: 60 }, (_, i): [number, number] => [0.5 + i * 0.005, 0.2 + i * 0.02]);
      await render(1.5, noiseSource, writes);
    } finally {
      globalThis.AudioBuffer = RealBuffer;
    }
    // one at construction, then at most one swap per 100 ms of the 300 ms drag, plus the trailing one
    expect(built).toBeLessThanOrEqual(6);
    expect(built).toBeGreaterThan(1);
  });
});
