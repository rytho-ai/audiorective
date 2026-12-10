import type { Param, SchedulableParam } from "@audiorective/core";
import {
  AutoWah,
  BitCrusher,
  Compressor,
  Distortion,
  Effect,
  FeedbackDelay,
  Reverb,
  Vibrato,
  type AnyEffect,
  type EffectOptions,
} from "@audiorective/effects";

export type PedalType = "compressor" | "overdrive" | "fuzz" | "chorus" | "echo" | "reverb" | "tremolo" | "autowah" | "vibrato" | "bitcrusher";
export const PEDAL_TYPES: readonly PedalType[] = [
  "compressor",
  "overdrive",
  "fuzz",
  "chorus",
  "echo",
  "reverb",
  "tremolo",
  "autowah",
  "vibrato",
  "bitcrusher",
];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The fuzz's asymmetric hard clip: tanh with a bias, the bias removed at zero. Input domain [-1, 1]. */
const fuzzCurve = (k: number, bias: number) => (x: number) => Math.tanh(k * x + bias) - Math.tanh(bias);

const knob10 = (v: number) => clamp(v, 0, 10) / 10;

// ---- Overdrive: a pre-gain into the library Distortion, then a tone low-pass and a level ----------------------------------
type OverdriveParams = { drive: Param<number>; tone: SchedulableParam; level: SchedulableParam };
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
        params: {
          drive: param({ default: 5.5, min: 0, max: 10 }),
          tone: param({
            default: 5,
            min: 0,
            max: 10,
            smoothing: 0.02,
            bind: { param: tone.frequency, map: (t) => 700 * Math.pow(10, knob10(t) * 1.1), unmap: (hz) => (10 * Math.log10(hz / 700)) / 1.1 },
          }),
          level: param({
            default: 6,
            min: 0,
            max: 10,
            smoothing: 0.02,
            bind: { param: level.gain, map: (l) => knob10(l) * 0.8, unmap: (g) => (g / 0.8) * 10 },
          }),
        },
        cells: {},
        latency: 0,
      }),
      opts,
    );
    this.dist = dist;
    // drive moves two nodes (the pre-gain and the shaper's own drive), which one bound param cannot
    this.effect(() => {
      const d = clamp(this.params.drive.value, 0, 10);
      pre.gain.setTargetAtTime(1 + d * 1.6, ctx.currentTime, 0.004);
      dist.params.distortion.value = 0.25 + d * 0.065;
    });
  }
  override dispose(): void {
    this.dist.dispose();
    super.dispose();
  }
}

// ---- Fuzz: a big pre-gain into the library Distortion with an asymmetric hard-clip curve, DC blocked, volume ---------------
type FuzzParams = { fuzz: SchedulableParam; volume: SchedulableParam };
export class Fuzz extends Effect<FuzzParams> {
  static override readonly type = "Fuzz";
  private readonly dist: Distortion;
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const pre = new GainNode(ctx);
    // distortion 0 is 0 dB of drive in front of the curve: the pre-gain above is the whole drive control
    const dist = new Distortion(ctx, { distortion: 0, curve: fuzzCurve(5, 0.35) });
    const dc = new BiquadFilterNode(ctx, { type: "highpass", frequency: 60, Q: 0.5 });
    const lp = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 5500, Q: 0.5 });
    const vol = new GainNode(ctx);
    pre.connect(dist.input);
    dist.output.connect(dc);
    dc.connect(lp).connect(vol);
    super(
      ctx,
      { input: pre, output: vol },
      ({ param }) => ({
        params: {
          fuzz: param({
            default: 6,
            min: 0,
            max: 10,
            smoothing: 0.02,
            bind: { param: pre.gain, map: (f) => 2 + Math.pow(knob10(f), 1.5) * 78, unmap: (g) => 10 * Math.pow(Math.max(0, g - 2) / 78, 1 / 1.5) },
          }),
          volume: param({
            default: 5,
            min: 0,
            max: 10,
            smoothing: 0.02,
            bind: { param: vol.gain, map: (v) => knob10(v) * 0.7, unmap: (g) => (g / 0.7) * 10 },
          }),
        },
        cells: {},
        latency: 0,
      }),
      opts,
    );
    this.dist = dist;
  }
  override dispose(): void {
    this.dist.dispose();
    super.dispose();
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
        // rate in Hz; depth is the sweep in ms, the knob's unit, over a gain in seconds
        params: {
          rate: param({ default: 1.5, bind: lfo.frequency, min: 0.1, max: 4.1 }),
          depth: param({ default: 3, bind: { param: depth.gain, map: (ms) => ms / 1000, unmap: (s) => s * 1000 }, min: 0, max: 6 }),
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
      else if (name === "depth") p.depth!.value = v;
      else if (name === "mix") fx.params.wet.value = v / 100;
      return;
    case "echo": {
      const e = fx as unknown as FeedbackDelay;
      if (name === "time") e.params.delayTime.value = v / 1000;
      else if (name === "repeats") e.params.feedback.value = v / 100;
      else if (name === "mix") e.params.wet.value = v / 100;
      return;
    }
    case "autowah": {
      const w = fx as unknown as AutoWah;
      // sens 0..10 -> 0..1; range in octaves above the base; release in seconds
      if (name === "sens") w.params.sensitivity.value = knob10(v);
      else if (name === "range") w.params.octaves.value = v;
      else if (name === "release") w.params.release.value = v;
      return;
    }
    case "vibrato": {
      const b = fx as unknown as Vibrato;
      if (name === "rate") b.params.rate.value = v;
      else if (name === "depth") b.params.depth.value = v; // cents
      return;
    }
    case "bitcrusher": {
      const c = fx as unknown as BitCrusher;
      if (name === "bits") c.params.bits.value = v;
      else if (name === "down") c.params.downsample.value = v;
      else if (name === "mix") c.params.wet.value = v / 100;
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

/** The effect with the shell's starting settings, no knobs applied (also the factory `EffectChain.restore` uses). */
export function constructPedal(type: PedalType, ctx: BaseAudioContext): AnyEffect {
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
      // an exact echo: repeats land delayTime apart to the sample (a native loop drifts by 128 samples a pass); each repeat a little darker than the last
      fx = new FeedbackDelay(ctx, { delayTime: 0.393, feedback: 0.34, wet: 0.35, tone: 6000 }) as unknown as AnyEffect;
      break;
    case "reverb":
      fx = new Reverb(ctx, { decay: 2.2, wet: 0.3 }) as unknown as AnyEffect;
      break;
    case "tremolo":
      fx = new Tremolo(ctx) as unknown as AnyEffect;
      break;
    case "autowah":
      // a fast attack and a few hundred ms release (the knob), a resonant band-pass from 280 Hz; fully wet, it replaces the tone
      fx = new AutoWah(ctx, { sensitivity: 0.55, baseFrequency: 280, octaves: 3, attack: 0.008, release: 0.3, Q: 6 }) as unknown as AnyEffect;
      break;
    case "vibrato":
      fx = new Vibrato(ctx, { rate: 5, depth: 30 }) as unknown as AnyEffect;
      break;
    case "bitcrusher":
      fx = new BitCrusher(ctx, { bits: 8, downsample: 4, wet: 0.7 }) as unknown as AnyEffect;
      break;
  }
  return fx;
}

export async function createPedal(type: PedalType, ctx: BaseAudioContext, knobs: Knobs): Promise<AnyEffect> {
  const fx = constructPedal(type, ctx);
  for (const [name, value] of Object.entries(knobs)) applyKnob(type, fx, name, value);
  await fx.ready;
  return fx;
}
