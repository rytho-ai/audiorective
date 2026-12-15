import type { Param } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { GranularShifter } from "./pitch/GranularShifter";
import { StretchShifter } from "./pitch/StretchShifter";

export type PitchShiftEngine = "granular" | "stretch";

export interface StretchOptions {
  /** Optional Signalsmith tonal-frequency limit in hertz; omitted to use the engine default. */
  tonalityHz?: number;
  /** Optional formant preservation; omitted to use the Signalsmith default. */
  formantCompensation?: boolean;
  /** Optional formant shift in semitones; omitted to use the Signalsmith default. */
  formantSemitones?: number;
  /** Optional Signalsmith processing block duration in milliseconds, matching its native configuration. A smaller block lowers latency and costs quality; a larger one (roughly 40 to 120 ms is the useful range) gets closer to offline quality. The shift lands only within a fraction of the `1 / blockMs` analysis bin, and the error shrinks with a longer block: 40 ms is enough for a few tens of cents, a held, nearly pure tone needs 80 ms, and each extra block ms is the same extra ms of delay in a live monitor. The latency in samples is read back once the node starts. */
  blockMs?: number;
}

export interface PitchShiftOptions extends EffectOptions {
  /** Shift in semitones. Default 0. */
  pitch?: number;
  /**
   * `"granular"` (default): two delay lines swept by out-of-phase sawtooth LFOs and crossfaded; native nodes, no worklet, works everywhere including `OfflineAudioContext` with no setup, and `cells.status` is `"ready"` at once.
   * `"stretch"`: Signalsmith Stretch, a polyphonic WASM AudioWorklet with formant handling; it needs the optional peer dependency `signalsmith-stretch` (`npm i signalsmith-stretch`), loaded lazily when the engine is created,
   * so the other effects and the granular engine never touch it. If it cannot be loaded, `ready` rejects with an install hint and `cells.status` becomes `"error"`.
   */
  engine?: PitchShiftEngine;
  /**
   * Grain size for the granular engine, seconds. Default 0.1. Latency is half of it in samples, fixed for the processor's lifetime (50 ms by default). A short window (about 0.02 s or less) keeps latency low for chains that must stay tight against a beat,
   * at the cost of an audible warble. The two grains are always `windowSize / 2` apart and are not pitch-synchronous, so a small shift is a slow crossfade between two copies of the input, which can sound as a doubling on a voice.
   */
  windowSize?: number;
  /** Optional Signalsmith configuration; used only by the stretch engine. */
  stretch?: StretchOptions;
}

/**
 * Pitch shifter with two interchangeable engines behind one param, `pitch`. The `"stretch"` engine loads asynchronously; until ready only the `1 − wet` dry share passes (`wet: 1` is silent).
 * The granular engine's one signed sweep rate, `(1 - 2^(pitch/12)) / windowSize` cycles a second, drives both sweeps and the crossfade, so steps and glides of `pitch.value`, also across 0, do not click;
 * the realised shift is within 5 cents of `pitch` (tested). Setting `pitch` back to exactly 0 stops the sweep wherever it is, so the output stays that mix of two taps instead of a clean delay (a fresh `PitchShift` at 0 is the clean delay);
 * move `pitch` off 0 by a few cents, or use the stretch engine, when a held 0 must be transparent.
 * The stretch engine reads its latency back from the node in samples once it starts, so `latency` is a live `Param<number>` and the graph re-solves compensation when it changes; `stretch.blockMs` trades latency for quality (see the Stretch accuracy section of the effects guide).
 */
export class PitchShift extends Effect<{
  /**
   * Shift in semitones, -24..24. A plain `Param<number>`, not a `SchedulableParam`: the stretch engine applies it through an asynchronous worklet message and the granular engine retunes its sweep rate from the main thread,
   * so neither can follow a sample-accurate ramp. Set `pitch.value` from the main thread; `setValueAtTime` and ramps do not exist on it. A NaN or infinite value is refused with a `RangeError` and the param keeps its value.
   */
  pitch: Param<number>;
}> {
  static override readonly type: string = "PitchShift";
  /** The pitch engine chosen at construction: `"granular"` (default) or `"stretch"`; it cannot change afterwards. */
  readonly engine: PitchShiftEngine;
  private readonly core: GranularShifter | StretchShifter;

  constructor(ctx: BaseAudioContext, opts: PitchShiftOptions = {}) {
    const engine = opts.engine ?? "granular";
    const core =
      engine === "stretch"
        ? new StretchShifter(ctx, opts.pitch ?? 0, opts.stretch)
        : new GranularShifter(ctx, { pitch: opts.pitch ?? 0, windowSize: opts.windowSize });
    super(
      ctx,
      { input: core, output: core, loading: engine === "stretch" },
      ({ param }) => ({
        params: {
          pitch: param<number>({
            default: opts.pitch ?? 0,
            min: -24,
            max: 24,
            validate: (v) => {
              if (!Number.isFinite(2 ** (v / 12))) throw new RangeError(`PitchShift needs a finite pitch in semitones, got ${v}.`);
            },
            bind: { set: (v) => core.setPitch(v) },
          }),
        },
        cells: {},
      }),
      opts,
    );
    this.engine = engine;
    if (core instanceof StretchShifter) this.track(core.ready);
    this.core = core;
  }

  override dispose(): void {
    this.core.dispose();
    super.dispose();
  }
}
