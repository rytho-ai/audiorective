import { describe, expect, it } from "vitest";
import { Compressor, Limiter } from "../src";

const db = (x: number) => 20 * Math.log10(x);
async function renderNoise(build: (ctx: OfflineAudioContext) => Compressor | Limiter, gain: number) {
  const sr = 44100;
  const ctx = new OfflineAudioContext(2, sr, sr);
  const fx = build(ctx);
  await fx.ready;
  const noise = ctx.createBuffer(2, sr, sr);
  for (let c = 0; c < 2; c++) {
    const d = noise.getChannelData(c);
    let seed = 7 + c;
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 16807) % 2147483647;
      d[i] = ((seed / 2147483647) * 2 - 1) * gain;
    }
  }
  const src = new AudioBufferSourceNode(ctx, { buffer: noise });
  src.connect(fx.input);
  fx.output.connect(ctx.destination);
  src.start();
  return { buf: await ctx.startRendering(), fx };
}

// Deterministic hot material, rendered from sample 0 so the ceiling is checked on the whole output
// (the first lookahead included).
const SR = 44100;
type Signal = (n: number) => [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
const rng = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const twoPi = 2 * Math.PI;
const fromFn = (seconds: number, fn: (t: number, c: number) => number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] => {
  const n = Math.round(seconds * SR);
  return [0, 1].map((c) => Float32Array.from({ length: n }, (_, i) => fn(i / SR, c))) as [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
};
// drum-like hit: noise + 180 Hz body, ~0.3 ms attack, ~60 ms decay
const hit = (t: number, amp: number, r: () => number) =>
  t < 0 ? 0 : amp * Math.min(1, t / 0.0003) * Math.exp(-t / 0.06) * (0.6 * r() + 0.8 * Math.sin(twoPi * 180 * t));
const SIGNALS: Record<string, Signal> = {
  "+12 dBFS noise with sine bursts": () => {
    const r = [rng(11), rng(12)];
    return fromFn(2, (t, c) => r[c]!() * 4 + (t % 0.25 < 0.04 ? Math.sin(twoPi * 997 * t) * 4 : 0));
  },
  "+26 dBFS bursts over quiet noise": () => {
    const r = [rng(21), rng(22)];
    return fromFn(2, (t, c) => r[c]!() * 0.1 + (t % 0.25 < 0.04 ? Math.sin(twoPi * 997 * t) * 20 : 0));
  },
  "silence then full-scale drum hits at varied spacing": () => {
    const times = [0.1, 0.35, 0.5, 0.95, 1.0, 1.4];
    const r = [rng(31), rng(32)];
    return fromFn(2, (t, c) => times.reduce((acc, t0, k) => acc + hit(t - t0, k % 2 ? 1 : 3, r[c]!), 0));
  },
  "+12 dBFS sine burst with instant onset after silence": () =>
    fromFn(1.5, (t) => (t >= 0.2 && t < 0.3 ? Math.sin(twoPi * 440 * (t - 0.2) + 1.2) * 4 : 0)),
  "hot kick + bass + chord mix": () => {
    const r = [rng(41), rng(42)];
    return fromFn(2, (t, c) => {
      const beat = t % 0.5;
      const kick = beat < 0.2 ? Math.sin(twoPi * (50 * beat + (120 * (1 - Math.exp(-beat * 30))) / 30)) * Math.exp(-beat * 12) * 2.5 : 0;
      const bass = Math.sin(twoPi * 55 * t) * 0.9 * (beat < 0.4 ? 1 : 0.4);
      const chord = [261.6, 329.6, 392].reduce((acc, f) => acc + Math.sin(twoPi * f * t + c) * 0.5, 0);
      return kick + bass + chord + 0.2 * r[c]!();
    });
  },
};

async function renderSignal(threshold: number, signal: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]) {
  const ctx = new OfflineAudioContext(2, signal[0].length, SR);
  const fx = new Limiter(ctx, { threshold });
  await fx.ready;
  const buf = ctx.createBuffer(2, signal[0].length, SR);
  buf.copyToChannel(signal[0], 0);
  buf.copyToChannel(signal[1], 1);
  const src = new AudioBufferSourceNode(ctx, { buffer: buf });
  src.connect(fx.input);
  fx.output.connect(ctx.destination);
  src.start();
  return ctx.startRendering();
}

describe("Limiter", () => {
  it("+6 dBFS noise stays within the threshold after the lookahead settles", async () => {
    const { buf, fx } = await renderNoise((ctx) => new Limiter(ctx, { threshold: -1 }), 2);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let peak = 0;
      // the wet arm fades in over ~35 ms after the worklet is ready
      for (let i = 3000; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]!));
      expect(db(peak)).toBeLessThanOrEqual(-1 + 1e-4);
    }
    expect(fx.latency.value).toBe(Math.round(0.005 * 44100));
    expect(fx.cells.reduction.value).toBeLessThan(-5);
  });

  for (const threshold of [-1, -12]) {
    for (const [name, make] of Object.entries(SIGNALS)) {
      it(`never exceeds threshold ${threshold} dB, from the first sample (${name})`, async () => {
        const input = make(0);
        const buf = await renderSignal(threshold, input);
        let peak = 0;
        for (let c = 0; c < 2; c++) for (const v of buf.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
        expect(db(peak)).toBeLessThanOrEqual(threshold + 1e-4);
      });
    }
  }
});

describe("Compressor", () => {
  it("exposes its params, the key switch among them, and reports reduction", async () => {
    const { fx } = await renderNoise((ctx) => new Compressor(ctx, { threshold: -30, ratio: 8 }), 0.5);
    expect(Object.keys(fx.params).sort()).toEqual(["attack", "bypass", "external", "knee", "makeup", "ratio", "release", "threshold", "wet"]);
    expect(fx.cells.reduction.value).toBeLessThan(-10);
  });
  it("wet = 0 bypasses (dry aligned through the compensated graph)", async () => {
    const { buf } = await renderNoise((ctx) => new Compressor(ctx, { threshold: -40, ratio: 20, lookAhead: 0.002, wet: 0 }), 0.5);
    let peak = 0;
    const d = buf.getChannelData(0);
    for (let i = 1000; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]!));
    expect(peak).toBeGreaterThan(0.45);
  });
});

describe("Compressor output level", () => {
  const sine = (amp: number) => fromFn(2, (t) => Math.sin(twoPi * 1000 * t) * amp) as [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
  async function steadyPeakDb(opts: { threshold: number; ratio: number }, amp: number) {
    const signal = sine(amp);
    const ctx = new OfflineAudioContext(2, signal[0].length, SR);
    const fx = new Compressor(ctx, { ...opts, knee: 0, attack: 0.001, release: 0.1, lookAhead: 0.005 });
    await fx.ready;
    const b = ctx.createBuffer(2, signal[0].length, SR);
    b.copyToChannel(signal[0], 0);
    b.copyToChannel(signal[1], 1);
    const src = new AudioBufferSourceNode(ctx, { buffer: b });
    src.connect(fx.input);
    fx.output.connect(ctx.destination);
    src.start();
    const out = (await ctx.startRendering()).getChannelData(0);
    let peak = 0;
    for (let i = SR; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]!));
    return db(peak);
  }
  it("a sine above threshold lands where the static curve says", async () => {
    // peak -6 dBFS, threshold -24, ratio 4: -24 + 18/4 = -19.5 dBFS
    const got = await steadyPeakDb({ threshold: -24, ratio: 4 }, 10 ** (-6 / 20));
    expect(Math.abs(got - -19.5)).toBeLessThan(0.5);
  });
  it("a sine below threshold passes unchanged", async () => {
    const got = await steadyPeakDb({ threshold: -12, ratio: 4 }, 10 ** (-20 / 20));
    expect(Math.abs(got - -20)).toBeLessThan(0.05);
  });
});

describe("Compressor external key", () => {
  /** A 440 Hz tone at `audio` through the compressor, and a 100 Hz tone at `key` into `keyInputs.sidechain`, both for one second. */
  async function render(options: { external: boolean; audio: number; key: number }) {
    const ctx = new OfflineAudioContext(2, SR, SR);
    const fx = new Compressor(ctx, { threshold: -20, ratio: 10, knee: 0, attack: 0.001, release: 0.05, external: options.external });
    await fx.ready;
    const audio = new OscillatorNode(ctx, { frequency: 440 });
    audio.connect(new GainNode(ctx, { gain: options.audio })).connect(fx.input);
    const key = new OscillatorNode(ctx, { frequency: 100 });
    key.connect(new GainNode(ctx, { gain: options.key })).connect(fx.keyInputs.sidechain!);
    fx.output.connect(ctx.destination);
    audio.start();
    key.start();
    const out = (await ctx.startRendering()).getChannelData(0);
    let peak = 0;
    for (let i = Math.round(SR * 0.5); i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]!));
    return { peak, fx };
  }

  it("lists the key input by name", async () => {
    const ctx = new OfflineAudioContext(2, 128, SR);
    const fx = new Compressor(ctx);
    expect(Object.keys(fx.keyInputs)).toEqual(["sidechain"]);
    fx.dispose();
  });

  it("ignores the key while external is off: the same sound with a loud key as with none", async () => {
    const plain = await render({ external: false, audio: 0.5, key: 0 });
    const keyed = await render({ external: false, audio: 0.5, key: 1 });
    expect(keyed.peak).toBeCloseTo(plain.peak, 4);
    expect(db(plain.peak)).toBeLessThan(-6 - 3); // the audio alone is over the threshold and is compressed
  });

  it("compresses a quiet audio signal when the key is loud and external is on", async () => {
    const quiet = 0.05; // -26 dBFS: under the -20 dBFS threshold by itself
    const free = await render({ external: true, audio: quiet, key: 0 });
    const keyed = await render({ external: true, audio: quiet, key: 1 });
    expect(free.peak).toBeCloseTo(quiet, 3);
    expect(db(keyed.peak / quiet)).toBeLessThan(-10);
    expect(keyed.fx.cells.reduction.value).toBeLessThan(-10);
  });

  it("leaves a loud audio signal alone when the key is silent and external is on", async () => {
    const loud = await render({ external: true, audio: 0.8, key: 0 });
    expect(loud.peak).toBeCloseTo(0.8, 3);
  });

  it("never mixes the key into the output", async () => {
    const quiet = await render({ external: true, audio: 0, key: 1 });
    expect(quiet.peak).toBeLessThan(1e-4);
  });
});
