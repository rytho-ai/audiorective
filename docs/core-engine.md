---
title: The Engine
---

`createEngine` builds one `AudioContext` and the processors that share it. This page covers the engine's lifecycle, starting audio on a user gesture, changing the graph at run time, and the shared contracts that let packages work together.

## AudioEngine

### Lifecycle

`AudioEngine` manages the top-level audio system lifecycle. The `AudioContext` is created eagerly at construction time (browser suspends it automatically via autoplay policy). Processors are registered via `register()` and wired up in the `createEngine` setup callback.

Because the context is created eagerly, construction requires a browser. In an environment with no `AudioContext` constructor the engine throws [`EngineEnvironmentError`](#engineenvironmenterror) instead of building a half-formed graph.

```
createEngine() / new Engine()  →  context created                           →  state mirrors context ("suspended" until the browser allows audio)
.core.resume()                 →  context.resume() (needs user gesture)      →  'running'
.core.suspend()                →  context.suspend(), and autoStart stays off →  'suspended'
.core.dispose()                →  processors disposed, context closed*      →  'closed' (terminal)
```

\* **Context ownership.** An engine that creates its own `AudioContext` closes it on `dispose()`. A context passed in (`new AudioEngine(ctx)`, `createEngine(setup, { context })`) is borrowed and is never closed by the engine; the caller closes it, though `engine.state` still reads `"closed"` after `dispose()`. The engine listens with `addEventListener("statechange")` rather than assigning `onstatechange`, so a borrowed context keeps its own handler, and `dispose()` removes the engine's listener.

`engine.state` mirrors `AudioContext.state` as a `ReadonlyCell<AudioContextState>` (`"suspended" | "running" | "closed"`): read `engine.state.value`, track it in an effect, or `subscribe` to it. `engine.latency` is a `ReadonlyCell<number>`. Only the engine writes them. `suspend()`, `resume()` and `untilReady()` read the state untracked, so calling them inside an effect does not subscribe it. `dispose()` and an external close of the context (state `"closed"`) reject any pending `untilReady()` with an error. `resume()` resolves at once when the context is already running.

**`suspend()` is a hold.** An explicit `engine.suspend()` (a Stop button) means "stay quiet": gestures on an `autoStart` target leave the context suspended until `engine.resume()` runs, which clears the hold. A context that is suspended for another reason, because the browser has not allowed audio yet or because it is interrupted (a phone call, a raw `context.suspend()`), still resumes on the first gesture.

After `dispose()`, `resume()` and `suspend()` reject with `new DOMException("AudioEngine is disposed.", "InvalidStateError")`. A `resume()` or `suspend()` still awaiting the context when it closes leaves the state `"closed"`.

The engine mirrors every `statechange` its context reports, not just the transition its own methods cause: a raw `context.resume()`/`context.suspend()` called on the underlying `AudioContext`, Safari's non-standard `interrupted` state (a phone call, Siri, another app taking the audio session), and `closed`. `interrupted` reads as `"suspended"`. `resume()` checks the real `context.state` rather than the mirror, so it reliably means "make sure the context is running now" even if the mirror was stale. A context that the browser lets run without a gesture starts `"running"` after its first `statechange`.

**Cancelling with a signal.** The constructor and `createEngine` take `{ signal }`; aborting it calls `dispose()`, and an already aborted signal disposes the engine at construction. Processors registered and helper graphs built after teardown are immediately disposed as well, including setup results returned after an abort. `engine[Symbol.dispose]()` calls `dispose()` too.

### AudioEngine

```typescript fragment: signature listing, not runnable code
class AudioEngine {
  /** Without a context it creates one and closes it on dispose(). Aborting `options.signal` calls dispose(). */
  constructor(existingContext?: AudioContext, options?: { signal?: AbortSignal });

  get context(): AudioContext;
  /** Mirrors AudioContext.state: "suspended" until resume() runs, then "running"; "closed" after dispose(). */
  readonly state: ReadonlyCell<AudioContextState>;
  readonly latency: ReadonlyCell<number>; // samples — see Latency (PDC)
  get time(): TimeMap; // page time <-> audio time, shared per context
  untilReady(): Promise<void>; // resolves when state becomes 'running'; rejects if the engine is disposed first

  /** Suspends the context and holds it: `autoStart` gestures leave it suspended until `resume()` runs. Rejects with InvalidStateError after dispose(). */
  suspend(): Promise<void>;
  /** Resumes the context, and lifts the hold a `suspend()` placed on `autoStart`; call it from a user gesture. Resolves at once when already running; rejects with InvalidStateError after dispose(). */
  resume(): Promise<void>;
  /** Disposes registered processors and graphs, and closes a context the engine created. Safe to call twice. */
  dispose(): void;
  [Symbol.dispose](): void;

  register<T extends AudioProcessor>(processor: T): T; // the engine disposes it with itself
  unregister<T extends AudioProcessor>(processor: T): T; // releases it without disposing it; a never-registered processor is ignored
  defineGraph(fn: () => EdgeList, opts?: Omit<GraphOptions, "context">): GraphHandle; // root graph, sink = ctx.destination
  getPathLatency(proc: AudioProcessor): number; // throws LatencyUnknownError
  keyed<D, V extends { dispose(): void }>(list: () => readonly D[], options: { key(item: D): string; create(item: D): V }): Keyed<V>; // one value per item, by key; see Modules
  resources(): { processors: number; edges: number }; // live counts, for leak tests
  meter(target: MeterTarget, options?: { voices?: number; rate?: number; decay?: number }): Meter; // levels of a signal as a cell; see Meters

  autoStart(
    target: EventTarget,
    options?: { events?: readonly string[] }, // default: ["click", "keydown", "touchstart"]
  ): () => void; // returns a detach function
}
```

### `autoStart(target, options?)`

Arms one-shot gesture listeners on `target` that call `resume()` on the first user interaction. Re-arms automatically if the engine state later drops from `running` (e.g. mobile background suspend), but not after the app's own `engine.suspend()`: that hold lasts until `engine.resume()`, so a Stop button is not undone by the next click. Disarms permanently when the engine is disposed. Returns a detach function that stops the effect and removes any armed listeners.

This is the engine-side primitive used by `@audiorective/react`'s `EngineProvider` and `@audiorective/threejs`'s `attach()`. Use it directly in frameworks without a wrapper.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
// Vanilla
const detach = engine.core.autoStart(document);
// ...later
detach();

// Custom events
engine.core.autoStart(canvas, { events: ["pointerdown"] });
```

### Build the engine after async assets

`createEngine`'s `setup` is synchronous. When the engine needs decoded buffers or an offline render, load them first and create the engine afterwards, inside an effect that disposes it on cleanup. Module-scope `createEngine` and `createEngineContext(engine)` assume the engine already exists, so use plain state in this shape:

```tsx fragment: application sketch; app-specific classes or callbacks omitted
function App() {
  const [engine, setEngine] = useState<ReturnType<typeof build> | null>(null);

  useEffect(() => {
    let cancelled = false;
    let built: ReturnType<typeof build> | undefined;
    let detach: (() => void) | undefined;
    void renderLoops().then((buffers) => {
      if (cancelled) return;
      built = build(buffers); // createEngine((ctx) => ({ ... })) with the buffers in hand
      detach = built.core.autoStart(document);
      setEngine(built);
    });
    return () => {
      cancelled = true;
      detach?.();
      built?.core.dispose();
    };
  }, []);

  return engine ? <Session engine={engine} /> : <Loading />;
}
```

### Add and remove processors at run time

`register(processor)` hands a processor to the engine, which disposes it with itself. A processor that is disposed on its own (a module removed from a patch) leaves the engine by itself: `processor.dispose()` unregisters it from every engine that holds it, so repeated add and remove cycles do not accumulate processors. `engine.unregister(processor)` is the other direction: it releases a processor without disposing it, for one that moves to another owner or outlives the engine. It is safe for a processor the engine never held.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const voice = engine.core.register(new Voice(engine.core.context));
// ...later, remove it for good: dispose() also unregisters it
voice.dispose();

// or keep it alive but stop the engine from owning it
engine.core.unregister(keeper);
```

To keep a set of processors equal to a list of data (the modules of a patch, the tracks of a project), use `engine.keyed(list, { key, create })`: it creates the value of a new key, keeps the value of a key that stays and disposes the value of a key that vanished, after the edges that touch it have faded out when the graph has a `fade`. `engine.resources()` returns `{ processors, edges }` for a leak test of add and remove cycles. See [Modules](./modules.md#keep-nodes-equal-to-a-list).

### Rebuild the context to change the sample rate or output device

A live `AudioContext` has one sample rate for its life, so a new rate needs a new context. A new output device does too wherever `context.setSinkId()` is missing; where it exists, call it and keep everything. To rebuild, tear the engine down and build it again on the new context:

1. Dispose the old engine (`engine.core.dispose()`): it disposes every registered processor and graph, and closes a context it created. A context you passed in is yours to close: `await oldContext.close()`.
2. Create the new context (`new AudioContext({ sampleRate, sinkId })`).
3. `await registerWorklet(newContext, name, source)` for every worklet. Registrations belong to one context, so the old ones do not carry over.
4. `createEngine(setup, { context: newContext })`, then call `autoStart` again and detach the old one.
5. Re-apply the state you want back (param values, selected presets) to the new processors.

Reusable: decoded `AudioBuffer`s and `PCMData` (an `AudioBuffer` is not tied to a context and plays resampled), your `setup` function, worklet source strings, project data, UI state and anything held in cells that no processor owns. Rebuilt: the context, the engine, every processor and node, every graph handle, the worklet registrations and the `autoStart` listener. Nothing made on the old context can connect to a node on the new one.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
async function rebuild(old: Session, opts: { sampleRate?: number; sinkId?: string }): Promise<Session> {
  old.detachAutoStart();
  old.engine.core.dispose();
  await old.context.close();
  const context = new AudioContext(opts);
  await registerWorklet(context, "bitcrusher", bitcrusherSource);
  const engine = createEngine(setup, { context });
  return { context, engine, detachAutoStart: engine.core.autoStart(document), ...restore(engine, old.snapshot) };
}
```

### First gesture resumes, then schedule

A suspended context's `currentTime` is frozen, so anything scheduled "now" before the context runs lands at a stale time. When the gesture that starts audio is also the one that issues a command (a launch, a play button), await `resume()` first, then run the command:

```typescript fragment: application sketch; app-specific classes or callbacks omitted
async function onPlay() {
  await engine.core.resume(); // resumes inside the click; resolves at once when already running
  clock.start(); // now context.currentTime is live
}
```

`resume()` is safe to call on every command; it resolves immediately while the context is running.

### `EngineEnvironmentError`

```typescript
class EngineEnvironmentError extends Error {}
```

Thrown by the `AudioEngine` constructor — and therefore by `createEngine` — when no `AudioContext` constructor exists and no context was supplied. It replaces a bare `ReferenceError: AudioContext is not defined`, and its message names the fix for the environment it landed in:

- **No `window`** (a server or build-time render): audiorective is client-only. Render the audio subtree client-only so its modules are never evaluated on the server — see [Server-rendered frameworks](/docs/client-boundary/).
- **A `window` but no Web Audio** (jsdom, for instance): pass a context explicitly, or run in a browser.

### `createEngine(setup, options?)`

Vue setup-style factory that replaces subclassing for the common case. User-defined properties are top-level; engine lifecycle is accessed via `.core`.

```typescript fragment: signature listing, not runnable code
function createEngine<T extends Record<string, unknown>>(
  setup: (context: AudioContext, helpers: EngineSetupHelpers) => T,
  options?: { context?: AudioContext; signal?: AbortSignal }, // aborting the signal disposes the engine
): T & { core: AudioEngine };

interface EngineSetupHelpers {
  defineGraph: AudioEngine["defineGraph"];
}
```

Auto-registers all `AudioProcessor` instances from the returned object. Only one reserved key: `"core"` — using it in the returned object is a compile-time type error and a runtime throw.

Throws [`EngineEnvironmentError`](#engineenvironmenterror) if the environment has no `AudioContext` constructor. Passing your own context — `createEngine(setup, { context })` — bypasses the check entirely, which is how you run against a mock or a host-provided context. The throw happens before `setup` runs, so a failed call never leaves a partly built graph behind.

**What gets registered.** Only values that are `AudioProcessor` instances at the top level of the returned object are registered, and `engine.core.dispose()` disposes exactly those, then closes a context the engine created. A processor nested inside another object (a plain composite such as a drum machine that owns processors) is not registered, and neither is the composite itself. Return the composite beside its processors, so the engine disposes the processors; the composite's own non-audio state (cells, timers, a `Clock`) is yours to tear down:

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const engine = createEngine((ctx) => {
  const kit = new Kit(ctx); // AudioProcessor: registered and disposed by the engine
  const machine = new DrumMachine(kit); // plain composite: kept on the result, not registered
  return { machine, kit };
});

engine.machine.clock.dispose(); // yours to dispose
engine.core.dispose(); // disposes kit
```

A processor you build later, outside `setup`, joins with `engine.core.register(processor)`.

The `setup` callback's original one-argument form (`createEngine((ctx) => …)`) still works — `helpers` is a second argument, so no existing consumer breaks.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const engine = createEngine((ctx, { defineGraph }) => {
  const synth = new Sampler(ctx, { sound: "C4" });
  const sequencer = new Sequencer(synth, ctx);

  // root graph — its sink is ctx.destination, referenced directly, no reserved name
  defineGraph(() => [[synth, ctx.destination]]);

  return { synth, sequencer };
});

engine.synth; // Synth — fully typed, no ! assertion
engine.sequencer; // Sequencer
engine.core.resume(); // resume AudioContext
engine.core.state.value; // AudioContextState
engine.core.latency.value; // samples — longest path into ctx.destination
engine.core.time.heard; // what the listener hears now (smooth); engine.core.time.heardAt(event.timeStamp) maps an event to audio time
engine.core.getPathLatency(engine.synth); // samples from synth.output to ctx.destination
engine.core.dispose(); // cleanup
engine.core.context; // AudioContext
```

## Shared contracts

Structural types let capability modules cooperate without importing each other. A module that needs one declares it as a parameter type; any object with the same members satisfies it.

```typescript fragment: signature listing, not runnable code
import type {
  BeatTiming,
  CancellableEvent,
  ScheduledEvent,
  TimedEvent,
  BeatEvent,
  TimedBeatEvent,
  SecondsOf,
  EventTransform,
  EventTransformContext,
  EventTransformInput,
} from "@audiorective/core";
import { applyEventTransforms, withCancel, hash01 } from "@audiorective/core";

interface CancellableEvent {
  cancel(time?: number): void; // absolute audio-context cancellation boundary; omitted means now
  onEnded(listener: () => void): void;
}
type BeatTiming = Readonly<{ beatToTime(beat: number): number; timeToBeat(time: number): number }>;

// Seconds form: what a scheduler triggers.
type ScheduledEvent = Readonly<{ when: number }>; // audio-context seconds
type TimedEvent = ScheduledEvent & Readonly<{ duration: number; velocity: number }>;
// Beat form: what a transform reads and returns by default.
type BeatEvent = Readonly<{ beat: number }>;
type TimedBeatEvent = BeatEvent & Readonly<{ durationBeats: number; velocity: number }>;
type SecondsOf<E extends BeatEvent> = /* E with `beat` -> `when` and `durationBeats` -> `duration`; other fields unchanged */;

type EventTransformContext = Readonly<{ now: number; timing: BeatTiming; random: () => number; randomFor(event: object, key?: number | string): number }>;
// What a scheduler passes to applyEventTransforms: the context without randomFor, plus the inputs randomFor is built from.
type EventTransformInput = Omit<EventTransformContext, "randomFor"> & Readonly<{ seed?: number; keyOf?: (event: never) => number | string }>;
hash01(...parts: readonly (number | string)[]): number; // pure 32-bit hash to [0, 1)
type EventTransform<E extends BeatEvent = BeatEvent> = Readonly<{ id: string; params?: Readonly<Record<string, unknown>> }> &
  (
    | Readonly<{ unit?: "beat"; apply(events: readonly E[], context: EventTransformContext): readonly E[] }>
    | Readonly<{ unit: "second"; apply(events: readonly SecondsOf<E>[], context: EventTransformContext): readonly SecondsOf<E>[] }>
  );
applyEventTransforms<E extends BeatEvent>(events: readonly E[], transforms: readonly EventTransform<E>[], context: EventTransformInput): SecondsOf<E>[];
withCancel(event: CancellableEvent | null, undo: () => void): CancellableEvent;
// Resolves what a per-event `transform` returned (a moved `beat` or `when`, a resized `durationBeats` or `duration`) against the event it was given; StepSequencer and MidiClip share it.
resolveHitEdit(hit: HitTiming, result: HitTiming, timing: BeatTiming): HitTiming; // HitTiming = { when, duration, beat, durationBeats }
```

A structural contract that exposes reactive state, such as a sequencer's `pattern` or a plugin context's cells, types it as `Readable<T>` (see [Readable](./core-params.md#readablet)). Read it with `.value` or with the raw accessor `$()`; both are tracked inside an effect and give the same value.

- `CancellableEvent` is a consumer-owned audio event that a scheduler may revoke after a transport or edit change. `Clock`'s `window.own(event, when)` accepts one (`@audiorective/clock` re-exports the type). A core `Voice` is not one; wrap it as in the Clock docs.
- `BeatTiming` converts between beats and absolute audio-context time. `Timeline` satisfies it, `applyEventTransforms` uses it for the unit conversions, and `StepSequencer.schedule(window, timing)` and `ClipLauncher.schedule(window, timing)` take it.
- An event has two forms. Inside a transform pipeline it is positioned in beats: `BeatEvent` is `{ beat }`, and `TimedBeatEvent` adds `durationBeats` and `velocity` (0..1) for note-like events such as a step hit. What a scheduler triggers is the seconds form: `ScheduledEvent` is `{ when }`, absolute audio-context seconds, and `TimedEvent` adds `duration` (seconds) and `velocity`. `SecondsOf<E>` is the seconds form of a beat event type `E` (`beat` becomes `when`, `durationBeats` becomes `duration`, every other field is kept). Because the two are distinct types, a trigger's event type says "final, clamped, seconds". A scheduler whose events have no duration or velocity (a clip launch) uses `BeatEvent` and the same transform contract.
- `EventTransform<E>` is a pluggable step a scheduler runs between computing its events and triggering them. It is data-shaped (`id`, serialisable `params`, a pure `apply`) so it can be saved later. By default it reads and returns beat events, so swing, offset and nudges are beat arithmetic that holds at any tempo. Set `unit: "second"` to read and return the seconds form instead, for adjustments that are really about time, such as millisecond jitter. `context.now` is the earliest position an event may sound, in the transform's own unit (beats for a beat transform, seconds for a seconds transform), `context.timing` maps between beats and seconds, `context.randomFor(event, key?)` is the randomness a transform should use: a number in [0, 1) that is a pure function of the scheduler's `seed`, the event's identity and `key`, so an event gets the same number however often or in whichever window it is scheduled (different `key`s give independent numbers for one event). The scheduler gives `applyEventTransforms` a `keyOf(event)` that builds the identity from fields that survive a transform's `{ ...event }` copy (a step hit uses lane, loop, step counter and repeat index); without `keyOf` the identity is the event's `beat` (or `when`), which is stable only while no earlier transform moves it. `context.random` is the scheduler's sequential source: it advances on every call, so a re-queue draws new numbers and results that use it are not stable. `hash01(...parts)` is the pure hash behind `randomFor`, for a scheduler that draws its own position-keyed numbers. A transform keeps no state across windows and never triggers or cancels audio.

```ts
// Beat transform (default): push every event a sixteenth of a beat late, at any tempo.
const late: EventTransform<TimedBeatEvent> = { id: "late", apply: (events) => events.map((e) => ({ ...e, beat: e.beat + 0.0625 })) };

// Seconds transform: jitter each event by up to 5 ms either way.
const jitter: EventTransform<TimedBeatEvent> = {
  id: "jitter",
  unit: "second",
  apply: (events, { randomFor }) => events.map((e) => ({ ...e, when: e.when + (randomFor(e) - 0.5) * 0.01 })),
};
```

- `withCancel(event, undo)` returns a `CancellableEvent` whose `cancel(time?)` forwards the optional absolute audio-context cancellation boundary to `event`, then runs `undo` once (later calls do nothing); `onEnded` passes through to `event`. Use it when a trigger does more than start a sound, such as scheduling a filter change: a scheduler that cancels and re-triggers pending events (a Clock `refresh()`, a stop, a `StepSequencer.reset()`) then retracts the extra scheduling too. `undo` does not run for an event that already ended. With a `null` event it still runs on cancel, and the returned event ends at that cancel.
- `applyEventTransforms(events, transforms, context)` (`context` is an `EventTransformInput`) is the enforcement every scheduler shares. `events` are beat events and `context.now` is in seconds. It runs the transforms in array order and converts the events through `context.timing` only where the unit changes: a seconds transform gets the events as `when` and `duration`, and its output is mapped back to `beat` and `durationBeats` before the next beat transform, so consecutive transforms of one unit never round-trip. It throws `Event transform "<id>" ...` naming the transform for an output with a non-finite `beat` (`when` for a seconds transform), a `durationBeats` (`duration`) that is not a finite number above 0, or a `velocity` outside 0..1 (checked only on events that have them), or for a `unit` other than `"beat"` or `"second"`, and it drops events with `velocity` 0. After the last transform it converts to seconds, moves any event earlier than `context.now` to `now`, and returns the seconds events. The scheduler then triggers and owns every returned event. `StepSequencer` uses it ([Step Sequencer: advanced](./sequencer-advanced.md#custom-transform)).

## registerWorklet

```typescript fragment: signature listing, not runnable code
registerWorklet(ctx: BaseAudioContext, name: string, source: string): Promise<void>
```

Loads a worklet module into `ctx` once per `(context, name)`: concurrent and repeated calls share the first load, and a failed load can be retried. The source is served from a Blob URL, so no bundler setup is needed. It rejects with `WorkletUnavailableError` when the context has no `audioWorklet`. Both are exported from `@audiorective/core`; `@audiorective/effects` re-exports them. Packages and apps that ship their own worklet use this instead of calling `addModule` themselves.
