import { effect } from "alien-signals";
import { AudioProcessor } from "./AudioProcessor";
import { assertAudioContextAvailable, LatencyUnknownError } from "./errors";
import { defineGraph as defineGraphFn, _graphInternals, _graphRegistry, NodeNotInSolveError } from "./graph";
import type { EdgeList, GraphHandle, GraphOptions } from "./graph";
import { cell, readonlyCell, untracked, type ReadonlyCell } from "./Cell";
import { connectionCount, watchConnections } from "./connections";
import { _holders } from "./holders";
import { createMeter, type Meter, type MeterOptions, type MeterTarget } from "./meter";
import { timeMapOf, type TimeMap } from "./TimeMap";

/** A set of disposable values kept equal to a list of data, by key: the node counterpart of `defineGraph`'s edge diff. Made by `AudioEngine.keyed`. */
export interface Keyed<V> {
  /** The value for `key`, or undefined. Tracked: an effect that calls it runs again when the set of keys changes. */
  get(key: string): V | undefined;
  /** Every value, in the order of the list. Tracked like `get`. */
  values(): readonly V[];
  /** Disposes every value now and stops following the list. Safe to call twice; the engine calls it on its own `dispose()`. */
  dispose(): void;
}

/** What `AudioEngine.resources()` counts. */
export interface EngineResources {
  /** Processors registered with the engine and not yet disposed or unregistered. */
  processors: number;
  /** Edges held by the engine's graphs (`defineGraph`) and by `AudioProcessor.connect` on its context; a refused edge is not held. */
  edges: number;
}

export interface AudioEngineOptions {
  /** Aborting the signal calls `dispose()`. */
  signal?: AbortSignal;
}

const DEFAULT_AUTO_START_EVENTS = ["click", "keydown", "touchstart"] as const;

// Samples from `proc`'s output to the destination of the graph that (transitively)
// owns it. Recurses through a nested processor's own graph via a registration's
// `owner` link, so a processor several composites deep still resolves.
//
// `proc` may hold a live registration in more than one graph at once (e.g. wired into
// two engine-owned graphs). Each is tried independently — one whose path doesn't
// currently resolve (a stale registration, or an owner whose own path doesn't
// resolve) is skipped rather than failing the whole query. Among the ones that do
// resolve, a root registration (no `owner` — an engine-owned or otherwise ownerless
// graph) is preferred over a nested composite's own graph, since that's the direct
// path; ties (including among non-root registrations) go to the longest resolved
// path, matching `latency`'s "longest path into the destination" semantics.
function resolvePathLatency(proc: AudioProcessor): number {
  const regs = _graphRegistry.get(proc);
  if (!regs || regs.size === 0) {
    throw new LatencyUnknownError(proc.constructor.name);
  }

  let best: number | undefined;
  let bestIsRoot = false;
  for (const [handle, { owner, sink }] of regs) {
    // `proc` may sit in a graph component that never reaches this registration's
    // sink (a disconnected branch of the same graph) — its solved arrival numbers
    // are real but unrelated, so subtracting them would fabricate a latency.
    if (!handle.reaches(proc, sink)) continue;

    let pathLatency: number;
    try {
      pathLatency = handle.arrivalOf(sink) - handle.arrivalOf(proc);
    } catch (err) {
      if (!(err instanceof NodeNotInSolveError)) throw err;
      // This registration is stale (its graph re-solved without `proc`, or without
      // `sink`) — try the next one instead of failing the whole query.
      continue;
    }
    // Reachability should already rule this out; guard anyway so a fabricated
    // negative number is never returned.
    if (pathLatency < 0) continue;

    let total: number;
    if (owner) {
      try {
        total = pathLatency + resolvePathLatency(owner);
      } catch (err) {
        if (!(err instanceof LatencyUnknownError)) throw err;
        continue;
      }
    } else {
      total = pathLatency;
    }

    const isRoot = owner === undefined;
    if (best === undefined || (isRoot && !bestIsRoot) || (isRoot === bestIsRoot && total > best)) {
      best = total;
      bestIsRoot = isRoot;
    }
  }

  if (best === undefined || best < 0) {
    throw new LatencyUnknownError(proc.constructor.name);
  }
  return best;
}

/** Owns one `AudioContext`, its registered processors and the engine-level graphs; `createEngine` builds one. Dispose it to close an owned context and dispose every registered processor. */
export class AudioEngine {
  private readonly _context: AudioContext;
  private _processors: AudioProcessor[] = [];
  private readonly _stateCell = cell<AudioContextState>("suspended");
  /** Mirrors AudioContext.state: "suspended" until resume() runs, then "running"; "closed" after dispose(). */
  readonly state: ReadonlyCell<AudioContextState> = readonlyCell(this._stateCell);
  // Pending untilReady() callers; settled when the state reaches "running" or the engine is disposed.
  private _waiters: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
  // A borrowed context is the caller's to close; only a context this engine created is closed on dispose.
  private readonly _ownsContext: boolean;
  private readonly _onStateChange: () => void;
  private _cachedPromise: Promise<void> | null = null;
  // Set by an explicit suspend(), cleared by resume(): while set, autoStart gestures leave the context suspended.
  private _heldSuspended = false;
  // Set only by dispose() — separate from the "closed" state, which an external
  // context closure can also reach, so cleanup still runs if dispose() is called
  // after that (rather than being skipped because the mirror already reads "closed").
  private _disposed = false;
  private readonly _abortSignal?: AbortSignal;
  private readonly _onAbort = () => this.dispose();
  private readonly _stopWatchingConnections: () => void;
  private _graphs: GraphHandle[] = [];
  private _keyeds = new Set<{ dispose(): void }>();
  private _meters = new Set<Meter>();
  private _time: TimeMap | undefined;
  // Each engine-owned graph's most recent destination arrival, keyed by an identity
  // token private to that graph — not the graph itself, so a graph whose own last
  // solve didn't touch the destination just keeps its prior entry (or none) instead
  // of clobbering it with `undefined`. `latency` is always the max across this map.
  private _graphLatency = new Map<object, number>();
  private readonly _latencyCell = cell(0);
  /** Longest path into the destination across engine-owned graphs, in samples. Written only by the engine. */
  readonly latency: ReadonlyCell<number> = readonlyCell(this._latencyCell);

  /** Without a context it creates one and closes it on dispose(). Aborting `options.signal` calls dispose(). */
  constructor(existingContext?: AudioContext, options?: AudioEngineOptions) {
    if (existingContext === undefined) assertAudioContextAvailable();
    this._ownsContext = existingContext === undefined;
    this._context = existingContext ?? new AudioContext();
    this._stateCell.value = this._contextState();
    // A listener, not `onstatechange`: a borrowed context keeps whatever handler its owner installed.
    this._onStateChange = () => this._syncState();
    this._context.addEventListener("statechange", this._onStateChange);
    // Edges made with `AudioProcessor.connect` form a latency graph per context; it feeds `latency` like an engine graph.
    const connectionToken = {};
    this._stopWatchingConnections = watchConnections(this._context, (h) => this._recordSolve(connectionToken, h));
    this._abortSignal = options?.signal;
    if (this._abortSignal?.aborted) this.dispose();
    else this._abortSignal?.addEventListener("abort", this._onAbort, { once: true });
  }

  // Safari reports "interrupted" (phone call, Siri); it is not in lib.dom's union.
  private _contextState(): AudioContextState {
    const s = this._context.state as string;
    return s === "running" || s === "closed" ? s : "suspended";
  }

  private _peek(): AudioContextState {
    return untracked(() => this._stateCell.value);
  }

  private _syncState(): void {
    if (this._disposed) return;
    this._setState(this._contextState());
  }

  private _rejectWaiters(): void {
    this._cachedPromise = null;
    const waiters = this._waiters;
    this._waiters = [];
    const error = new Error("AudioEngine disposed before it became ready");
    for (const w of waiters) w.reject(error);
  }

  private _setState(next: AudioContextState): void {
    this._stateCell.value = next;
    if (next === "closed") this._rejectWaiters();
    if (next === "running") {
      this._cachedPromise = null;
      const waiters = this._waiters;
      this._waiters = [];
      for (const w of waiters) w.resolve();
    }
  }

  // A graph contributes only while its last solve actually reaches the destination —
  // one that no longer does drops its entry instead of keeping a stale arrival.
  private _recordSolve(token: object, handle: GraphHandle): void {
    try {
      this._graphLatency.set(token, handle.arrivalOf(this._context.destination));
    } catch (err) {
      if (!(err instanceof NodeNotInSolveError)) throw err;
      this._graphLatency.delete(token);
    }
    this._recomputeLatency();
  }

  get context(): AudioContext {
    return this._context;
  }

  /**
   * Page time <-> audio-context time on this engine's context: what the listener hears now (`time.heard`), what they heard at an event's
   * `timeStamp` (`time.heardAt`), when a scheduled sound is heard on the page clock (`time.performanceAt`, `time.atHeard`), and whether the
   * platform's output timestamp is steady (`time.watch()`). The graph latency (`latency`) is included in its "heard" values. See `TimeMap`.
   */
  get time(): TimeMap {
    return (this._time ??= timeMapOf(this._context, { graphLatency: () => this._latencyCell.value / this._context.sampleRate }));
  }

  /**
   * The schedule time the listener is hearing right now; the same number as `time.heard`. Sound scheduled at `t` is still in flight
   * through the graph and the output stage, so the ear lags the render clock by both. Smooth between render blocks, so it is safe to
   * draw from at every animation frame.
   */
  get perceivedTime(): number {
    return this.time.heard;
  }

  /** Same as core's `defineGraph` with this engine's context; the engine disposes the graph with itself. */
  defineGraph(fn: () => EdgeList, opts?: Omit<GraphOptions, "context">): GraphHandle {
    const token = {};
    const inner = defineGraphFn(fn, {
      ...opts,
      context: this._context,
      onSolve: (h) => {
        this._recordSolve(token, h);
        opts?.onSolve?.(h);
      },
    });
    const handle: GraphHandle = {
      dispose: () => {
        inner.dispose();
        this._graphLatency.delete(token);
        this._recomputeLatency();
        // Otherwise a disposed-and-rebuilt graph (e.g. every `setPdc` toggle)
        // leaves a dead handle behind, and `_graphs` grows without bound.
        const idx = this._graphs.indexOf(handle);
        if (idx !== -1) this._graphs.splice(idx, 1);
      },
      arrivalOf: (node) => inner.arrivalOf(node),
      snapshot: () => inner.snapshot(),
      idOf: (endpoint) => inner.idOf(endpoint),
      reaches: (from, to) => inner.reaches(from, to),
      check: (edge, checkOptions) => inner.check(edge, checkOptions),
      refused: inner.refused,
    };
    const internals = _graphInternals.get(inner);
    if (internals) _graphInternals.set(handle, internals);
    this._graphs.push(handle);
    if (this._disposed) handle.dispose();
    return handle;
  }

  // `latency` is the longest path into the destination across every engine-owned
  // graph currently live — not just whichever one solved most recently.
  private _recomputeLatency(): void {
    let max = 0;
    for (const v of this._graphLatency.values()) if (v > max) max = v;
    this._latencyCell.value = max;
  }

  /**
   * Listens to a signal (a `Jack`, a module or processor output, or an `AudioNode`) and reports its peak, RMS and decaying peak per channel as a cell, at `options.rate`
   * (default 30 Hz), through one shared worklet per context instead of an `AnalyserNode` per signal. A `voices` jack reports every voice. Dispose the meter when it is no
   * longer drawn; the engine disposes what is left with itself. See `createMeter`.
   */
  meter(target: MeterTarget, options?: MeterOptions): Meter {
    this._assertLive();
    const meter = createMeter(this._context, target, options);
    this._meters.add(meter);
    const stop = meter.dispose.bind(meter);
    meter.dispose = () => {
      this._meters.delete(meter);
      stop();
    };
    return meter;
  }

  /** Live counts for leak tests: registered processors and graph edges. Native node counts are not available from Web Audio, so they are not here. */
  resources(): EngineResources {
    let edges = connectionCount(this._context);
    for (const graph of this._graphs) edges += _graphInternals.get(graph)?.wireCount() ?? 0;
    return { processors: this._processors.length, edges };
  }

  /**
   * Keeps one value per item of `list()`, by `key`: an item with a new key calls `create` (untracked, once), a key that disappeared has
   * its value disposed, an item whose key stays keeps its value. Re-runs whenever a cell or param `list` read changes. A created
   * `AudioProcessor` is registered with the engine. When an engine graph fades the edges touching a vanished value (`fade`), the value is
   * disposed once they have faded out. Two items with one key throw.
   */
  keyed<D, V extends { dispose(): void }>(list: () => readonly D[], options: { key(item: D): string; create(item: D): V }): Keyed<V> {
    this._assertLive();
    const entries = cell<ReadonlyMap<string, V>>(new Map());
    let held = new Map<string, V>();
    const pending = new Map<{ dispose(): void }, ReturnType<typeof setTimeout>>();
    let stopped = false;

    // The latest time at which an engine graph still carries an edge of `value`: fading out, or about to.
    const busyUntil = (value: object) => {
      let until = 0;
      for (const graph of this._graphs) until = Math.max(until, _graphInternals.get(graph)?.busyUntil(value) ?? 0);
      return until;
    };
    const retire = (value: V) => {
      if (this._context.state === "closed" || busyUntil(value) <= this._context.currentTime) return value.dispose();
      const check = () => {
        const until = busyUntil(value);
        if (this._disposed || this._context.state === "closed" || until <= this._context.currentTime) {
          pending.delete(value);
          value.dispose();
        } else pending.set(value, setTimeout(check, Math.min(50, Math.max(1, (until - this._context.currentTime) * 1000 + 5))));
      };
      pending.set(value, setTimeout(check, 1));
    };

    const reconcile = (items: readonly D[]) => {
      const next = new Map<string, V>();
      for (const item of items) {
        const key = options.key(item);
        if (next.has(key)) throw new Error(`AudioEngine.keyed: two items have the key "${key}"; keys must be unique`);
        let value = held.get(key);
        if (value === undefined) {
          value = options.create(item);
          if (value instanceof AudioProcessor) this.register(value);
        }
        next.set(key, value);
      }
      const gone = [...held].filter(([key]) => !next.has(key)).map(([, value]) => value);
      const same = next.size === held.size && [...next].every(([key, value], i) => [...held][i]?.[0] === key && held.get(key) === value);
      held = next;
      if (!same) entries.value = next;
      for (const value of gone) retire(value);
    };

    let failure: unknown;
    let first = true;
    const stop = untracked(() =>
      effect(() => {
        if (stopped) return;
        const items = list();
        untracked(() => {
          try {
            reconcile(items);
          } catch (error) {
            if (!first) throw error;
            failure = error;
          }
        });
      }),
    );
    first = false;
    const handle: Keyed<V> & { dispose(): void } = {
      get: (key) => entries.value.get(key),
      values: () => [...entries.value.values()],
      dispose: () => {
        if (stopped) return;
        stopped = true;
        stop();
        this._keyeds.delete(handle);
        for (const [value, timer] of pending) {
          clearTimeout(timer);
          value.dispose();
        }
        pending.clear();
        const all = [...held.values()];
        held = new Map();
        entries.value = new Map();
        for (const value of all) value.dispose();
      },
    };
    this._keyeds.add(handle);
    if (failure !== undefined) {
      handle.dispose();
      throw failure;
    }
    return handle;
  }

  /** Samples from `proc`'s output to `ctx.destination`, following its graph ownership chain. */
  getPathLatency(proc: AudioProcessor): number {
    return resolvePathLatency(proc);
  }

  /** Resolves once the context is `running` (at once if it is); rejects if the engine is disposed first. Pair with `resume()` or `autoStart` from a user gesture. */
  untilReady(): Promise<void> {
    const state = this._peek();
    if (state === "running") return Promise.resolve();
    if (state === "closed") return Promise.reject(new Error("AudioEngine disposed before it became ready"));
    this._cachedPromise ??= new Promise<void>((resolve, reject) => {
      this._waiters.push({ resolve, reject });
    });
    return this._cachedPromise;
  }

  private _assertLive(): void {
    if (this._disposed) throw new DOMException("AudioEngine is disposed.", "InvalidStateError");
  }

  /** Suspends the context and holds it: `autoStart` gestures leave it suspended until `resume()` runs. Rejects with InvalidStateError after dispose(). */
  async suspend(): Promise<void> {
    this._assertLive();
    this._heldSuspended = true;
    if (this._context.state === "running") await this._context.suspend();
    if (this._disposed || this._peek() === "closed") return;
    this._setState("suspended");
  }

  /** Resumes the context, and lifts the hold a `suspend()` placed on `autoStart`; call it from a user gesture. Resolves at once when already running; rejects with InvalidStateError after dispose(). */
  async resume(): Promise<void> {
    this._assertLive();
    this._heldSuspended = false;
    if (this._context.state !== "running") await this._context.resume();
    if (this._disposed || this._peek() === "closed") return;
    this._setState("running");
  }

  /** Disposes `processor` with the engine; returns it. A processor registered after disposal is disposed at once. */
  register<T extends AudioProcessor>(processor: T): T {
    if (this._disposed) processor.dispose();
    else if (!this._processors.includes(processor)) {
      this._processors.push(processor);
      _holders.add(processor, this);
    }
    return processor;
  }

  /** Releases `processor` without disposing it; the engine stops disposing it with itself. A processor that was never registered is ignored; returns it. */
  unregister<T extends AudioProcessor>(processor: T): T {
    const at = this._processors.indexOf(processor);
    if (at !== -1) this._processors.splice(at, 1);
    _holders.remove(processor, this);
    return processor;
  }

  /** Calls `resume()` on the first of `options.events` (default `click`, `keydown`, `touchstart`) fired on `target` while the context is not running, and re-arms if it suspends again. A `suspend()` call holds it: gestures are ignored until `resume()`. Returns a function that removes it. */
  autoStart(target: EventTarget, options?: { events?: readonly string[] }): () => void {
    const events = options?.events ?? DEFAULT_AUTO_START_EVENTS;
    let gestureCleanup: (() => void) | null = null;

    const arm = () => {
      if (gestureCleanup) return;
      const handler = () => {
        if (this._heldSuspended) return;
        disarm();
        void this.resume().catch(() => {});
      };
      for (const ev of events) target.addEventListener(ev, handler);
      gestureCleanup = () => {
        for (const ev of events) target.removeEventListener(ev, handler);
        gestureCleanup = null;
      };
    };

    const disarm = () => {
      gestureCleanup?.();
    };

    const stop = effect(() => {
      const s = this._stateCell.value;
      if (s === "closed") {
        disarm();
        return;
      }
      if (s !== "running") arm();
      else disarm();
    });

    return () => {
      stop();
      disarm();
    };
  }

  /** Disposes registered processors and graphs, and closes a context the engine created. Safe to call twice. */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._abortSignal?.removeEventListener("abort", this._onAbort);
    this._stopWatchingConnections();
    // Copy first: each `dispose()` splices itself out of `_graphs`, which
    // would skip entries if this loop iterated the live array directly.
    for (const graph of [...this._graphs]) graph.dispose();
    this._graphs = [];
    this._graphLatency.clear();
    for (const keyed of [...this._keyeds]) keyed.dispose();
    this._keyeds.clear();
    for (const meter of [...this._meters]) meter.dispose();
    this._meters.clear();
    this.time.dispose();
    // Copy first: each `dispose()` unregisters itself from `_processors`.
    const processors = this._processors;
    this._processors = [];
    for (const p of processors) p.dispose();
    this._context.removeEventListener("statechange", this._onStateChange);
    // Only a context this engine created is closed. It may already be closed (an external
    // close, or the browser tearing it down), and closing it again would reject.
    if (this._ownsContext && this._context.state !== "closed") void this._context.close();
    this._setState("closed");
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}

// --- createEngine factory ---

type ValidSetupReturn<T> = {
  [K in keyof T]: K extends "core" ? never : T[K];
};

export interface EngineSetupHelpers {
  defineGraph: AudioEngine["defineGraph"];
}

/** Builds an `AudioEngine`, runs `setup(context, helpers)` once, registers every `AudioProcessor` in the returned object and returns it with the engine as `core`. Throws when setup returns a `core` key. `options.signal` aborting disposes the engine. */
export function createEngine<T extends Record<string, unknown>>(
  setup: (context: AudioContext, helpers: EngineSetupHelpers) => ValidSetupReturn<T>,
  options?: { context?: AudioContext; signal?: AbortSignal },
): T & { core: AudioEngine } {
  const engine = new AudioEngine(options?.context, { signal: options?.signal });
  const result = setup(engine.context, { defineGraph: (fn, o) => engine.defineGraph(fn, o) });

  if ("core" in result) {
    throw new Error('createEngine: setup returned reserved key "core"');
  }

  for (const value of Object.values(result)) {
    if (value instanceof AudioProcessor) {
      engine.register(value);
    }
  }

  return {
    ...result,
    core: engine,
  };
}
