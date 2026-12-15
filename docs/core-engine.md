---
title: The Engine
---

`createEngine` builds one `AudioContext` and the processors that share it. This page follows the engine through its life: build, first gesture, changes at run time, rebuild and dispose. It then explains the shared contracts that let packages work together. The [Reference](#reference) at the end lists every type and member.

## Build the engine

`createEngine` is a setup-style factory. It creates the context at once, runs your `setup` callback, and registers every `AudioProcessor` you return. The engine controls are under `.core`, and your own properties stay at the top level with their types.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const engine = createEngine((ctx, { defineGraph }) => {
  const synth = new Sampler(ctx, { sound: "C4" });
  const sequencer = new Sequencer(synth, ctx);

  // root graph: its sink is ctx.destination
  defineGraph(() => [[synth, ctx.destination]]);

  return { synth, sequencer };
});

engine.synth; // fully typed, no ! assertion
engine.core.state.value; // AudioContextState
engine.core.getPathLatency(engine.synth); // samples from synth.output to ctx.destination
```

The engine disposes only the processors at the top level of the object you return. A plain composite that owns processors, such as a drum machine, is not one of them, so return it beside its processors:

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const engine = createEngine((ctx) => {
  const kit = new Kit(ctx); // AudioProcessor: registered and disposed by the engine
  const machine = new DrumMachine(kit); // plain composite: kept on the result, not registered
  return { machine, kit };
});

engine.machine.clock.dispose(); // yours to dispose
engine.core.dispose(); // disposes kit
```

Because the context is created at construction, the engine needs a browser. Without an `AudioContext` constructor it throws [`EngineEnvironmentError`](#engineenvironmenterror) before `setup` runs.

### Build after async assets

`setup` is synchronous. When the engine needs decoded buffers or an offline render, load them first and create the engine afterwards, inside an effect that disposes it on cleanup. Module-scope `createEngine` and `createEngineContext(engine)` assume the engine already exists, so use plain state in this shape:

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

## The first gesture starts audio

A browser keeps the new context suspended until the user interacts with the page. `autoStart` listens for that first gesture and calls `resume()` for you. Use it directly in a framework without a wrapper.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const detach = engine.core.autoStart(document);
// ...later
detach();

// Custom events
engine.core.autoStart(canvas, { events: ["pointerdown"] });
```

A suspended context's `currentTime` is frozen, so anything scheduled "now" before the context runs lands at a stale time. When the gesture that starts audio also issues a command, such as a play button, await `resume()` first and then run the command:

```typescript fragment: application sketch; app-specific classes or callbacks omitted
async function onPlay() {
  await engine.core.resume(); // resumes inside the click; resolves at once when already running
  clock.start(); // now context.currentTime is live
}
```

`engine.suspend()` is a hold. It means "stay quiet", so later gestures leave the context suspended until `engine.resume()` runs. This keeps a Stop button from being undone by the next click.

## Change the graph at run time

Add a processor with `register(processor)` and the engine disposes it with itself. A processor that is disposed on its own leaves the engine by itself. `unregister(processor)` releases a processor without disposing it, for one that moves to another owner.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const voice = engine.core.register(new Voice(engine.core.context));
// ...later, remove it for good: dispose() also unregisters it
voice.dispose();

// or keep it alive but stop the engine from owning it
engine.core.unregister(keeper);
```

To keep a set of processors equal to a list of data, such as the modules of a patch or the tracks of a project, use `engine.keyed(list, { key, create })`. Use `engine.resources()` in a leak test of add and remove cycles. See [Modules](./modules.md#keep-nodes-equal-to-a-list).

## Rebuild to change the sample rate or output device

A live `AudioContext` has one sample rate for its life, so a new rate needs a new context. A new output device does too wherever `context.setSinkId()` is missing; where it exists, call it and keep everything. To rebuild, tear the engine down and build it again on the new context:

1. Dispose the old engine (`engine.core.dispose()`). A context you passed in is yours to close: `await oldContext.close()`.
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

## Dispose

`engine.core.dispose()` ends the engine for good. It disposes the processors and graphs, closes a context the engine created, and leaves `engine.core.state` at `"closed"`. You can also tie the engine to an `AbortSignal` (`createEngine(setup, { signal })`), so aborting the signal disposes it.

## Shared contracts

Structural types let capability modules cooperate without importing each other. A module that needs one declares it as a parameter type, and any object with the same members satisfies it.

An event has two forms. Inside a transform pipeline it is positioned in beats (`BeatEvent`, `TimedBeatEvent`). What a scheduler triggers is the seconds form (`ScheduledEvent`, `TimedEvent`), and `SecondsOf<E>` turns one into the other. `BeatTiming` converts between beats and audio-context time.

An `EventTransform` is a pluggable step that a scheduler runs between computing its events and triggering them. By default it reads and returns beat events, so swing, offset and nudges are beat arithmetic that holds at any tempo:

```ts
// Beat transform (default): push every event a sixteenth of a beat late, at any tempo.
const late: EventTransform<TimedBeatEvent> = { id: "late", apply: (events) => events.map((e) => ({ ...e, beat: e.beat + 0.0625 })) };
```

Set `unit: "second"` to read and return the seconds form instead, for adjustments that are really about time, such as millisecond jitter. Use `randomFor` for randomness, so an event gets the same number however often it is scheduled:

```ts
// Seconds transform: jitter each event by up to 5 ms either way.
const jitter: EventTransform<TimedBeatEvent> = {
  id: "jitter",
  unit: "second",
  apply: (events, { randomFor }) => events.map((e) => ({ ...e, when: e.when + (randomFor(e) - 0.5) * 0.01 })),
};
```

`applyEventTransforms` is the one function every scheduler uses to run a list of transforms. `StepSequencer` uses it; see [Step Sequencer: advanced](./sequencer-advanced.md#custom-transform).

A structural contract that exposes reactive state, such as a sequencer's `pattern` or a plugin context's cells, types it as `Readable<T>` (see [Readable](./core-params.md#readablet)). Read it with `.value` or with the raw accessor `$()`. Both are tracked inside an effect and give the same value.

## Reference

Everything below is generated from the declarations and their JSDoc.

### AudioEngine

<!-- api: core AudioEngine Keyed EngineResources AudioEngineOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Owns one `AudioContext`, its registered processors and the engine-level graphs; `createEngine` builds one. Dispose it to close an owned context and dispose every registered processor. The context is created eagerly, and the browser keeps it suspended until a user gesture allows audio (see `autoStart` and `resume`). An engine that creates its own context closes it on `dispose()`. A context passed in is borrowed: the engine never closes it, so the caller does, though `state` still reads `"closed"` after `dispose()`. The engine listens with `addEventListener("statechange")` rather than assigning `onstatechange`, so a borrowed context keeps its own handler, and `dispose()` removes the listener. After `dispose()`, `suspend()` and `resume()` reject with `new DOMException("AudioEngine is disposed.", "InvalidStateError")`, and processors or graphs added later are disposed at once.

```typescript fragment: generated from the declarations
class AudioEngine {
  readonly state: ReadonlyCell<AudioContextState>;
  readonly latency: ReadonlyCell<number>;
  constructor(existingContext?: AudioContext, options?: AudioEngineOptions);
  get context(): AudioContext;
  get time(): TimeMap;
  defineGraph(fn: () => EdgeList, opts?: Omit<GraphOptions, "context">): GraphHandle;
  meter(target: MeterTarget, options?: MeterOptions): Meter;
  resources(): EngineResources;
  keyed<
    D,
    V extends {
      dispose(): void;
    },
  >(
    list: () => readonly D[],
    options: {
      key(item: D): string;
      create(item: D): V;
    },
  ): Keyed<V>;
  getPathLatency(proc: AudioProcessor): number;
  untilReady(): Promise<void>;
  suspend(): Promise<void>;
  resume(): Promise<void>;
  register<T extends AudioProcessor>(processor: T): T;
  unregister<T extends AudioProcessor>(processor: T): T;
  autoStart(
    target: EventTarget,
    options?: {
      events?: readonly string[];
    },
  ): () => void;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`            | Mirrors `AudioContext.state` as `"suspended" \| "running" \| "closed"`: "suspended" until the browser allows audio or `resume()` runs, then "running"; "closed" after `dispose()`. It follows every `statechange` the context reports, not only the ones the engine causes: a raw `context.resume()` or `context.suspend()`, and Safari's `interrupted` state (a phone call, Siri, another app taking the audio session), which reads as "suspended". A context the browser lets run without a gesture starts "running" after its first `statechange`. Read `state.value`, track it in an effect, or `subscribe` to it. Only the engine writes it.                                           |
| `latency`          | Longest path into the destination across engine-owned graphs, in samples. Only the engine writes it; track it like any cell.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `context`          | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `time`             | Page time <-> audio-context time on this engine's context: what the listener hears now (`time.heard`), what they heard at an event's `timeStamp` (`time.heardAt`), when a scheduled sound is heard on the page clock (`time.performanceAt`, `time.atHeard`), and whether the platform's output timestamp is steady (`time.watch()`). It samples that timestamp on its own while the context runs, so `heardAt` is smooth without a frame loop. The graph latency (`latency`) is included in its "heard" values. See `TimeMap`.                                                                                                                                                               |
| `defineGraph()`    | Same as core's `defineGraph` with this engine's context; the engine disposes the graph with itself. The engine's graphs feed `latency`; a graph built after `dispose()` is disposed at once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `meter()`          | Listens to a signal (a `Jack`, a module or processor output, or an `AudioNode`) and reports its peak, RMS and decaying peak per channel as a cell, at `options.rate` (default 30 Hz), through one shared worklet per context instead of an `AnalyserNode` per signal. A `voices` jack reports every voice. Dispose the meter when it is no longer drawn; the engine disposes what is left with itself. See `createMeter`.                                                                                                                                                                                                                                                                    |
| `resources()`      | Live counts for leak tests of add and remove cycles: registered processors and graph edges. Native node counts are not available from Web Audio, so they are not here.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `keyed()`          | Keeps one value per item of `list()`, by `key`: an item with a new key calls `create` (untracked, once), a key that disappeared has its value disposed, an item whose key stays keeps its value. Re-runs whenever a cell or param `list` read changes. A created `AudioProcessor` is registered with the engine. When an engine graph fades the edges touching a vanished value (`fade`), the value is disposed once they have faded out. Two items with one key throw. The engine disposes what is left with itself.                                                                                                                                                                        |
| `getPathLatency()` | Samples from `proc`'s output to `ctx.destination`, following its graph ownership chain. Throws `LatencyUnknownError` when no `defineGraph` or `connect` edge has placed `proc` in a graph.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `untilReady()`     | Resolves once the context is `running` (at once if it is). Rejects with an error when `dispose()` or an external close of the context ("closed") comes first. Pair with `resume()` or `autoStart` from a user gesture. It reads the state untracked, so calling it inside an effect does not subscribe the effect.                                                                                                                                                                                                                                                                                                                                                                           |
| `suspend()`        | Suspends the context and holds it: an explicit `suspend()` (a Stop button) means "stay quiet", so `autoStart` gestures leave the context suspended until `resume()` runs and clears the hold. A context that is suspended for another reason, such as the browser not allowing audio yet or an interruption, still resumes on the first gesture. Rejects with `InvalidStateError` after `dispose()`; a call still awaiting the context when it closes leaves the state "closed". It reads the state untracked, so calling it inside an effect does not subscribe the effect.                                                                                                                 |
| `resume()`         | Resumes the context, and lifts the hold a `suspend()` placed on `autoStart`; call it from a user gesture. Resolves at once when already running, so it is safe to call on every command. It checks the real `context.state`, not the mirror, so it reliably means "make sure the context is running now". A suspended context's `currentTime` is frozen: when the gesture that starts audio also issues a command, `await resume()` first, then run the command. Rejects with `InvalidStateError` after `dispose()`; a call still awaiting the context when it closes leaves the state "closed". It reads the state untracked, so calling it inside an effect does not subscribe the effect. |
| `register()`       | Disposes `processor` with the engine; returns it. A processor registered after disposal is disposed at once. A processor that is disposed on its own (a module removed from a patch) leaves the engine by itself, so repeated add and remove cycles do not accumulate processors.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `unregister()`     | Releases `processor` without disposing it; the engine stops disposing it with itself. Use it for a processor that moves to another owner or outlives the engine. A processor that was never registered is ignored; returns it.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `autoStart()`      | Calls `resume()` on the first of `options.events` (default `click`, `keydown`, `touchstart`) fired on `target` while the context is not running. It re-arms when the state later drops from `running` (a phone in the background, for example), but not after the app's own `suspend()`: that hold lasts until `resume()`, so a Stop button is not undone by the next click. It disarms for good when the engine is disposed. Returns a function that stops it and removes any armed listeners. This is the engine-side primitive behind `@audiorective/react`'s `EngineProvider` and `@audiorective/threejs`'s `attach()`; use it directly in frameworks without a wrapper.                 |
| `dispose()`        | Disposes registered processors, graphs, keyed sets and meters, and closes a context the engine created. Safe to call twice. It rejects any pending `untilReady()`. Processors registered and graphs built after it are disposed at once, including setup results returned after an abort. Only top-level `AudioProcessor` values returned by a `createEngine` setup are registered; the engine does not dispose a plain object that owns processors.                                                                                                                                                                                                                                         |
| `[Symbol.dispose]` | Calls `dispose()`, so an engine works with `using`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

A set of disposable values kept equal to a list of data, by key: the node counterpart of `defineGraph`'s edge diff. Made by `AudioEngine.keyed`.

```typescript fragment: generated from the declarations
interface Keyed<V> {
  get(key: string): V | undefined;
  values(): readonly V[];
  dispose(): void;
}
```

| Member      | What it does                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| `get()`     | The value for `key`, or undefined. Tracked: an effect that calls it runs again when the set of keys changes.           |
| `values()`  | Every value, in the order of the list. Tracked like `get`.                                                             |
| `dispose()` | Disposes every value now and stops following the list. Safe to call twice; the engine calls it on its own `dispose()`. |

What `AudioEngine.resources()` counts.

```typescript fragment: generated from the declarations
interface EngineResources {
  processors: number;
  edges: number;
}
```

| Member       | What it does                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `processors` | Processors registered with the engine and not yet disposed or unregistered.                                                   |
| `edges`      | Edges held by the engine's graphs (`defineGraph`) and by `AudioProcessor.connect` on its context; a refused edge is not held. |

```typescript fragment: generated from the declarations
interface AudioEngineOptions {
  signal?: AbortSignal;
}
```

| Member   | What it does                           |
| -------- | -------------------------------------- |
| `signal` | Aborting the signal calls `dispose()`. |

<!-- /api -->

### createEngine

<!-- api: core createEngine -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Builds an `AudioEngine`, runs `setup(context, helpers)` once, registers every `AudioProcessor` in the returned object and returns it with the engine as `core`. Your own properties stay top-level and typed, and the engine lifecycle is under `.core`. `core` is the one reserved key: returning it is a compile-time type error and a runtime throw. `setup` is synchronous: load decoded buffers first and call `createEngine` afterwards. The one-argument form `createEngine((ctx) => ...)` works, since `helpers` is a second argument. Only values that are `AudioProcessor` instances at the top level of the returned object are registered, and `engine.core.dispose()` disposes exactly those. A processor nested in another object (a plain composite such as a drum machine) is not registered, and neither is the composite: return it beside its processors, and tear down its own non-audio state (cells, timers, a `Clock`) yourself. A processor you build later joins with `engine.core.register(processor)`. Throws `EngineEnvironmentError` when the environment has no `AudioContext` constructor. Passing your own `options.context` skips that check, which is how you run against a mock or a host-provided context. The throw happens before `setup` runs, so a failed call leaves no partly built graph. `options.signal` aborting disposes the engine.

```typescript fragment: generated from the declarations
function createEngine<T extends Record<string, unknown>>(
  setup: (context: AudioContext, helpers: EngineSetupHelpers) => ValidSetupReturn<T>,
  options?: {
    context?: AudioContext;
    signal?: AbortSignal;
  },
): T & {
  core: AudioEngine;
};
```

<!-- /api -->

### EngineEnvironmentError

<!-- api: core EngineEnvironmentError -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Thrown by the `AudioEngine` constructor, and so by `createEngine`, when no `AudioContext` constructor exists and no context was supplied, in place of a bare `ReferenceError: AudioContext is not defined`; the message names the fix. With no `window` (a server or build-time render), render the audio subtree client-only so its modules never run on the server. With a `window` but no Web Audio (jsdom, for instance), pass a context explicitly or run in a browser.

```typescript fragment: generated from the declarations
class EngineEnvironmentError extends Error {
  constructor(message: string);
}
```

<!-- /api -->

### Event types

<!-- api: core CancellableEvent BeatTiming ScheduledEvent TimedEvent BeatEvent TimedBeatEvent SecondsOf -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

A consumer-owned audio event that a scheduler may revoke after a transport or edit change. `Clock`'s `window.own(event, when)` accepts one (`@audiorective/clock` re-exports the type). A core `Voice` is not one; wrap it as the Clock docs show.

```typescript fragment: generated from the declarations
interface CancellableEvent {
  cancel(time?: number): void;
  onEnded(listener: () => void): void;
}
```

| Member      | What it does                                                                                                                                                                                                            |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cancel()`  | `time` is the audio-context time, in seconds, the retraction takes effect (a scheduler's `cancelFrom(time)`, or now for a transport change or refresh); an event that is already sounding may stop at it. Omitted: now. |
| `onEnded()` | Registers a notification when the owned event finishes or is cancelled.                                                                                                                                                 |

Converts between beats and absolute audio-context time. `Timeline` satisfies it, `applyEventTransforms` uses it for the unit conversions, and `StepSequencer.schedule(window, timing)` and `ClipLauncher.schedule(window, timing)` take it.

```typescript fragment: generated from the declarations
type BeatTiming = Readonly<{
  beatToTime(beat: number): number;
  timeToBeat(time: number): number;
}>;
```

| Member       | What it does                                                        |
| ------------ | ------------------------------------------------------------------- |
| `beatToTime` | Maps a quarter-note beat position to absolute AudioContext seconds. |
| `timeToBeat` | Beat at absolute audio-context `time` (seconds).                    |

The one field every scheduler's outgoing event has: the absolute audio-context time it sounds. This is the seconds form of an event, what a scheduler triggers. Because it is a distinct type from the beat form, a trigger's event type says "final, clamped, seconds".

```typescript fragment: generated from the declarations
type ScheduledEvent = Readonly<{
  when: number;
}>;
```

| Member | What it does                                             |
| ------ | -------------------------------------------------------- |
| `when` | Absolute AudioContext seconds at which the event sounds. |

A scheduled event that also has a length (`duration`, seconds) and a level (`velocity`, 0..1), such as a note or a hit.

```typescript fragment: generated from the declarations
type TimedEvent = ScheduledEvent &
  Readonly<{
    duration: number;
    velocity: number;
  }>;
```

| Member     | What it does                                                      |
| ---------- | ----------------------------------------------------------------- |
| `when`     | Absolute AudioContext seconds at which the event sounds.          |
| `duration` | Positive event length in seconds.                                 |
| `velocity` | Normalized strike strength, 0..1; transforms discard events at 0. |

The one field every event has inside a transform pipeline: the beat it sounds at, before it is mapped to audio time. A scheduler whose events have no duration or velocity (a clip launch) uses `BeatEvent` and the same transform contract.

```typescript fragment: generated from the declarations
type BeatEvent = Readonly<{
  beat: number;
}>;
```

| Member | What it does                                           |
| ------ | ------------------------------------------------------ |
| `beat` | Quarter-note beat position; 0 is the transport origin. |

A beat event that also has a length in beats and a level, such as a step hit. Its seconds form is a `TimedEvent`.

```typescript fragment: generated from the declarations
type TimedBeatEvent = BeatEvent &
  Readonly<{
    durationBeats: number;
    velocity: number;
  }>;
```

| Member          | What it does                                                      |
| --------------- | ----------------------------------------------------------------- |
| `beat`          | Quarter-note beat position; 0 is the transport origin.            |
| `durationBeats` | Positive event length in quarter-note beats.                      |
| `velocity`      | Normalized strike strength, 0..1; transforms discard events at 0. |

The seconds form of a beat event, which is what a scheduler triggers and what a `unit: "second"` transform sees: `beat` becomes `when` and `durationBeats`, when present, becomes `duration`. Every other field is unchanged.

```typescript fragment: generated from the declarations
type SecondsOf<E extends BeatEvent> = Readonly<
  Omit<E, "beat" | "durationBeats"> &
    ScheduledEvent &
    (E extends {
      durationBeats: number;
    }
      ? {
          duration: number;
        }
      : unknown)
>;
```

| Member | What it does                                             |
| ------ | -------------------------------------------------------- |
| `when` | Absolute AudioContext seconds at which the event sounds. |

<!-- /api -->

### Event transforms

<!-- api: core EventTransform EventTransformUnit EventTransformContext EventTransformInput applyEventTransforms Random HitTiming resolveHitEdit hash01 -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

A pluggable, data-shaped step between a scheduler's computed events and the audio it triggers. By default (`unit` absent or `"beat"`) it reads and returns beat events, so moves such as swing are tempo-independent beat arithmetic. With `unit: "second"` it reads and returns the same events in seconds (`when`, `duration`), for adjustments that are really about time, such as millisecond jitter; the result is mapped back to beats for the next transform. `apply` is pure: it keeps no state across windows and never triggers or cancels audio. It is data-shaped (`id`, serializable `params`, a pure `apply`) so it can be saved later.

```typescript fragment: generated from the declarations
type EventTransform<E extends BeatEvent = BeatEvent> = Readonly<{
  id: string;
  params?: Readonly<Record<string, unknown>>;
}> &
  (
    | Readonly<{
        unit?: "beat";
        apply(events: readonly E[], context: EventTransformContext): readonly E[];
      }>
    | Readonly<{
        unit: "second";
        apply(events: readonly SecondsOf<E>[], context: EventTransformContext): readonly SecondsOf<E>[];
      }>
  );
```

| Member   | What it does                                                                                                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`     | Stable transform identifier used to attribute validation errors.                                                                                                                                    |
| `params` | Serializable transform settings; omitted when the transform has none.                                                                                                                               |
| `unit`   | Input/output coordinates in quarter-note beats; omission selects this default variant. Input/output coordinates in absolute AudioContext seconds; required for this variant.                        |
| `apply`  | Pure beat-event mapping; returns valid quarter-note positions and durations without triggering audio. Pure seconds-event mapping; returns valid audio times and durations without triggering audio. |

The unit of the events a transform reads and returns: `"beat"` (the default) or `"second"`.

```typescript fragment: generated from the declarations
type EventTransformUnit = "beat" | "second";
```

| Member              | What it does                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toString`          | Returns a string representation of a string.                                                                                                                                                                                                                                                                                                                                                                  |
| `charAt`            | Returns the character at the specified index.                                                                                                                                                                                                                                                                                                                                                                 |
| `charCodeAt`        | Returns the Unicode value of the character at the specified location.                                                                                                                                                                                                                                                                                                                                         |
| `concat`            | Returns a string that contains the concatenation of two or more strings.                                                                                                                                                                                                                                                                                                                                      |
| `indexOf`           | Returns the position of the first occurrence of a substring.                                                                                                                                                                                                                                                                                                                                                  |
| `lastIndexOf`       | Returns the last occurrence of a substring in the string.                                                                                                                                                                                                                                                                                                                                                     |
| `localeCompare`     | Determines whether two strings are equivalent in the current locale. Determines whether two strings are equivalent in the current or specified locale.                                                                                                                                                                                                                                                        |
| `match`             | Matches a string with a regular expression, and returns an array containing the results of that search. Matches a string or an object that supports being matched against, and returns an array containing the results of that search, or null if no matches are found.                                                                                                                                       |
| `replace`           | Replaces text in a string, using a regular expression or search string. Passes a string and {@linkcode replaceValue} to the `[Symbol.replace]` method on {@linkcode searchValue}. This method is expected to implement its own replacement algorithm. Replaces text in a string, using an object that supports replacement within a string.                                                                   |
| `search`            | Finds the first substring match in a regular expression search.                                                                                                                                                                                                                                                                                                                                               |
| `slice`             | Returns a section of a string.                                                                                                                                                                                                                                                                                                                                                                                |
| `split`             | Split a string into substrings using the specified separator and return them as an array.                                                                                                                                                                                                                                                                                                                     |
| `substring`         | Returns the substring at the specified location within a String object.                                                                                                                                                                                                                                                                                                                                       |
| `toLowerCase`       | Converts all the alphabetic characters in a string to lowercase.                                                                                                                                                                                                                                                                                                                                              |
| `toLocaleLowerCase` | Converts all alphabetic characters to lowercase, taking into account the host environment's current locale.                                                                                                                                                                                                                                                                                                   |
| `toUpperCase`       | Converts all the alphabetic characters in a string to uppercase.                                                                                                                                                                                                                                                                                                                                              |
| `toLocaleUpperCase` | Returns a string where all alphabetic characters have been converted to uppercase, taking into account the host environment's current locale.                                                                                                                                                                                                                                                                 |
| `trim`              | Removes the leading and trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                    |
| `length`            | Returns the length of a String object.                                                                                                                                                                                                                                                                                                                                                                        |
| `substr`            | Gets a substring beginning at the specified location and having the specified length.                                                                                                                                                                                                                                                                                                                         |
| `valueOf`           | Returns the primitive value of the specified object.                                                                                                                                                                                                                                                                                                                                                          |
| `codePointAt`       | Returns a nonnegative integer Number less than 1114112 (0x110000) that is the code point value of the UTF-16 encoded code point starting at the string element at position pos in the String resulting from converting this object to a String. If there is no element at that position, the result is undefined. If a valid UTF-16 surrogate pair does not begin at pos, the result is the code unit at pos. |
| `includes`          | Returns true if searchString appears as a substring of the result of converting this object to a String, at one or more positions that are greater than or equal to position; otherwise, returns false.                                                                                                                                                                                                       |
| `endsWith`          | Returns true if the sequence of elements of searchString converted to a String is the same as the corresponding elements of this object (converted to a String) starting at endPosition – length(this). Otherwise returns false.                                                                                                                                                                              |
| `normalize`         | Returns the String value result of normalizing the string into the normalization form named by form as specified in Unicode Standard Annex #15, Unicode Normalization Forms.                                                                                                                                                                                                                                  |
| `repeat`            | Returns a String value that is made from count copies appended together. If count is 0, the empty string is returned.                                                                                                                                                                                                                                                                                         |
| `startsWith`        | Returns true if the sequence of elements of searchString converted to a String is the same as the corresponding elements of this object (converted to a String) starting at position. Otherwise returns false.                                                                                                                                                                                                |
| `anchor`            | Returns an `<a>` HTML anchor element and sets the name attribute to the text value                                                                                                                                                                                                                                                                                                                            |
| `big`               | Returns a `<big>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `blink`             | Returns a `<blink>` HTML element                                                                                                                                                                                                                                                                                                                                                                              |
| `bold`              | Returns a `<b>` HTML element                                                                                                                                                                                                                                                                                                                                                                                  |
| `fixed`             | Returns a `<tt>` HTML element                                                                                                                                                                                                                                                                                                                                                                                 |
| `fontcolor`         | Returns a `<font>` HTML element and sets the color attribute value                                                                                                                                                                                                                                                                                                                                            |
| `fontsize`          | Returns a `<font>` HTML element and sets the size attribute value                                                                                                                                                                                                                                                                                                                                             |
| `italics`           | Returns an `<i>` HTML element                                                                                                                                                                                                                                                                                                                                                                                 |
| `link`              | Returns an `<a>` HTML element and sets the href attribute value                                                                                                                                                                                                                                                                                                                                               |
| `small`             | Returns a `<small>` HTML element                                                                                                                                                                                                                                                                                                                                                                              |
| `strike`            | Returns a `<strike>` HTML element                                                                                                                                                                                                                                                                                                                                                                             |
| `sub`               | Returns a `<sub>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `sup`               | Returns a `<sup>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `padStart`          | Pads the current string with a given string (possibly repeated) so that the resulting string reaches a given length. The padding is applied from the start (left) of the current string.                                                                                                                                                                                                                      |
| `padEnd`            | Pads the current string with a given string (possibly repeated) so that the resulting string reaches a given length. The padding is applied from the end (right) of the current string.                                                                                                                                                                                                                       |
| `trimEnd`           | Removes the trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                |
| `trimStart`         | Removes the leading white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                 |
| `trimLeft`          | Removes the leading white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                 |
| `trimRight`         | Removes the trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                |
| `matchAll`          | Matches a string with a regular expression, and returns an iterable of matches containing the results of that search.                                                                                                                                                                                                                                                                                         |
| `replaceAll`        | Replace all instances of a substring in a string, using a regular expression or search string.                                                                                                                                                                                                                                                                                                                |
| `at`                | Returns a new String consisting of the single UTF-16 code unit located at the specified index.                                                                                                                                                                                                                                                                                                                |
| `__@iterator@465`   | Iterator                                                                                                                                                                                                                                                                                                                                                                                                      |

What a transform receives alongside its events: `now`, `timing` and the two random sources.

```typescript fragment: generated from the declarations
type EventTransformContext = Readonly<{
  now: number;
  timing: BeatTiming;
  random: () => number;
  randomFor(event: object, key?: number | string): number;
}>;
```

| Member      | What it does                                                                                                                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `now`       | Earliest position an event may sound, in the transform's own unit: beats for a beat transform, audio-context seconds for a seconds transform. `applyEventTransforms` takes it in seconds.                                                                   |
| `timing`    | Beat to seconds mapping for the scheduler's transport.                                                                                                                                                                                                      |
| `random`    | The scheduler's sequential random source. Each call advances a stream, so a re-queued window draws different numbers: use it only where the result may change when events are rescheduled. Prefer `randomFor`.                                              |
| `randomFor` | A number in [0, 1) that is a pure function of the event's identity (the scheduler's `keyOf`) and `key`, so the same event gets the same number in every window, re-queue and seek. Pass different `key`s to draw several independent numbers for one event. |

What a scheduler passes to `applyEventTransforms`: the context minus `randomFor`, which is built from `seed` and `keyOf`. `keyOf` returns the event's stable identity (for example lane, loop and step counter) from fields that survive a transform's `{ ...event }` copy; without it the event's `beat` (or `when`) is the identity, which is stable only while no earlier transform moves it. `seed` defaults to 0.

```typescript fragment: generated from the declarations
type EventTransformInput = Omit<EventTransformContext, "randomFor"> &
  Readonly<{
    seed?: number;
    keyOf?: (event: never) => number | string;
  }>;
```

| Member   | What it does                                                                                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `now`    | Earliest position an event may sound, in the transform's own unit: beats for a beat transform, audio-context seconds for a seconds transform. `applyEventTransforms` takes it in seconds.                      |
| `timing` | Beat to seconds mapping for the scheduler's transport.                                                                                                                                                         |
| `random` | The scheduler's sequential random source. Each call advances a stream, so a re-queued window draws different numbers: use it only where the result may change when events are rescheduled. Prefer `randomFor`. |
| `seed`   | Deterministic random seed; defaults to 0.                                                                                                                                                                      |
| `keyOf`  | Stable event identity for repeatable randomness; defaults to its beat or audio time.                                                                                                                           |

Run `transforms` in order over beat `events` and enforce the socket rules, returning seconds events. Each transform reads events in its `unit` (beats by default); events are converted through `context.timing` only where the unit changes. Each output is validated and attributed to its transform `id`, and events with `velocity` 0 are dropped. After the last transform the events are converted to seconds and one earlier than `context.now` (seconds) is moved to `now`. `durationBeats`/`duration` and `velocity` are checked only on events that have them. `events` are beat events and `context.now` is in seconds. A seconds transform gets the events as `when` and `duration`, and its output is mapped back to `beat` and `durationBeats` before the next beat transform, so consecutive transforms of one unit never round-trip. Throws `Event transform "<id>" ...` naming the transform for an output with a non-finite `beat` (`when` for a seconds transform), a `durationBeats` (`duration`) that is not a finite number above 0, a `velocity` outside 0..1, or a `unit` other than `"beat"` or `"second"`. The scheduler then triggers and owns every returned event. `StepSequencer` uses it.

```typescript fragment: generated from the declarations
function applyEventTransforms<E extends BeatEvent>(
  events: readonly E[],
  transforms: readonly EventTransform<E>[],
  context: EventTransformInput,
): SecondsOf<E>[];
```

A number in [0, 1) fixed by the seed, the event and `key`: the same event gets the same number in every window, re-queue, seek and loop pass.

```typescript fragment: generated from the declarations
type Random = (key?: number | string) => number;
```

The timing fields of an event a per-event `transform` may move: absolute audio seconds and the beat position, and the length in seconds and in beats.

```typescript fragment: generated from the declarations
type HitTiming = Readonly<{
  when: number;
  duration: number;
  beat: number;
  durationBeats: number;
}>;
```

| Member          | What it does                                                                  |
| --------------- | ----------------------------------------------------------------------------- |
| `when`          | Absolute AudioContext seconds at which the hit sounds.                        |
| `duration`      | Positive sounding length in seconds.                                          |
| `beat`          | Quarter-note beat position; beat edits take precedence over audio-time edits. |
| `durationBeats` | Positive sounding length in quarter-note beats.                               |

Resolves what a per-event `transform` returned against the event it was given. Beats win: a changed `beat` or `durationBeats` is mapped through `timing`, then any `when` / `duration` delta is added; a changed `when` or `duration` alone moves the event in seconds and updates its beats. Throws `Event transform "transform" returned an event without a finite "beat"` (likewise `when`, `durationBeats`) for a bad value. `StepSequencer` and `MidiClip` share it.

```typescript fragment: generated from the declarations
function resolveHitEdit(hit: HitTiming, result: HitTiming, timing: BeatTiming): HitTiming;
```

A pure, fast hash of `parts` to a number in [0, 1): the same parts always give the same number and nearby parts give unrelated ones. Numbers (integers or floats, including `NaN` and infinities) and strings are accepted; order matters, and `1` and `"1"` differ. It is a 32-bit MurmurHash3-style mix with a final avalanche, so it has 32 bits of resolution and is not cryptographic. Use it to make randomness a function of an event's position instead of a stateful stream.

```typescript fragment: generated from the declarations
function hash01(...parts: readonly (number | string)[]): number;
```

<!-- /api -->

### withCancel

<!-- api: core withCancel -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Pair a scheduled event with the extra scheduling it needed, so a cancel retracts both. The returned event's `cancel(time?)` forwards the optional audio-time boundary to `event`, then runs `undo` once; later calls do nothing. `onEnded` passes through to `event`. Cancelling does not run `undo` for an event that already ended on its own. With `event` null (an instrument that made no sound) there is nothing to cancel: it ends when cancelled, and `undo` still runs. Use it when a trigger does more than start a sound, such as scheduling a filter change: a scheduler that cancels and re-triggers pending events (a Clock `refresh()`, a stop, a `StepSequencer.reset()`) then retracts the extra scheduling too.

```typescript fragment: generated from the declarations
function withCancel(event: CancellableEvent | null, undo: () => void): CancellableEvent;
```

<!-- /api -->

### registerWorklet

<!-- api: core registerWorklet WorkletUnavailableError -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Loads a worklet module into `ctx` once per (context, name). Concurrent and repeated calls share the first load. The source is served from a Blob URL, so no bundler configuration is needed. A failed load can be retried. Rejects with `WorkletUnavailableError` when the context has no `audioWorklet`. Packages and apps that ship their own worklet use this instead of calling `addModule` themselves; `@audiorective/effects` re-exports it. A registration belongs to one context, so a rebuilt context needs every worklet registered again.

```typescript fragment: generated from the declarations
function registerWorklet(ctx: BaseAudioContext, name: string, source: string): Promise<void>;
```

Thrown by `registerWorklet` when the context has no `audioWorklet` (insecure origin or an old browser). `@audiorective/effects` re-exports it.

```typescript fragment: generated from the declarations
class WorkletUnavailableError extends Error {
  constructor(name: string);
}
```

<!-- /api -->
