import {
  AudioProcessor,
  batch,
  cell,
  readonlyCell,
  untracked,
  type BuildHelpers,
  type BuildResult,
  type Cell,
  type Param,
  type ReadonlyCell,
  type SchedulableParam,
} from "@audiorective/core";
import { fadeTo, SMOOTHING } from "./internal/smoothing";

// Registry constraints mirror core's (invariant Param<T>/Cell<T> need `any`).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ParamRegistry = Record<string, Param<any>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CellRegistry = Record<string, import("@audiorective/core").Cell<any> | import("@audiorective/core").ReadonlyCell<any>>;

/** `"loading"` until the effect can process audio (an impulse response, worklet or wasm engine still arriving), `"error"` when that failed. */
export type EffectStatus = "loading" | "ready" | "error";

export interface WetArm {
  /** Entry point of the wet signal path; must share the effect's audio context. An `AudioWorkletNode` may be the entry directly: the effect puts a gain in front of it, because a bare worklet cannot be a graph endpoint. */
  input: AudioNode | AudioProcessor;
  /** Exit point of the wet signal path; mixed with the dry share. An `AudioWorkletNode` may be the exit directly: the effect puts a gain behind it. One node can be both `input` and `output`. */
  output: AudioNode | AudioProcessor;
  /** Start in `"loading"` with the wet arm muted until `track()` resolves. Default false. */
  loading?: boolean;
}

export interface EffectOptions {
  /** Initial wet mix 0..1. Defaults to 1 unless the effect specifies a different mix. */
  wet?: number;
  /** Start bypassed. Default false. */
  bypass?: boolean;
}

/** Anything with a `dispose()`: an `AudioProcessor`, or a helper class that owns nodes. */
export interface Disposer {
  dispose(): void;
}

/**
 * What a build callback that creates its own nodes returns: the usual `params`, `cells` and `latency` plus the wet arm (`input`, `output`, `loading`).
 * A declared `latency` (a number of samples or a `Param<number>`) also delays the dry path by what the wet arm's own processor does not already account for
 * (the declared value minus that processor's `latency`; nothing for a declared `0`), so bypass and a partial `wet` stay aligned with the wet arm even when it is plain Web Audio nodes.
 * Without a declared `latency`, the effect's latency derives from an `AudioProcessor` wet arm.
 * An arm that loads asynchronously returns `loading: true` and calls `this.track(promise)` once after `super()`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type EffectBuildResult<P extends ParamRegistry = {}, C extends CellRegistry = {}> = BuildResult<P, C> & WetArm;

/** The build helpers of `AudioProcessor` plus `own`, so the callback can create nodes itself. */
export interface EffectBuildHelpers extends BuildHelpers {
  /**
   * Hands a node (or anything with a `dispose()`, such as an `AudioProcessor`) to the effect and returns it. `dispose()` then stops it when it is a source (oscillator, constant or buffer source),
   * tells an `AudioWorkletNode`'s processor to stop (`{ dispose: true }` on its port, like `worklet`), calls `dispose()` on a processor or helper, and disconnects everything it owns.
   * Create every node you wire into the wet arm through `own`; nodes made with `worklet` are already owned.
   */
  own<T extends AudioNode | Disposer>(node: T): T;
}

type EffectParams<P> = P & {
  /** Linear wet/dry mix 0..1. Defaults to 1 unless overridden by the effect. Writes smooth over 10 ms, scheduled ramps stay exact. */
  wet: SchedulableParam;
  /** Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false. */
  bypass: Param<boolean>;
};
type EffectCells<C> = C & {
  /** `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing. */
  status: ReadonlyCell<EffectStatus>;
  /** The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`. */
  error: ReadonlyCell<Error | null>;
};

/** Time constant of the bypass/ready gate, seconds: about 15 ms to settle. */
const GATE = 0.003;

/** Longest dry-path delay, seconds, for a declared latency that is a `Param` (its value may grow later; larger values clamp). */
const DRY_DELAY_MAX = 1;

/** Stops, disconnects and releases one node an effect owns; every step tolerates a node that is already stopped or gone. */
function releaseOwned(node: AudioNode | Disposer): void {
  if ("dispose" in node) {
    node.dispose();
    return;
  }
  if ("stop" in node && typeof node.stop === "function") {
    try {
      (node as AudioScheduledSourceNode).stop();
    } catch {
      /* never started, or already stopped */
    }
  }
  if (typeof AudioWorkletNode !== "undefined" && node instanceof AudioWorkletNode) {
    node.port.onmessage = null;
    node.port.postMessage({ dispose: true });
    node.port.close();
  }
  try {
    node.disconnect();
  } catch {
    /* already disconnected */
  }
}

const detachedInitializers = new WeakMap<object, () => void>();

/** @internal Initialize a detached snapshot without turning its saved bypass into a live fade. */
export function initializeEffectSnapshot(effect: object): void {
  untracked(() => detachedInitializers.get(effect)?.());
}

/**
 * Base for every effect: stable `input`/`output` gains and a linear wet/dry
 * crossfade. `wet` is one automation signal that drives the wet gain directly
 * and the dry gain as `1 − wet`, so ramps land sample-accurately on both arms.
 * `params.bypass` fades the effect out of the sound without a click and keeps its settings;
 * while `cells.status` is not `"ready"` only the wet arm is muted: dry stays at `1 − wet`,
 * so a fully wet return stays silent. Bypass always passes the full dry signal.
 * Wet writes smooth over 10 ms automatically (`smoothing = 0.01`); scheduled ramps stay exact.
 * The graph is compensated, so a latent wet arm delays the dry arm to match and
 * the effect's own latency (when not declared) derives to the wet arm's.
 * Continuous controls are `SchedulableParam`s; controls that must rebuild a node (a WaveShaper curve, a filter type) are plain `Param`s.
 * A live effect takes a `BaseAudioContext`, so the same code runs live or through `renderOffline`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export abstract class Effect<P extends ParamRegistry = {}, C extends CellRegistry = {}> extends AudioProcessor<EffectParams<P>, EffectCells<C>> {
  /** Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name. */
  static readonly type: string | undefined = undefined;

  private readonly _input: GainNode;
  private readonly _output: GainNode;
  private readonly _sources: ConstantSourceNode[];
  private readonly _mixControl: { dry: readonly AudioNode[]; wet: AudioNode; wetValue: AudioParam; enabled: AudioParam };
  private readonly _mixCleanups: Array<() => void> = [];
  private readonly _owned: Array<AudioNode | Disposer>;
  private readonly _dryDelay: DelayNode | undefined;
  private readonly _status: Cell<EffectStatus>;
  private readonly _error: Cell<Error | null>;
  private _keys: Readonly<Record<string, AudioNode>> = Object.freeze({});
  private _ready: Promise<void> = Promise.resolve();
  private _resolveReady: (() => void) | undefined;
  private _token = 0;
  private _gone = false;

  /**
   * Preferred form: the callback creates the wet arm's nodes (through `own`, so `dispose()` stops and disconnects them) and returns the arm with the params.
   * `this` does not exist yet inside it; node-valued fields go on `this` after `super()` returns, or stay in closures.
   */
  protected constructor(ctx: BaseAudioContext, build: (h: EffectBuildHelpers) => EffectBuildResult<P, C>, opts?: EffectOptions);
  /** Earlier form, still supported: the wet arm's nodes are locals built before `super()` and `dispose()` is the subclass's job. */
  protected constructor(
    ctx: BaseAudioContext,
    arm: WetArm,
    build: (h: BuildHelpers) => { params: P; cells: C; latency?: number | Param<number> },
    opts?: EffectOptions,
  );
  protected constructor(
    ctx: BaseAudioContext,
    first: WetArm | ((h: EffectBuildHelpers) => EffectBuildResult<P, C>),
    second?: ((h: BuildHelpers) => { params: P; cells: C; latency?: number | Param<number> }) | EffectOptions,
    third?: EffectOptions,
  ) {
    const owning = typeof first === "function";
    const opts: EffectOptions = (owning ? (second as EffectOptions | undefined) : third) ?? {};
    let arm: WetArm | undefined = owning ? undefined : first;
    const owned: Array<AudioNode | Disposer> = [];
    const input = new GainNode(ctx);
    const output = new GainNode(ctx);
    const dry = new GainNode(ctx, { gain: 0 }); // driven by 1 − wet·enabled
    const wetGain = new GainNode(ctx, { gain: 0 }); // driven by wet·enabled·ready
    const one = new ConstantSourceNode(ctx, { offset: 1 });
    const negate = new GainNode(ctx, { gain: -1 });
    const wetSignal = new ConstantSourceNode(ctx, { offset: opts.wet ?? 1 });
    const enabled = new ConstantSourceNode(ctx, { offset: opts.bypass ? 0 : 1 });
    const ready = new ConstantSourceNode(ctx, { offset: arm?.loading ? 0 : 1 });
    const wetScaled = new GainNode(ctx, { gain: 0 });
    const wetReady = new GainNode(ctx, { gain: 0 });
    one.start();
    wetSignal.start();
    enabled.start();
    ready.start();
    let declared: number | Param<number> | undefined;
    const status = cell<EffectStatus>(arm?.loading ? "loading" : "ready");
    const error = cell<Error | null>(null);

    super(ctx, (h) => {
      const built = owning
        ? first({
            ...h,
            own: <T extends AudioNode | Disposer>(node: T): T => {
              owned.push(node);
              return node;
            },
          })
        : (second as (h: BuildHelpers) => { params: P; cells: C; latency?: number | Param<number> })(h);
      if (owning) {
        const made = built as EffectBuildResult<P, C>;
        arm = { input: made.input, output: made.output, loading: made.loading ?? false };
      }
      declared = (built as { latency?: number | Param<number> }).latency;
      const wet = h.param({ default: opts.wet ?? 1, bind: wetSignal.offset, min: 0, max: 1, smoothing: SMOOTHING });
      const bypass = h.param<boolean>({ default: opts.bypass ?? false });
      const result: { params: EffectParams<P>; cells: EffectCells<C>; latency?: number | Param<number> } = {
        params: { ...(built.params ?? {}), wet, bypass } as EffectParams<P>,
        cells: { ...(built.cells ?? {}), status: readonlyCell(status), error: readonlyCell(error) } as EffectCells<C>,
      };
      if (declared !== undefined) result.latency = declared;
      return result as unknown as BuildResult<EffectParams<P>, EffectCells<C>>;
    });

    const wetArm = arm as WetArm;
    if (owning && wetArm.loading) {
      ready.offset.value = 0;
      status.value = "loading";
    }
    this._owned = owned;
    const armProcessor = wetArm.output instanceof AudioProcessor ? wetArm.output : undefined;
    // A bare AudioWorkletNode cannot be a graph endpoint (its latency is unknowable): meet it through a gain on each side.
    const worklet = (n: AudioNode | AudioProcessor) => typeof AudioWorkletNode !== "undefined" && n instanceof AudioWorkletNode;
    let armIn: AudioNode | AudioProcessor = wetArm.input;
    let armOut: AudioNode | AudioProcessor = wetArm.output;
    if (worklet(armIn)) {
      const gate = new GainNode(ctx);
      gate.connect(armIn as AudioNode);
      this._owned.push(gate);
      armIn = gate;
    }
    if (worklet(armOut)) {
      const gate = new GainNode(ctx);
      (armOut as AudioNode).connect(gate);
      this._owned.push(gate);
      armOut = gate;
    }
    const arm2 = { input: armIn, output: armOut, loading: wetArm.loading };

    this._input = input;
    this._output = output;
    this._status = status;
    this._error = error;
    if (wetArm.loading) this.setReady(false);

    // `arm.input` may be an AudioProcessor; as a sink it must resolve to a concrete
    // node here (the processor itself still appears as the `arm.output` source below,
    // so its latency still flows into the graph).
    const armInput = arm2.input instanceof AudioProcessor ? arm2.input.input : arm2.input;
    if (!armInput) throw new Error("Effect: wet arm's input processor has no input node");

    // A declared latency the graph cannot see (a bare-node wet arm) must still reach the dry arm,
    // or bypass and partial wet would sound earlier than the wet arm. Delay dry by what the arm lacks.
    const armLatency = () => armProcessor?.latency.value ?? 0;
    const missing = () => (declared === undefined ? 0 : Math.max(0, (typeof declared === "number" ? declared : declared.value) - armLatency()));
    let dryDelay: DelayNode | undefined;
    if (declared !== undefined && (typeof declared !== "number" || missing() > 0)) {
      const max = typeof declared === "number" ? declared / ctx.sampleRate : DRY_DELAY_MAX;
      dryDelay = new DelayNode(ctx, { delayTime: Math.min(missing() / ctx.sampleRate, max), maxDelayTime: Math.max(max, 1 / ctx.sampleRate) });
      const delay = dryDelay;
      if (typeof declared !== "number" || armProcessor) {
        this.effect(() => {
          delay.delayTime.value = Math.min(missing() / ctx.sampleRate, max);
        });
      }
    }
    this._dryDelay = dryDelay;
    const dryEdges: ReadonlyArray<readonly [AudioNode, AudioNode]> = dryDelay
      ? [
          [input, dryDelay],
          [dryDelay, dry],
        ]
      : [[input, dry]];

    this.defineGraph(
      () => [
        ...dryEdges,
        [dry, output],
        [input, armInput],
        [arm2.output, wetGain],
        [wetGain, output],
        [wetSignal, wetScaled],
        [enabled, wetScaled.gain],
        [wetScaled, wetReady],
        [ready, wetReady.gain],
        [wetReady, wetGain.gain],
        [wetScaled, negate],
        [negate, dry.gain],
        [one, dry.gain],
      ],
      { compensate: true },
    );

    this.effect(() => {
      fadeTo(ctx, enabled.offset, this.params.bypass.value ? 0 : 1, GATE);
    });
    this.effect(() => fadeTo(ctx, ready.offset, status.value === "ready" ? 1 : 0, GATE));

    this._sources = [one, wetSignal, enabled, ready];
    this._mixControl = { dry: [one, negate], wet: wetReady, wetValue: wetSignal.offset, enabled: enabled.offset };
    detachedInitializers.set(this, () => {
      const now = ctx.currentTime;
      enabled.offset.cancelScheduledValues(now);
      enabled.offset.setValueAtTime(this.params.bypass.value ? 0 : 1, now);
    });
  }

  /** Internal audio-rate mix coefficients for a subclass's applied-gain meter; these are the same signals that drive the audible mix. */
  protected connectMixControls(dry: AudioNode, wet: AudioNode): void {
    const wires = [...this._mixControl.dry.map((source) => ({ source, destination: dry })), { source: this._mixControl.wet, destination: wet }];
    for (const { source, destination } of wires) source.connect(destination);
    this._mixCleanups.push(() => {
      for (const { source, destination } of wires) source.disconnect(destination);
    });
  }

  /** The native dry coefficient while no processing engine can report a meter yet. */
  protected get dryMixValue(): number {
    return Math.max(0, 1 - this._mixControl.wetValue.value * this._mixControl.enabled.value);
  }

  override get input(): GainNode {
    return this._input;
  }

  get output(): GainNode {
    return this._output;
  }

  /**
   * The extra audio inputs this effect takes besides its main `input`, by name: a signal that steers the effect without passing through it (a ducker's `sidechain`, a compressor's key).
   * A host that routes one track's signal to another effect's key connects to the node named here. Empty for an effect with none.
   */
  get keyInputs(): Readonly<Record<string, AudioNode>> {
    return this._keys;
  }

  /** Names the extra audio inputs (`keyInputs`); a subclass calls it once after `super()`. */
  protected declareKeyInputs(keys: Readonly<Record<string, AudioNode>>): void {
    this._keys = Object.freeze({ ...keys });
  }

  /** Resolves once `cells.status` is `"ready"`; rejects with the cause when loading failed. Already resolved for an effect that never loads. */
  get ready(): Promise<void> {
    return this._ready;
  }

  /** Marks the effect `"loading"` until `work` settles, then `"ready"` or `"error"`. The latest call wins. */
  protected track(work: Promise<unknown>): void {
    const token = ++this._token;
    batch(() => {
      this._status.value = "loading";
      this._error.value = null;
    });
    const done = work.then(
      () => {
        if (token === this._token && !this._gone) this._status.value = "ready";
      },
      (cause: unknown) => {
        if (token === this._token && !this._gone) {
          batch(() => {
            this._error.value = cause instanceof Error ? cause : new Error("Effect failed to load.", { cause });
            this._status.value = "error";
          });
        }
        throw cause;
      },
    );
    done.catch(() => {});
    this._ready = done;
  }

  /** Sets `"ready"` or `"loading"` directly, for effects whose readiness is a state rather than a promise. */
  protected setReady(ready: boolean): void {
    this._token++;
    batch(() => {
      this._error.value = null;
      this._status.value = ready ? "ready" : "loading";
    });
    if (ready) {
      this._resolveReady?.();
      this._resolveReady = undefined;
      this._ready = Promise.resolve();
    } else if (!this._resolveReady) {
      this._ready = new Promise<void>((resolve) => (this._resolveReady = resolve));
    }
  }

  override dispose(): void {
    this._gone = true;
    detachedInitializers.delete(this);
    for (const cleanup of this._mixCleanups.splice(0)) cleanup();
    this._dryDelay?.disconnect();
    for (const node of this._owned.splice(0)) releaseOwned(node);
    for (const s of this._sources) {
      s.stop();
      s.disconnect();
    }
    super.dispose();
  }
}
