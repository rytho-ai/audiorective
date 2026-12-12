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
  /** Creates an `AudioWorkletNode` the processor owns: `dispose()` posts `{ dispose: true }` to the processor (which must then return `false` from `process()`), clears `port.onmessage`, closes the port and disconnects it. The worklet must already be registered (`await registerWorklet(...)`) before the processor is constructed. */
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
    /** Processing delay in sample frames; defaults to 0 and may borrow a reactive parameter. */
    latency?: number | Param<number>;
  };

/** Base class for anything that owns Web Audio nodes: reactive `params` and `cells`, a declared `latency`, `connect`/`disconnect`, and `dispose`. Subclasses pass a build callback to `super()`. */
export abstract class AudioProcessor<P extends ParamRegistry = ParamRegistry, C extends CellRegistry = CellRegistry> {
  readonly context: BaseAudioContext;
  /** Frozen registry of the processor's `Param`s, keyed as declared in the build callback. */
  readonly params: Readonly<P>;
  readonly cells: Readonly<C>;
  /** Processing delay in samples that delay compensation (PDC) adds up along a graph path; 0 unless the build callback declares it. Writable at run time. */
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

  /** Node the processor's sound leaves from, or undefined for a sink with no audio out. */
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

  /** Wires the reactive edge list `fn` returns and re-diffs it when what it read changes; pass `{ compensate: false }` to skip delay compensation. The graph is torn down with the processor. */
  protected defineGraph<const E extends EdgeList>(fn: () => readonly [...ValidateEdges<E>], opts?: { compensate?: boolean }): GraphHandle;
  protected defineGraph(fn: () => EdgeList, opts?: { compensate?: boolean }): GraphHandle {
    const handle = defineGraphFn(fn, { context: this.context, compensate: opts?.compensate, owner: this });
    this._graphs.push(handle);
    return handle;
  }

  /** Connects this processor's output to `destination` like AudioNode.connect and returns `destination`; a processor destination receives its `input` and a module `Jack` its jack. The edge joins the latency graph, so delay compensation sees it. */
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
   * Removes the connection made by connect(destination, output, input), or all of this processor's connections when omitted.
   * With `output` and/or `input` given only the edge on those ports goes; an omitted port matches any.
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

  /** Stops, disconnects and releases everything this processor owns. Safe to call twice. */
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

  [Symbol.dispose](): void {
    this.dispose();
  }
}
