import type { Param, SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { fanout } from "./internal/fanout";
import { SMOOTHING } from "./internal/smoothing";
import { Lfo } from "./internal/lfo";

export interface PhaserOptions extends EffectOptions {
  /** LFO rate, Hz. Default 0.5. */
  frequency?: number;
  /** Sweep range above `baseFrequency`, in octaves. Default 3. */
  octaves?: number;
  /** Bottom of the sweep range, Hz. Default 350. */
  baseFrequency?: number;
  /** Allpass Q, shared by every stage. Default 10. */
  Q?: number;
  /** Fraction of the notched mix fed back after a nominal 5 ms. Default 0. */
  feedback?: number;
  /** Allpass stages per channel. Default 10. */
  stages?: number;
}

/**
 * `params.frequency` and `params.Q` writes smooth over 10 ms automatically; scheduled ramps stay exact.
 * The wet arm sums the input with the phased signal at equal gain, which is what produces the
 * notches; `wet` blends between the dry input and that phased mix.
 */
export class Phaser extends Effect<{
  /** Regeneration before the wet/dry blend, capped at the node to 0..0.75. Zero disables the return. */
  feedback: SchedulableParam;
  /** LFO rate in Hz, 0..20. */
  frequency: SchedulableParam;
  /** Allpass Q shared by every stage, 0.1..100. */
  Q: SchedulableParam;
  /** Sweep range above `baseFrequency`, in octaves, 0..10. A NaN or infinite value, or one that makes the sweep overflow, is refused and the param keeps its value. */
  octaves: Param<number>;
  /** Bottom of the sweep, Hz, 20..10000. A NaN or infinite value, or one that makes the sweep overflow, is refused and the param keeps its value. */
  baseFrequency: Param<number>;
}> {
  static override readonly type: string = "Phaser";
  constructor(ctx: BaseAudioContext, opts: PhaserOptions = {}) {
    const stages = opts.stages ?? 10;
    const base = opts.baseFrequency ?? 350;
    const octaves = opts.octaves ?? 3;
    super(
      ctx,
      ({ param, own }) => {
        const entry = own(new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit" }));
        const splitter = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
        const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
        const sum = new GainNode(ctx);
        const dryTap = new GainNode(ctx, { gain: 0.5 });
        const wetTap = new GainNode(ctx, { gain: 0.5 });
        entry.connect(splitter);
        entry.connect(dryTap);
        dryTap.connect(sum);
        merger.connect(wetTap);
        wetTap.connect(sum);
        // Keep the return inside the wet arm. The dry path must never recirculate.
        const delay = own(new DelayNode(ctx, { delayTime: 0.005, maxDelayTime: 0.1 }));
        const feedback = own(new GainNode(ctx, { gain: 0 }));
        sum.connect(delay).connect(feedback).connect(entry);
        const all: BiquadFilterNode[] = [];
        for (let ch = 0; ch < 2; ch++) {
          const chain = Array.from({ length: stages }, () => new BiquadFilterNode(ctx, { type: "allpass" }));
          for (let i = 1; i < chain.length; i++) chain[i - 1]!.connect(chain[i]!);
          splitter.connect(chain[0]!, ch);
          chain[chain.length - 1]!.connect(merger, 0, ch);
          all.push(...chain);
        }
        const lfo = own(new Lfo(ctx, { shape: "sine", frequency: opts.frequency ?? 0.5, min: base, max: base * 2 ** octaves }));
        for (const f of all) lfo.connect(f.frequency);
        const q = own(
          fanout(
            ctx,
            opts.Q ?? 10,
            all.map((f) => f.Q),
          ),
        );

        let currentBase = base;
        let currentOctaves = octaves;
        const retune = () => lfo.setRange(currentBase, currentBase * 2 ** currentOctaves);
        lfo.start();
        return {
          input: entry,
          output: sum,
          params: {
            feedback: param({
              default: opts.feedback ?? 0,
              min: 0,
              max: 0.75,
              smoothing: SMOOTHING,
              bind: { param: feedback.gain, map: (value: number) => Math.min(0.75, Math.max(0, value)), unmap: (value: number) => value },
            }),
            frequency: param({ default: opts.frequency ?? 0.5, bind: lfo.frequency, min: 0, max: 20, smoothing: SMOOTHING }),
            Q: param({ default: opts.Q ?? 10, bind: q.offset, min: 0.1, max: 100, smoothing: SMOOTHING }),
            octaves: param<number>({
              default: octaves,
              min: 0,
              max: 10,
              validate: (v) => {
                if (!Number.isFinite(v) || !Number.isFinite(currentBase * 2 ** v))
                  throw new RangeError(`Phaser needs octaves that give a finite sweep, got ${v}.`);
              },
              bind: {
                set: (v) => {
                  currentOctaves = v;
                  retune();
                },
              },
            }),
            baseFrequency: param<number>({
              default: base,
              min: 20,
              max: 10000,
              validate: (v) => {
                if (!Number.isFinite(v) || !Number.isFinite(v * 2 ** currentOctaves))
                  throw new RangeError(`Phaser needs a baseFrequency that gives a finite sweep, got ${v}.`);
              },
              bind: {
                set: (v) => {
                  currentBase = v;
                  retune();
                },
              },
            }),
          },
          latency: 0,
        };
      },
      opts,
    );
  }
}
