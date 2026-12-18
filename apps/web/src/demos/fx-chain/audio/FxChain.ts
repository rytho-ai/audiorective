import { AudioProcessor, BufferPlayer, Sampler, type Cell, type GraphHandle } from "@audiorective/core";
import {
  AutoWah,
  BitCrusher,
  Channel,
  Compressor,
  Convolver,
  Distortion,
  Equalizer,
  FeedbackDelay,
  Filter,
  FrequencyShifter,
  Limiter,
  Phaser,
  PingPongDelay,
  PitchShift,
  SendBus,
  Vibrato,
  type PitchShiftEngine,
  type Send,
} from "@audiorective/effects";
import type { DrumKit, DrumVoiceId } from "../../sequencer/audio/drumKit";
import { makeImpulseResponse } from "./impulseResponse";
export { makeImpulseResponse };

export type InsertKey =
  | "pitchShift"
  | "filter"
  | "equalizer"
  | "frequencyShifter"
  | "distortion"
  | "bitCrusher"
  | "autoWah"
  | "vibrato"
  | "phaser"
  | "feedbackDelay";
/** The order the inserts start in; the pedalboard can rebuild the chain in any other. */
export const DEFAULT_ORDER: readonly InsertKey[] = [
  "pitchShift",
  "filter",
  "equalizer",
  "frequencyShifter",
  "distortion",
  "bitCrusher",
  "autoWah",
  "vibrato",
  "phaser",
  "feedbackDelay",
];
export type SendKey = "delay" | "reverb";
export interface FxChainOptions {
  loop?: AudioBuffer | null;
  kit: DrumKit;
  pitchEngine?: PitchShiftEngine;
  /** Insert order, first to last; every insert exactly once. Defaults to DEFAULT_ORDER. */
  order?: readonly InsertKey[];
}

/**
 * Headless FX-chain processor: every pad and the loop deck feed one insert
 * chain (ten effects, in `order`) into a compressor and limiter, plus two sends
 * (delay, reverb) that rejoin before the compressor. Every insert starts at wet 0. Shared by the live demo and the offline export — no DOM.
 */
export class FxChain extends AudioProcessor<{}, { isReady: Cell<boolean> }> {
  readonly channel: Channel;
  readonly bus: SendBus;
  readonly inserts: {
    pitchShift: PitchShift;
    filter: Filter;
    equalizer: Equalizer;
    frequencyShifter: FrequencyShifter;
    distortion: Distortion;
    bitCrusher: BitCrusher;
    autoWah: AutoWah;
    vibrato: Vibrato;
    phaser: Phaser;
    feedbackDelay: FeedbackDelay;
  };
  readonly order: readonly InsertKey[];
  /** Low-pass on the reverb return: the reverb pedal's tone knob. */
  readonly reverbTone: Filter;
  readonly sends: { delay: { effect: PingPongDelay; send: Send }; reverb: { effect: Convolver; send: Send } };
  readonly compressor: Compressor;
  readonly limiter: Limiter;
  readonly deck: BufferPlayer;
  readonly pads: Record<DrumVoiceId, Sampler>;
  readonly graph: GraphHandle;
  readonly ready: Promise<void>;
  private readonly out: GainNode;

  constructor(ctx: BaseAudioContext, opts: FxChainOptions) {
    const out = new GainNode(ctx);
    super(ctx, ({ cell }) => ({ params: {}, cells: { isReady: cell(false) } }));
    this.out = out;

    this.channel = new Channel(ctx);
    this.bus = new SendBus(ctx);
    this.bus.define("delay");
    this.bus.define("reverb");
    this.inserts = {
      pitchShift: new PitchShift(ctx, { engine: opts.pitchEngine ?? "granular", windowSize: 0.03, stretch: { blockMs: 40 }, wet: 0 }),
      filter: new Filter(ctx, { frequency: 6000, Q: 3, type: "lowpass", rolloff: -24, wet: 0 }),
      equalizer: new Equalizer(ctx, {
        bands: [
          { frequency: 120, gain: 0, q: 1 },
          { frequency: 1200, gain: 9, q: 1.5 },
          { frequency: 6000, gain: 0, q: 1 },
        ],
        wet: 0,
      }),
      frequencyShifter: new FrequencyShifter(ctx, { wet: 0 }),
      distortion: new Distortion(ctx, { distortion: 0.5, wet: 0 }),
      bitCrusher: new BitCrusher(ctx, { bits: 6, downsample: 6, wet: 0 }),
      autoWah: new AutoWah(ctx, { baseFrequency: 300, octaves: 4, sensitivity: 0.6, wet: 0 }),
      vibrato: new Vibrato(ctx, { rate: 5, depth: 40, wet: 0 }),
      phaser: new Phaser(ctx, { frequency: 0.5, baseFrequency: 100, octaves: 3, wet: 0 }),
      feedbackDelay: new FeedbackDelay(ctx, { delayTime: 0.25, feedback: 0.45, tone: 5000, wet: 0 }),
    };
    const order = opts.order ?? DEFAULT_ORDER;
    if (order.length !== DEFAULT_ORDER.length || new Set(order).size !== order.length || order.some((k) => !(k in this.inserts)))
      throw new Error("FxChain: order must list every insert exactly once");
    this.order = order;
    this.reverbTone = new Filter(ctx, { frequency: 9000, type: "lowpass", rolloff: -12 });
    const delay = new PingPongDelay(ctx, { delayTime: 0.375, feedback: 0.35 });
    const reverb = new Convolver(ctx, { buffer: makeImpulseResponse(ctx) });
    this.sends = {
      delay: { effect: delay, send: this.channel.send(this.bus, "delay", 0) },
      reverb: { effect: reverb, send: this.channel.send(this.bus, "reverb", 0) },
    };
    this.compressor = new Compressor(ctx, { threshold: -18, ratio: 3, wet: 0 });
    this.limiter = new Limiter(ctx, { threshold: -1 });
    this.deck = new BufferPlayer(ctx, { loop: true, buffer: opts.loop ?? undefined });
    // offline export schedules a whole bar up front: the default polyphony of 32 keeps voices from stealing each other
    this.pads = {
      kick: new Sampler(ctx, { sound: opts.kit.kick }),
      snare: new Sampler(ctx, { sound: opts.kit.snare }),
      hat: new Sampler(ctx, { sound: opts.kit.hat }),
      clap: new Sampler(ctx, { sound: opts.kit.clap }),
    };

    const chain = order.map((k) => this.inserts[k]);
    this.graph = this.defineGraph(
      () => [
        [this.deck, this.channel],
        [this.pads.kick, this.channel],
        [this.pads.snare, this.channel],
        [this.pads.hat, this.channel],
        [this.pads.clap, this.channel],
        [this.channel, chain[0]!],
        ...chain.slice(1).map((fx, i) => [chain[i]!, fx] as const),
        [chain[chain.length - 1]!, this.compressor],
        [this.bus.receive("delay"), delay],
        [delay, this.compressor],
        [this.bus.receive("reverb"), reverb],
        [reverb, this.reverbTone],
        [this.reverbTone, this.compressor],
        [this.compressor, this.limiter],
        [this.limiter, out],
      ],
      { compensate: true },
    );

    this.ready = Promise.all([...Object.values(this.inserts).map((fx) => fx.ready), this.compressor.ready, this.limiter.ready, reverb.ready]).then(
      () => {
        this.cells.isReady.value = true;
      },
    );
  }

  get output(): GainNode {
    return this.out;
  }

  play(when = this.context.currentTime): void {
    this.deck.start(when);
  }
  stop(): void {
    this.deck.stop();
  }
  hit(pad: DrumVoiceId, when?: number): void {
    this.pads[pad].trigger({ when });
  }

  /** Kick on 1 and 3, snare on 2 and 4, hats on every 8th — the export pattern. */
  scheduleBars(bars: number, bpm: number, from = 0): void {
    const beat = 60 / bpm;
    for (let bar = 0; bar < bars; bar++) {
      const t0 = from + bar * 4 * beat;
      this.hit("kick", t0);
      this.hit("kick", t0 + 2 * beat);
      this.hit("snare", t0 + beat);
      this.hit("snare", t0 + 3 * beat);
      for (let e = 0; e < 8; e++) this.hit("hat", t0 + (e * beat) / 2);
    }
  }

  override dispose(): void {
    this.deck.dispose();
    for (const p of Object.values(this.pads)) p.dispose();
    for (const fx of Object.values(this.inserts)) fx.dispose();
    this.sends.delay.effect.dispose();
    this.sends.reverb.effect.dispose();
    this.reverbTone.dispose();
    this.compressor.dispose();
    this.limiter.dispose();
    this.channel.dispose();
    this.bus.dispose();
    this.out.disconnect();
    super.dispose();
  }
}
