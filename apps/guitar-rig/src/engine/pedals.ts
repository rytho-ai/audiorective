import type { Param, SchedulableParam } from "@audiorective/core";
import { Compressor, Distortion, Effect, PingPongDelay, Reverb, type AnyEffect, type EffectOptions } from "@audiorective/effects";

export type PedalType = "compressor" | "overdrive" | "fuzz" | "chorus" | "echo" | "reverb" | "tremolo";
export const PEDAL_TYPES: readonly PedalType[] = ["compressor", "overdrive", "fuzz", "chorus", "echo", "reverb", "tremolo"];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** tanh-shaped curve with a bias: the fuzz's asymmetric hard clip. Input domain [-1, 1]. */
function fuzzCurve(k: number, bias: number, size = 4097): Float32Array<ArrayBuffer> {
  const c = new Float32Array(size);
  const off = Math.tanh(bias);
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x + bias) - off;
  }
  return c;
}

// ---- Overdrive: a pre-gain into the library Distortion, then a tone low-pass and a level ----------------------------------
type OverdriveParams = { drive: Param<number>; tone: Param<number>; level: Param<number> };
export class Overdrive extends Effect<OverdriveParams> {
  static override readonly type = "Overdrive";
  private readonly dist: Distortion;
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const pre = new GainNode(ctx);
    const dist = new Distortion(ctx, { distortion: 0.5 });
    const tone = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 3000, Q: 0.5 });
    const level = new GainNode(ctx);
    pre.connect(dist.input);
    dist.output.connect(tone);
    tone.connect(level);
    super(
      ctx,
      { input: pre, output: level },
      ({ param }) => ({
        params: { drive: param({ default: 5.5 }), tone: param({ default: 5 }), level: param({ default: 6 }) },
        cells: {},
        latency: 0,
      }),
      opts,
    );
    this.dist = dist;
    this.effect(() => {
      const d = clamp(this.params.drive.value, 0, 10);
      pre.gain.setTargetAtTime(1 + d * 1.6, ctx.currentTime, 0.004);
      dist.params.distortion.value = 0.25 + d * 0.065;
    });
    this.effect(() => {
      tone.frequency.setTargetAtTime(700 * Math.pow(10, (clamp(this.params.tone.value, 0, 10) / 10) * 1.1), ctx.currentTime, 0.004);
    });
    this.effect(() => {
      level.gain.setTargetAtTime((clamp(this.params.level.value, 0, 10) / 10) * 0.8, ctx.currentTime, 0.004);
    });
  }
  override dispose(): void {
    this.dist.dispose();
    super.dispose();
  }
}

// ---- Fuzz: a big pre-gain into an asymmetric hard clip, DC blocked, volume ----------------------------------------------
type FuzzParams = { fuzz: Param<number>; volume: Param<number> };
export class Fuzz extends Effect<FuzzParams> {
  static override readonly type = "Fuzz";
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const pre = new GainNode(ctx);
    const shaper = new WaveShaperNode(ctx, { curve: fuzzCurve(5, 0.35) });
    const dc = new BiquadFilterNode(ctx, { type: "highpass", frequency: 60, Q: 0.5 });
    const lp = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 5500, Q: 0.5 });
    const vol = new GainNode(ctx);
    pre.connect(shaper).connect(dc).connect(lp).connect(vol);
    super(
      ctx,
      { input: pre, output: vol },
      ({ param }) => ({ params: { fuzz: param({ default: 6 }), volume: param({ default: 5 }) }, cells: {}, latency: 0 }),
      opts,
    );
    this.effect(() => {
      pre.gain.setTargetAtTime(2 + Math.pow(clamp(this.params.fuzz.value, 0, 10) / 10, 1.5) * 78, ctx.currentTime, 0.004);
    });
    this.effect(() => {
      vol.gain.setTargetAtTime((clamp(this.params.volume.value, 0, 10) / 10) * 0.7, ctx.currentTime, 0.004);
    });
  }
}

// ---- Chorus: a short delay swept by a sine LFO ------------------------------------------------------------------------
type ChorusParams = { rate: SchedulableParam; depth: SchedulableParam };
export class Chorus extends Effect<ChorusParams> {
  static override readonly type = "Chorus";
  private readonly lfo: OscillatorNode;
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const delay = new DelayNode(ctx, { delayTime: 0.008, maxDelayTime: 0.05 });
    const lfo = new OscillatorNode(ctx, { frequency: 1.5 });
    const depth = new GainNode(ctx, { gain: 0.003 });
    lfo.connect(depth).connect(delay.delayTime);
    lfo.start();
    super(
      ctx,
      { input: delay, output: delay },
      ({ param }) => ({
        // depth is the sweep in seconds (the app converts the knob's ms); rate in Hz
        params: {
          rate: param({ default: 1.5, bind: lfo.frequency, min: 0.1, max: 4.1 }),
          depth: param({ default: 0.003, bind: depth.gain, min: 0, max: 0.006 }),
        },
        cells: {},
        latency: 0,
      }),
      opts,
    );
    this.lfo = lfo;
  }
  override dispose(): void {
    this.lfo.stop();
    super.dispose();
  }
}

// ---- Tremolo: gain = 1 - depth * (0.5 + 0.5 * sin) -------------------------------------------------------------------
type TremoloParams = { speed: SchedulableParam; depth: Param<number> };
export class Tremolo extends Effect<TremoloParams> {
  static override readonly type = "Tremolo";
  private readonly lfo: OscillatorNode;
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const vca = new GainNode(ctx, { gain: 0.75 });
    const lfo = new OscillatorNode(ctx, { frequency: 6.5 });
    const amount = new GainNode(ctx, { gain: 0.25 });
    lfo.connect(amount).connect(vca.gain);
    lfo.start();
    super(
      ctx,
      { input: vca, output: vca },
      ({ param }) => ({
        params: { speed: param({ default: 6.5, bind: lfo.frequency, min: 1, max: 12 }), depth: param({ default: 0.5 }) },
        cells: {},
        latency: 0,
      }),
      opts,
    );
    this.lfo = lfo;
    this.effect(() => {
      const d = clamp(this.params.depth.value, 0, 1);
      vca.gain.setTargetAtTime(1 - d / 2, ctx.currentTime, 0.008);
      amount.gain.setTargetAtTime(d / 2, ctx.currentTime, 0.008);
    });
  }
  override dispose(): void {
    this.lfo.stop();
    super.dispose();
  }
}

// ---- the knob mapping (shell units -> effect params) -------------------------------------------------------------------
export type Knobs = Record<string, number>;

/** The starting values: the shell's default knob positions (see SHELL.md "Knob units"), in the shell's units. */
export function applyKnob(type: PedalType, fx: AnyEffect, name: string, v: number): void {
  const p = fx.params as unknown as Record<string, { value: number }>;
  switch (type) {
    case "compressor": {
      const c = fx as unknown as Compressor;
      if (name === "sustain") {
        // sustain 0..10: threshold -8 .. -30 dB and ratio 2 .. 11
        c.params.threshold.value = -8 - v * 2.2;
        c.params.ratio.value = 2 + v * 0.9;
      } else if (name === "level") c.params.makeup.value = v;
      return;
    }
    case "overdrive":
    case "fuzz":
    case "tremolo":
      if (type === "tremolo" && name === "depth") p.depth!.value = v / 100;
      else if (p[name]) p[name]!.value = v;
      return;
    case "chorus":
      if (name === "rate") p.rate!.value = v;
      else if (name === "depth")
        p.depth!.value = v / 1000; // ms -> s
      else if (name === "mix") fx.params.wet.value = v / 100;
      return;
    case "echo": {
      const e = fx as unknown as PingPongDelay;
      if (name === "time") e.params.delayTime.value = v / 1000;
      else if (name === "repeats") e.params.feedback.value = v / 100;
      else if (name === "mix") e.params.wet.value = v / 100;
      return;
    }
    case "reverb":
      if (name === "decay") p.decay!.value = v;
      else if (name === "mix") fx.params.wet.value = v / 100;
      return;
  }
}

/** Latency of the compressor's look-ahead (seconds): a short window so a pick transient is caught; it is declared, so the readout moves with it. */
export const COMPRESSOR_LOOKAHEAD = 0.002;

export async function createPedal(type: PedalType, ctx: BaseAudioContext, knobs: Knobs): Promise<AnyEffect> {
  let fx: AnyEffect;
  switch (type) {
    case "compressor":
      fx = new Compressor(ctx, { attack: 0.005, release: 0.25, ratio: 4, knee: 6, lookAhead: COMPRESSOR_LOOKAHEAD }) as unknown as AnyEffect;
      break;
    case "overdrive":
      fx = new Overdrive(ctx) as unknown as AnyEffect;
      break;
    case "fuzz":
      fx = new Fuzz(ctx) as unknown as AnyEffect;
      break;
    case "chorus":
      fx = new Chorus(ctx, { wet: 0.5 }) as unknown as AnyEffect;
      break;
    case "echo":
      fx = new PingPongDelay(ctx, { delayTime: 0.393, feedback: 0.34, wet: 0.35 }) as unknown as AnyEffect;
      break;
    case "reverb":
      fx = new Reverb(ctx, { decay: 2.2, wet: 0.3 }) as unknown as AnyEffect;
      break;
    case "tremolo":
      fx = new Tremolo(ctx) as unknown as AnyEffect;
      break;
  }
  for (const [name, value] of Object.entries(knobs)) applyKnob(type, fx, name, value);
  await fx.ready;
  return fx;
}
