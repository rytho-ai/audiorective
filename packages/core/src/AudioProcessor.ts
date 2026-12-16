import { computed as alienComputed, effect as alienEffect } from "alien-signals";
import type { MappedAudioParam, ParamBind, ParamOptions, ComputedAccessor } from "./types";
import { Param } from "./Param";
import { SchedulableParam } from "./SchedulableParam";
import { Cell, readonlyCell, untracked, type CellOptions, type ReadonlyCell } from "./Cell";
import { defineGraph as defineGraphFn } from "./graph";
import type { EdgeList, GraphHandle, GraphSink, ValidateEdges } from "./graph";
import { Jack } from "./jack";
import { addConnection, removeConnections } from "./connections";
import { _holders } from "./holders";

// Registry constraints use `any` rather than `unknown` because Param<T>/Cell<T> have
// T in both reader and writer position, making them invariant in T. Subclasses still
// get exact per-key types; the constraint only describes "an object of params/cells".
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ParamRegistry = Record<string, Param<any>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CellRegistry = Record<string, Cell<any> | ReadonlyCell<any>>;

export interface BuildHelpers {
  /** Creates a reactive parameter; an AudioParam binding enables sample-accurate scheduling. */
  param<T extends number>(
    options: Omit<ParamOptions<T>, "bind"> & {
      /** Native automation target; its AudioParam enables sample-accurate scheduling. */
      bind: AudioParam;
      /** Value-write settling time in seconds; defaults to 0 for immediate changes. */
      smoothing?: number;
    },
  ): SchedulableParam;
  /** Creates a sample-accurate parameter whose value is in another unit than the native `AudioParam`'s (`bind: { param: gain.gain, map: (dB) => 10 ** (dB / 20), unmap: (g) => 20 * Math.log10(g) }`); `.value`, `min`/`max`, `smoothing` and the scheduling methods use the param's own unit and are converted to the native one. */
  param<T extends number>(
    options: Omit<ParamOptions<T>, "bind"> & {
      /** Native automation target with the conversion between its unit and the param's. */
      bind: MappedAudioParam;
      /** Value-write settling time in seconds; defaults to 0 for immediate changes. */
      smoothing?: number;
    },
  ): SchedulableParam;
  /** Creates a reactive parameter; an AudioParam binding enables sample-accurate scheduling. */
  param<T>(
    options: ParamOptions<T> & {
      /** Property reader/writer binding for immediate reactive updates; no audio-thread scheduling. */
      bind: ParamBind<T>;
    },
  ): Param<T>;
  /** Creates a reactive parameter; an AudioParam binding enables sample-accurate scheduling. */
  param<T>(options: ParamOptions<T>): Param<T>;
  /** Creates a sample-accurate parameter; without a binding it owns a silent ConstantSourceNode. */
  schedulableParam(
    options: Omit<ParamOptions<number>, "bind"> & {
      /** Native automation target; omitted to create an owned ConstantSourceNode. */
      bind?: AudioParam;
      /** Value-write settling time in seconds; defaults to 0 for immediate changes. */
      smoothing?: number;
    },
  ): SchedulableParam;
  /** Creates tracked state initialized to the supplied value; no audio scheduling. `options.validate` refuses values before they are stored. */
  cell<T>(initial: T, options?: CellOptions<T>): Cell<T>;
  /**
   * Creates an `AudioWorkletNode` the processor owns (`new AudioWorkletNode(context, name, options)`; pass `processorOptions` through `options`). `dispose()` posts `{ dispose: true }` to the worklet processor, which must then return `false` from `process()` because the browser keeps running a processor that returns `true` for as long as the page lives; it also sets `port.onmessage` to `null`, closes the port and disconnects the node.
   * The constructor is synchronous, so register the module on the context first (`await registerWorklet(ctx, name, source)`, or with an engine, register on the context and pass it to `createEngine(setup, { context })`); an unregistered name makes the browser throw its own `InvalidStateError` ("Failed to construct 'AudioWorkletNode'").
   * Read the node's `port` and `parameters` after `super()`, from a local you assigned the node to. A worklet node never joins the latency graph, so declare its latency on the processor.
   */
  worklet(name: string, options?: AudioWorkletNodeOptions, watch?: WorkletWatch): AudioWorkletNode;
}

/** How a processor watches a worklet node it owns or is handed (`worklet(...)` third argument, `watchWorklet`). */
export interface WorkletWatch {
  /**
   * The worklet answers `{ settle: n }` with `{ settled: n }` on its port, so `processor.settled()` (and `renderOffline`) can wait until every message posted before the call has been taken by the processor.
   * Default `false`: a worklet that never answers would only time out.
   */
  settles?: boolean;
  /** Name used in error messages; default `"worklet"`. */
  label?: string;
}

type Watched = {
  label: string;
  settles: boolean;
  handler: unknown;
  previous: AudioWorkletNode["onprocessorerror"];
  onMessage?: (e: MessageEvent) => void;
};

// Processors with a settling worklet, by context: `renderOffline` waits for them after `setup`.
const settling = new WeakMap<BaseAudioContext, Set<AudioProcessor<any, any>>>();

/** Resolves when every processor with a settling worklet on `context` has taken the messages posted so far. Used by `renderOffline`; a context with none resolves at once. */
export async function settleContext(context: BaseAudioContext): Promise<void> {
  const all = settling.get(context);
  if (all) await Promise.all([...all].map((p) => p.settled()));
}

type Undeclared<Msg extends string> = { [K in Msg]: never };
export type BuildResult<P extends ParamRegistry, C extends CellRegistry> = (string extends keyof P
  ? {
      /** Unavailable until the processor declares its parameter-registry generic; cannot be supplied in this branch. */
      params?: Undeclared<"Error: params not declared — add a P type parameter to AudioProcessor">;
    }
  : [keyof P] extends [never]
    ? {
        /** Empty parameter registry; may be omitted when the declared registry has no keys. */
        params?: P;
      }
    : {
        /** Required parameter registry matching the processor's declared nonempty registry. */
        params: P;
      }) &
  (string extends keyof C
    ? {
        /** Unavailable until the processor declares its cell-registry generic; cannot be supplied in this branch. */
        cells?: Undeclared<"Error: cells not declared — add a C type parameter to AudioProcessor">;
      }
    : [keyof C] extends [never]
      ? {
          /** Empty observable-state registry; may be omitted when the declared registry has no keys. */
          cells?: C;
        }
      : {
          /** Required observable-state registry matching the processor's declared nonempty registry. */
          cells: C;
        }) & {
    /**
     * Processing delay in sample frames; defaults to 0. Give a fixed number, a number derived from the context (`Math.round(0.01 * ctx.sampleRate)` survives a sample-rate change), or a `Param<number>` for a delay that changes at run time, such as a limiter's lookahead.
     * A param made with the `param()` helper but not also placed in `params` has nothing to dispose it, so track it in `params` yourself or declare a plain number.
     * With no `latency` and a `defineGraph` in the processor, the latency is derived as the longest path in samples from `input` to `output` through that graph; a declared value always wins, so a worklet-backed processor may still use `defineGraph` for its surrounding wiring.
     */
    latency?: number | Param<number>;
  };

/**
 * Base class for anything that owns Web Audio nodes: reactive `params` and `cells`, a declared `latency`, `connect`/`disconnect`, and `dispose`. Subclasses pass a build callback to `super()` that returns the registries.
 * Declare both registry generics explicitly, for example `AudioProcessor<{}, {}>` for a processor with no reactive fields. A registry with no keys may be left out of the build result (`super(context, () => ({ latency: 0 }))`); a registry with declared keys stays required and fully typed.
 * An effect that transforms incoming audio (EQ, compressor, reverb) declares both `input` and `output`; a source (synth, sampler, oscillator) declares only `output`, and `input` stays `undefined`. There are no effect or instrument subclasses, so code that needs an effect checks `processor.input !== undefined`.
 * Inside a subclass, `this.defineGraph(fn, opts?)` wires nodes declaratively; call it after `super()` so the edge function can read `this.params`. The graph is disposed with the processor.
 */
export abstract class AudioProcessor<P extends ParamRegistry = ParamRegistry, C extends CellRegistry = CellRegistry> {
  readonly context: BaseAudioContext;
  /** Frozen registry of the processor's `Param`s, keyed as declared in the build callback and fully typed; frozen even when empty. */
  readonly params: Readonly<P>;
  /** Frozen registry of the processor's cells, keyed as declared in the build callback and fully typed; frozen even when empty. */
  readonly cells: Readonly<C>;
  /**
   * Processing delay in samples: the fixed delay before the earliest output for an impulse at the input. Delay compensation (PDC) adds it up along a graph path; 0 unless the build callback declares it (see `BuildResult`), and writable at run time.
   * Intentional musical delay (a delay line, a reverb tail, chorus modulation) is not latency and declares 0. A native node adds none on its own, except a `WaveShaperNode` with `oversample` `"2x"` or `"4x"`, whose resampling delay the browser chooses and no API reports.
   */
  readonly latency: Param<number>;
  /** Whether the build callback supplied `latency` itself, rather than defaulting to 0. */
  readonly declaredLatency: boolean;

  private readonly _silencer: GainNode;
  private readonly _ownsLatency: boolean;
  private _constantSources = new Set<ConstantSourceNode>();
  private _effects: (() => void)[] = [];
  private _graphs: GraphHandle[] = [];
  // Worklet nodes made by the `worklet` build helper; dispose tells their processors to stop and closes their ports.
  private _worklets = new Set<AudioWorkletNode>();
  // Every worklet node the processor watches (owned or handed in) with its listeners.
  private _watched = new Map<AudioWorkletNode, Watched>();
  private _settleSeq = 0;
  private _settleWaiters = new Map<number, () => void>();
  private readonly _workletError = new Cell<Error | null>(null);
  /**
   * The last error a watched `AudioWorkletNode` reported through `processorerror` (a throw in the processor's `process()`, after which it stays silent), or `null`. Tracked.
   * Covers every node made by the `worklet` build helper and every node passed to `watchWorklet`; the error is also logged with `console.error`.
   */
  readonly workletError: ReadonlyCell<Error | null> = readonlyCell(this._workletError);
  // Direct wires to a bare AudioWorkletNode: it has unknowable latency, so it cannot join the latency graph.
  private _nativeWires: { to: AudioNode; output: number; input: number }[] = [];
  private _disposed = false;

  protected constructor(context: BaseAudioContext, build: (helpers: BuildHelpers) => BuildResult<P, C>) {
    this.context = context;

    this._silencer = new GainNode(context);
    this._silencer.gain.value = 0;
    this._silencer.connect(context.destination);

    const helpers: BuildHelpers = {
      param: (<T>(
        options: ParamOptions<T> & { bind?: ParamBind<T> | AudioParam | MappedAudioParam; smoothing?: number },
      ): Param<T> | SchedulableParam => {
        const { bind } = options;
        if (bind && "param" in bind && bind.param instanceof AudioParam) {
          const { bind: _mapped, ...rest } = options;
          return new SchedulableParam({
            ...(rest as ParamOptions<number> & { smoothing?: number }),
            audioContext: context,
            audioParam: bind.param,
            map: { to: bind.map, from: bind.unmap },
          });
        }
        if (bind instanceof AudioParam) {
          // every option goes through, so the live param carries the same meta (unit, scale, step, label, display …) it was declared with
          const { bind: _bind, ...rest } = options;
          return new SchedulableParam({
            ...(rest as ParamOptions<number> & { smoothing?: number }),
            audioContext: context,
            audioParam: bind,
          });
        }
        return new Param<T>(options as ParamOptions<T>);
      }) as BuildHelpers["param"],

      schedulableParam: (options) => {
        const { bind, ...rest } = options;
        if (bind) {
          return new SchedulableParam({
            ...rest,
            audioContext: context,
            audioParam: bind,
          });
        }
        // Unbound: create our own ConstantSourceNode kept alive by piping into the silencer.
        const cs = context.createConstantSource();
        cs.connect(this._silencer);
        cs.start();
        this._constantSources.add(cs);
        return new SchedulableParam({
          ...rest,
          audioContext: context,
          audioParam: cs.offset,
        });
      },

      cell: <T>(initial: T, options?: CellOptions<T>) => new Cell<T>(initial, options),

      worklet: (name, options, watch) => {
        const node = new AudioWorkletNode(context, name, options);
        this._worklets.add(node);
        this.watchWorklet(node, { label: name, ...watch });
        return node;
      },
    };

    const result = build(helpers);
    this.params = Object.freeze(result.params ?? {}) as Readonly<P>;
    this.cells = Object.freeze(result.cells ?? {}) as Readonly<C>;

    const declared = "latency" in result ? (result as { latency?: number | Param<number> }).latency : undefined;
    this.declaredLatency = declared !== undefined;
    this._ownsLatency = !(declared instanceof Param);
    this.latency = declared instanceof Param ? declared : new Param({ default: declared ?? 0 });
  }

  /** Node the processor's sound leaves from, or undefined for a sink with no audio out. `connect` wires from it. */
  abstract get output(): AudioNode | undefined;

  /** Node that receives sound for `connect(processor)`; undefined (default) for a source. */
  get input(): AudioNode | undefined {
    return undefined;
  }

  /** Derived value that re-evaluates only when the cells and params it read change; read it as `accessor()`. Call it after `super()` returns. */
  protected computed<T>(fn: () => T): ComputedAccessor<T> {
    return alienComputed(fn);
  }

  /** Runs `fn` now and again after any cell or param it read changes; returns a stop function. `dispose()` stops it too. */
  protected effect(fn: () => void): () => void {
    const stop = untracked(() => alienEffect(fn));
    this._effects.push(stop);
    return stop;
  }

  /**
   * Reports a throw in the node's `process()` (its `processorerror` event) as `workletError` and with `console.error`, and, with `{ settles: true }`, makes `settled()` wait for the node.
   * The `worklet` build helper does this for the nodes it makes; call it for an `AudioWorkletNode` the processor builds itself. The node stays the caller's: `dispose()` only stops watching it. It takes over the node's `onprocessorerror` handler (and calls the one already set), so assign your own before this call, not after.
   * Returns the node.
   */
  watchWorklet<N extends AudioWorkletNode>(node: N, watch: WorkletWatch = {}): N {
    this.unwatch(node);
    const label = watch.label ?? "worklet";
    const onError = (e: Event) => {
      const detail = (e as ErrorEvent).message ? `: ${(e as ErrorEvent).message}` : "";
      const error = new Error(`${this.constructor.name}: AudioWorkletNode "${label}" threw in process() and is silent from now on${detail}`);
      this._workletError.value = error;
      console.error(error);
    };
    // Chromium delivers `processorerror` to the `onprocessorerror` handler only, not to `addEventListener` listeners (measured), so chain the handler already set.
    const previous = node.onprocessorerror;
    const handler = function (this: AudioWorkletNode, e: Event) {
      onError(e);
      (previous as ((this: AudioWorkletNode, e: Event) => unknown) | null)?.call(this, e);
    };
    node.onprocessorerror = handler as typeof node.onprocessorerror;
    const entry: Watched = { label, settles: watch.settles === true, handler: handler as Watched["handler"], previous };
    if (entry.settles) {
      entry.onMessage = (e: MessageEvent) => {
        const n = (e.data as { settled?: unknown } | null)?.settled;
        if (typeof n === "number") this._settleWaiters.get(n)?.();
      };
      node.port.addEventListener("message", entry.onMessage);
      node.port.start();
      let set = settling.get(this.context);
      if (!set) settling.set(this.context, (set = new Set()));
      set.add(this);
    }
    this._watched.set(node, entry);
    return node;
  }

  private unwatch(node: AudioWorkletNode): void {
    const entry = this._watched.get(node);
    if (!entry) return;
    if (node.onprocessorerror === entry.handler) node.onprocessorerror = entry.previous;
    if (entry.onMessage) node.port.removeEventListener("message", entry.onMessage);
    this._watched.delete(node);
    if (![...this._watched.values()].some((w) => w.settles)) settling.get(this.context)?.delete(this);
  }

  /**
   * Resolves when every settling worklet (`{ settles: true }`) has taken all messages posted to it before this call. A port message reaches a processor at no fixed time, and an offline
   * render does not wait for it, so a render that starts first can pass the frames the message was meant for; `renderOffline` calls this after `setup`, and a hand-made `OfflineAudioContext`
   * awaits it before `startRendering()`. The worklet answers `{ settle: n }` with `{ settled: n }`. Resolves at once with no settling worklet. Rejects after `timeoutMs` (default 2000) naming the node that did not answer.
   */
  async settled(timeoutMs = 2000): Promise<void> {
    const nodes = [...this._watched].filter(([, w]) => w.settles);
    await Promise.all(
      nodes.map(
        ([node, w]) =>
          new Promise<void>((resolve, reject) => {
            const n = ++this._settleSeq;
            const done = () => {
              clearTimeout(timer);
              this._settleWaiters.delete(n);
              resolve();
            };
            const timer = setTimeout(() => {
              this._settleWaiters.delete(n);
              reject(
                new Error(
                  `${this.constructor.name}.settled: worklet "${w.label}" did not answer { settle: ${n} } with { settled: ${n} } within ${timeoutMs} ms`,
                ),
              );
            }, timeoutMs);
            this._settleWaiters.set(n, done);
            node.port.postMessage({ settle: n });
          }),
      ),
    );
  }

  /**
   * Wires the reactive edge list `fn` returns inside an `effect()`; each re-run diffs the new list against the current one by endpoint identity and makes only the `connect`/`disconnect` calls that changed, then re-solves delay compensation.
   * Call it after `super()`, like `effect()` and `computed()`, so the callback can read `this.params`. `{ compensate: false }` keeps the diffing but skips compensating delays. The graph is disposed with the processor. See the standalone `defineGraph` for the edge forms.
   */
  protected defineGraph<const E extends EdgeList>(fn: () => readonly [...ValidateEdges<E>], opts?: { compensate?: boolean }): GraphHandle;
  protected defineGraph(fn: () => EdgeList, opts?: { compensate?: boolean }): GraphHandle {
    const handle = defineGraphFn(fn, { context: this.context, compensate: opts?.compensate, owner: this });
    this._graphs.push(handle);
    return handle;
  }

  /**
   * Connects this processor's `output` to `destination` like `AudioNode.connect` and returns `destination`, so calls chain (`osc.connect(filter).connect(ctx.destination)`). The destination can be an `AudioNode`, an `AudioParam`, a `SchedulableParam` (its backing `AudioParam`), a module `Jack` or another processor (its `input`); `output` and `input` pick channel indices.
   * Connecting the same edge twice is one connection. The edge joins the latency graph of the context, so delay compensation sees it; a bare `AudioWorkletNode` destination is connected directly and stays outside that graph, because its latency is unknown. Edges that nodes make among themselves (`node.connect(processor.input)`) are plain Web Audio and untouched.
   * Do not wire the same pair through both `connect` and `defineGraph`: they share one physical connection, and removing it from one removes it for both. Throws when the processor is disposed, has no `output`, or the destination processor has no `input`.
   */
  connect<T extends GraphSink>(destination: T, output = 0, input = 0): T {
    const name = this.constructor.name;
    if (this._disposed) throw new Error(`${name} is disposed.`);
    const from = this.output;
    if (!from) throw new Error(`AudioProcessor.connect: ${name} has no output`);
    if (destination instanceof AudioProcessor && !destination.input) {
      throw new Error(`AudioProcessor.connect: ${destination.constructor.name} has no input`);
    }
    if (typeof AudioWorkletNode !== "undefined" && destination instanceof AudioWorkletNode) {
      if (!this._nativeWires.some((w) => w.to === destination && w.output === output && w.input === input)) {
        from.connect(destination, output, input);
        this._nativeWires.push({ to: destination, output, input });
      }
      return destination;
    }
    addConnection(this.context, this, destination, output, input);
    return destination;
  }

  /**
   * Removes the connection made by `connect(destination, output, input)`, or every connection this processor made through `connect` when `destination` is omitted.
   * With `output` and/or `input` given only the edge on those ports goes, so one of two edges that reach the same destination from different output ports can be removed while the other keeps carrying signal; an omitted port matches any.
   * It covers latency-graph edges and wires to a bare `AudioWorkletNode` alike. `disconnect(processor)` and `disconnect(processor.input)` remove the same route, and a `SchedulableParam` and its underlying `AudioParam` identify the same destination.
   */
  disconnect(destination?: GraphSink, output?: number, input?: number): void {
    const endpointOf = (v: GraphSink) =>
      v instanceof Jack ? v.node : v instanceof AudioProcessor ? v.input : v instanceof SchedulableParam ? v.audioParam : v;
    const target = destination === undefined ? undefined : endpointOf(destination);
    const matches = (to: GraphSink, ports: { output: number; input: number }) => {
      if ((output !== undefined && ports.output !== output) || (input !== undefined && ports.input !== input)) return false;
      if (destination === undefined || to === destination) return true;
      return target !== undefined && endpointOf(to) === target;
    };
    removeConnections(this.context, (from, to, ports) => from === this && matches(to, ports));
    const out = this.output;
    const kept: typeof this._nativeWires = [];
    for (const wire of this._nativeWires) {
      if (matches(wire.to, wire)) {
        try {
          out?.disconnect(wire.to, wire.output, wire.input);
        } catch {
          /* already gone */
        }
      } else kept.push(wire);
    }
    this._nativeWires = kept;
  }

  /**
   * Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations).
   * It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources.
   */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    _holders.releaseAll(this);
    this.disconnect();
    removeConnections(this.context, (_from, to) => to === this);

    for (const graph of this._graphs) {
      graph.dispose();
    }
    this._graphs = [];

    for (const stop of this._effects) {
      stop();
    }
    this._effects = [];

    for (const param of Object.values(this.params)) {
      param.dispose();
    }

    // A caller-supplied Param belongs to their own params registry (or their own
    // ownership) and is disposed there; only the one we created ourselves is ours to stop.
    if (this._ownsLatency) {
      this.latency.dispose();
    }

    for (const source of this._constantSources) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
      source.disconnect();
    }
    this._constantSources = new Set();

    for (const node of [...this._watched.keys()]) this.unwatch(node);
    for (const done of [...this._settleWaiters.values()]) done();
    for (const node of this._worklets) {
      node.port.onmessage = null;
      // the browser keeps a processor, and runs its process() every render quantum, until it returns false: tell it to stop
      node.port.postMessage({ dispose: true });
      node.port.close();
      node.disconnect();
    }
    this._worklets = new Set();
    this._silencer.disconnect();
  }

  /**
   * Calls `dispose()` (including a subclass override), so a `using` declaration disposes at scope exit. TypeScript needs the `esnext.disposable` lib (part of `"lib": ["esnext"]`) or `@types/node` 20+; add `"esnext.disposable"` to `compilerOptions.lib` when the editor reports that `dispose` does not exist on `SymbolConstructor`.
   * At run time it needs a JavaScript engine that defines `Symbol.dispose` (Node 20+, current Chromium and Firefox); `dispose()` itself works everywhere.
   */
  [Symbol.dispose](): void {
    this.dispose();
  }
}
