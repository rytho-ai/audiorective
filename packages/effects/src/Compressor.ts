import type { Param, ReadonlyCell, SchedulableParam } from "@audiorective/core";
import { DynamicsCore } from "./dynamics/DynamicsCore";
import { Effect, type EffectOptions } from "./Effect";

export interface CompressorOptions extends EffectOptions {
  /** dBFS above which gain reduction starts. Default -24. */
  threshold?: number;
  /** Input:output slope above the threshold. Default 4. */
  ratio?: number;
  /** Soft-knee width, dB. Default 6. */
  knee?: number;
  /** Seconds to reach the reduction. Default 0.003. */
  attack?: number;
  /** Seconds to let go of the reduction. Default 0.25. */
  release?: number;
  /** Output gain after compression, dB. Default 0. */
  makeup?: number;
  /** Detector lookahead, seconds; the effect declares it as latency. Default 0. */
  lookAhead?: number;
  /** Detect from the `keyInputs.sidechain` signal instead of the audio. Default false. */
  external?: boolean;
}

type P = {
  threshold: SchedulableParam;
  ratio: SchedulableParam;
  knee: SchedulableParam;
  attack: SchedulableParam;
  release: SchedulableParam;
  /** Output gain in dB; writes smooth over 10 ms automatically. */
  makeup: SchedulableParam;
  /** Where the detector listens: `false` (default) to the audio itself, `true` to the signal connected to `keyInputs.sidechain`. The gain it works out always applies to the audio. */
  external: Param<boolean>;
};

/**
 * Feedforward compressor. With `params.external` on, the detector follows the signal connected to `keyInputs.sidechain` (an external key: a kick that pumps a pad) instead of the audio;
 * the key never reaches the output, and with `external` off (the default) the key input is ignored and the sound is the plain compressor's. The worklet loads asynchronously; only the `1 − wet` dry share passes until ready (`wet: 1` is silent). `cells.reduction` is the live gain reduction in dB (<= 0).
 * It shares its gain computer and detector with `Limiter`: a feedforward gain-reduction curve with a windowed peak detector that looks `lookAhead` seconds ahead. They run in an AudioWorklet, not the browser's `DynamicsCompressorNode`, so the knee shape, lookahead and detector are the same in offline renders.
 * `lookAhead` is fixed at construction (it sets the worklet's buffer size) and is declared as latency. The detector runs sample by sample, so the output gain on a steady sine settles close to what a static gain-computer formula predicts, with a slight ripple.
 * Params are bound to placeholders until `ready` resolves: await `ready` before `setValueAtTime` or ramps (automation scheduled earlier is not carried over; plain `.value` writes are). If the context has no `audioWorklet`, `ready` rejects and `cells.status` becomes `"error"`; the rejection is handled internally, so only callers that await `ready` see it.
 */
export class Compressor extends Effect<P, { reduction: ReadonlyCell<number> }> {
  static override readonly type: string = "Compressor";
  private readonly core: DynamicsCore;

  constructor(ctx: BaseAudioContext, opts: CompressorOptions = {}) {
    const core = new DynamicsCore(ctx, {
      threshold: opts.threshold ?? -24,
      ratio: opts.ratio ?? 4,
      knee: opts.knee ?? 6,
      attack: opts.attack ?? 0.003,
      release: opts.release ?? 0.25,
      makeup: opts.makeup ?? 0,
      lookahead: opts.lookAhead ?? 0,
      external: opts.external ?? false,
    });
    super(
      ctx,
      { input: core, output: core, loading: true },
      ({ param }) => ({
        params: { ...core.params, external: param<boolean>({ default: opts.external ?? false }) },
        cells: { reduction: core.cells.reduction },
      }),
      opts,
    );
    this.track(core.ready);
    this.core = core;
    this.declareKeyInputs({ sidechain: core.key });
    this.effect(() => core.setExternal(this.params.external.value));
  }

  override dispose(): void {
    this.core.dispose();
    super.dispose();
  }
}
