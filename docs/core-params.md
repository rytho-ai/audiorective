---
title: Params and State
---

A param is one value that your UI and your audio share, such as a volume or a filter cutoff. This page covers params, schedulable params, cells for structured state, and the reactive helpers that watch them.

## Concepts

### The `.value` Pattern

Wraps alien-signals with a `.value` property matching Web Audio API conventions — `gainNode.gain.value = 0.5` and `synth.volume.value = 0.5` are identical patterns. The `$` property exposes the raw `SignalAccessor<T>` (callable: `$()` to read, `$(value)` to write) for framework adapters.

### Parameter Types

Two param types, opt-in scheduling:

- **`Param<T>`** — reactive signal with `.value` getter/setter. The default for all params. Used for BPM, step position, boolean flags, string enums, or any value that's set immediately.
- **`SchedulableParam`** — extends `Param<number>` with Web Audio scheduling methods (`linearRampToValueAtTime`, `setTargetAtTime`, etc.). Created when the `param` helper receives `bind: AudioParam`, or via the `schedulableParam` helper.

### When does a param become schedulable?

| Helper call                                           | Result             | Why                                                                               |
| ----------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------- |
| `param({ default: 120 })`                             | `Param<number>`    | Just a reactive number, no scheduling                                             |
| `param({ default: 0.5, bind: gain.gain })`            | `SchedulableParam` | Bind is an AudioParam instance                                                    |
| `schedulableParam({ default: 440 })`                  | `SchedulableParam` | No AudioParam bound; uses a phantom ConstantSourceNode internally                 |
| `param({ default: -6, bind: { param, map, unmap } })` | `SchedulableParam` | AudioParam in another unit; see [Params in another unit](#params-in-another-unit) |
| `param({ default: "sine" })`                          | `Param<string>`    | Non-numeric, always plain Param                                                   |
| `param({ default: "sine", bind: { get, set } })`      | `Param<string>`    | Object bind — reactive sync via effect, not scheduling                            |

### Params in another unit

A param is often not in its `AudioParam`'s unit: a gain in dB over a `GainNode.gain` that takes a linear number, a knob 0..1 over a frequency. Bind it with `{ param, map, unmap }` instead of the bare `AudioParam` and it stays a `SchedulableParam` with its `smoothing` and scheduling:

```typescript fragment: build callback excerpt
const gain = new GainNode(ctx);
// inside the build callback:
level: param({
  default: -6,
  min: -60,
  max: 12,
  unit: "dB",
  bind: { param: gain.gain, map: (dB) => 10 ** (dB / 20), unmap: (g) => 20 * Math.log10(g) },
  smoothing: 0.05,
}),
```

`.value`, `default`, `min`/`max`, `read()` and every scheduling argument are in the param's unit (dB here); `map` converts each value on its way to the `AudioParam` and `unmap` converts what the audio thread holds on its way back (`read()` and the `ParamSync` read-back of a running ramp). A `.value` write glides in the native unit: `setTargetAtTime(map(value), …)`, so a dB drag is an exponential approach in gain, and it does not step. A scheduled call maps its **endpoint** and the browser draws the curve between mapped endpoints in the native unit: `linearRampToValueAtTime` is a straight line in gain (not in dB), `exponentialRampToValueAtTime` is a straight line in dB for a gain (use it for a dB fade), and `setTargetAtTime` approaches the mapped target with the time constant in seconds. `map` must be pure and defined over the param's range; for an exponential ramp it must return a non-zero value of one sign. The old forms (`bind: audioParam`, `bind: { get, set }`) are unchanged. `param.audioParam` stays native: `audioParamTarget(param.audioParam)` and a graph edge into the param work in the native unit and are not converted.

### ParamSync

`ParamSync` keeps the reactive layer in sync with the audio thread. It runs a `requestAnimationFrame` loop that periodically reads `AudioParam.value` back into the signal at a configurable per-param rate (~10 Hz by default).

- Singleton per `AudioContext` via `ParamSync.for(ctx)`
- Auto-starts when the first `SchedulableParam` registers, auto-stops when all unregister
- Each param can have its own `syncInterval` (in milliseconds)

### ConstantSourceNode Scheduling Engine

When `schedulableParam` is called without `bind`, `AudioProcessor` internally creates a `ConstantSourceNode` and delegates scheduling to its `offset` AudioParam. This gives sample-accurate scheduling for free, backed by the browser's native automation engine.

**How it works:** The ConstantSourceNode connects through a per-processor `GainNode(gain=0)` (the silencer) to `ctx.destination`. This keeps the node in an active audio graph (required for automations to evaluate) without producing audible output.

**Why not just disconnect?** A disconnected ConstantSourceNode gets optimized away by the browser — automations stop evaluating and the offset value freezes.

Both scheduling paths (`bind: AudioParam` and unbound `schedulableParam`) use the same API and deliver sample-accurate scheduling via native `AudioParam`.

## ParamBind\<T\>

```typescript
interface ParamBind<T> {
  get?: () => T; // read from external state: seeds the initial value (`default` is the fallback when it returns undefined)
  set?: (value: T) => void; // push to external state (via effect)
}
```

## MappedAudioParam

```typescript
interface MappedAudioParam {
  param: AudioParam; // native target, keeps its own unit
  map: (value: number) => number; // param value -> native, for writes and scheduled values
  unmap: (native: number) => number; // native -> param value, for read() and the read-back of a ramp
}
```

See [Params in another unit](#params-in-another-unit).

## ParamOptions\<T\>

```typescript
interface ParamOptions<T> {
  default: T;
  bind?: ParamBind<T>;
  label?: string; // same fields as ParamSpec
  min?: number;
  max?: number;
  step?: number;
  unit?: string; // free text: "Hz", "s", "dB", "%", or a DAW word such as "hertz"
  scale?: "linear" | "log"; // control travel for `position`; "log" needs min > 0
  display?: (value: T) => string;
  validate?: (value: T) => void; // throws to refuse a value before it is stored
  choices?: readonly T[]; // the only values a non-numeric param accepts; enforced
}
```

## ValueRange, ParamRange and ParamSpec

One set of types describes a numeric parameter's range, so every package that declares one uses the same shape. They are pure data and load without the DOM or an `AudioContext`.

```typescript
type ValueRange = Readonly<{ min: number; max: number }>; // inclusive interval
type ParamRange = ValueRange & Readonly<{ default: number; step?: number }>; // step is an editing hint, not enforced
type ParamSpec = ParamRange & Readonly<{ id: string; label?: string; unit?: string; scale?: "linear" | "log" }>; // a named numeric parameter
```

`toNormalized(spec, value)` and `fromNormalized(spec, t)` map a value to its 0..1 position and back through `min`, `max` and `scale`, and `fromNormalized` snaps to `step`. They take any `{ min, max, scale?, step? }`, so plain data (a `ParamSpec`, a DAW `DeviceParameter` row) gets the same mapping as a `Param` without building one; `Param.position` calls them. A value or position outside the range clamps to the end, a non-finite input gives `NaN`, and a range that is not finite and increasing, or `scale: "log"` without `min > 0`, throws `RangeError`. `formatParamValue(value, unit?)` is the text of a number with its unit ("1.2 kHz", "250 ms", "-6 dB"), also for a bare spec.

A `StepSequencer` lane declares per-step numbers as `params: Record<string, ParamRange>` (a `ParamSpec` without the `id`). `ValueRange` alone types ranges with no default or id: the DAW's effect macro mappings, and the CLAP parameter info in `host.parameterInfo`. To declare your own numeric parameter, write a `ParamSpec` (`{ id: "cutoff", label: "Cutoff", min: 0, max: 1, default: 0.5, step: 0.01 }`) and import the type from `@audiorective/core`.

## Param\<T\>

Basic reactive parameter for any type. Supports optional `bind` for syncing to external state.

```typescript fragment: signature listing, not runnable code
class Param<T> implements Readable<T> {
  readonly $: SignalAccessor<T>;
  get value(): T;
  set value(v: T);
  /** Calls `listener(value)` after each change (not on subscribe unless `immediate`); returns an unsubscribe function. Valid for useSyncExternalStore. */
  subscribe(listener: (value: T) => void, options?: { immediate?: boolean }): () => void;
  dispose(): void; // stops bind effect (no-op if no bind); safe to call twice
  [Symbol.dispose](): void;

  readonly label?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly scale: "linear" | "log"; // "linear" unless given
  readonly defaultValue: T; // the `default` option
  readonly choices?: readonly T[];
  readonly kind: "number" | "choice" | "toggle" | "other";
  position: number; // 0..1 through min, max, scale and step; readable, writable, tracked
  format(value?: T): string; // `display`, else the number with its unit: "1.2 kHz"
  reset(): void; // writes defaultValue
  check(value: unknown): { ok: true; value: T } | { ok: false; message: string }; // would this write be accepted? writes nothing
}
```

**Position, format, check and reset.** One param carries what any view of it needs, so a knob, an MCP tool and a canvas all map the value the same way.

- `kind` is `"choice"` when `choices` is given, `"toggle"` for a boolean `default`, `"number"` for a number `default` and `"other"` for strings and structured values without a list.
- `position` is where the value sits from 0 (`min`) to 1 (`max`), through `scale` (`"log"` spaces equal ratios, for frequencies and times). Reading is tracked, so an `effect` or `useSyncExternalStore` follows it. Writing clamps to 0..1, snaps to `step` and stores through the normal write, so `validate` and `bind` apply. A param without a numeric, finite `min` below `max` (a choice, a toggle, a bare number) has no position: it reads `NaN` and a write throws a `RangeError`.
- `format(value?)` returns the `display` result when the param has one, `"on"` / `"off"` for a toggle, the text of a choice, and otherwise the number with its `unit` and three significant digits: `"1.2 kHz"`, `"250 ms"`, `"-6 dB"`.
- `reset()` writes `defaultValue` (the `default` option, not a `bind.get` seed).
- `check(value)` says whether a write would be accepted and writes nothing. A write enforces only `choices` and `validate`; `check` also reports a wrong type, a number that is not finite and a number outside `min`..`max` (inclusive, nothing clamped). Use it where the writer is not trusted (a text field, an MCP call, a pasted preset) and write `result.value` when `ok`.

**Units.** `unit` is free text, so nothing is renamed. `format` and `formatParamValue` understand the symbols (`"Hz"`, `"s"`, `"ms"`, `"dB"`, `"%"`, `"st"`) and the DAWproject words the DAW uses (`"hertz"`, `"seconds"`, `"decibel"`, `"percent"`, `"semitones"`; `"normalized"` prints as a percentage of 1); any other text follows the number as is. Prefer the symbols on a `Param`, and keep the DAW words where a file format fixes them.

**`choices` versus `min`/`max`.** `min`, `max` and `step` describe a numeric control for a UI and are never enforced: a write outside them is stored (a native `AudioParam` clamps on its own, so refusing here would change what `bind` targets do). `choices` is for a value that has no range, such as a waveform name: it is the whole set of legal values, so it is enforced. A write outside it throws a `RangeError` that lists the choices, before anything is stored, exactly like a `validate` that throws (the value and the `bind` target stay unchanged), and `validate` still runs for listed values. The list must be non-empty and include `default`, checked at construction; the param keeps a frozen copy as `param.choices` so a UI or an agent tool can offer the list. Do not combine it with `min`/`max`.

When `bind.set` is provided, an internal effect pushes value changes to the target. Call `dispose()` to stop it. `min` and `max` are not enforced; to refuse a value, give `validate`: it runs on the initial value and before every `.value` or `$(x)` write, and a write it throws on is not stored and never reaches `bind.set` (the built-in effects use it for values their audio nodes cannot take, such as NaN). When `bind.get` is provided, the param starts from `bind.get()` rather than `default` (`default` still applies if the getter returns `undefined`); it is read once at construction, and later changes to the external state are not polled.

## SchedulableParamOptions

```typescript
interface SchedulableParamOptions extends ParamOptions<number> {
  audioParam: AudioParam;
  audioContext: AudioContext;
  syncInterval?: number; // ms, default 100 (~10Hz)
  smoothing?: number; // seconds a .value write takes to settle; default 0 (jump)
  map?: { to(value: number): number; from(native: number): number }; // param unit <-> AudioParam unit; the `param` helper builds it from `bind: { param, map, unmap }`
}
```

## SchedulableParam

Numeric parameter with Web Audio scheduling methods. All scheduling methods return `this` for chaining.

```typescript fragment: signature listing, not runnable code
class SchedulableParam extends Param<number> {
  /** Fires on every change, including while a scheduled ramp moves the value. */
  subscribe(listener: (value: number) => void, options?: { immediate?: boolean }): () => void;
  read(): number; // read directly from AudioParam (realtime)
  syncFromAudio(): void; // pull AudioParam value into signal
  rebind(audioParam: AudioParam, opts?: { reassert?: boolean }): void; // re-point at a new AudioParam

  setValueAtTime(value: number, startTime: number): this;
  linearRampToValueAtTime(value: number, endTime: number): this;
  exponentialRampToValueAtTime(value: number, endTime: number): this;
  setTargetAtTime(target: number, startTime: number, timeConstant: number): this;
  cancelScheduledValues(cancelTime: number): this;
  cancelAndHoldAtTime(cancelTime: number): this;

  dispose(): void; // unregisters from ParamSync
}
```

**Raw writes.** `$(x)` and `.value = x` are the same write: both update the signal and the backing `AudioParam`. With `smoothing > 0` (an option, or the writable `param.smoothing`) that write moves the `AudioParam` with `setTargetAtTime(x, currentTime + 0.01, smoothing / 5)` instead of jumping, so a dragged control does not click; the first value (the `default`), `rebind()` and the scheduling methods are never smoothed. The default is `0`, the native `AudioParam` behaviour. The `param` and `schedulableParam` build helpers accept `smoothing` too. `$()` reads are unchanged. Only `syncFromAudio()` updates the signal without writing back, so a ParamSync read-back never overwrites a value you set through `$`. It also leaves the signal alone while the `AudioParam` holds the 32-bit twin of it (`1234.5678` reads back as `1234.5677490234375`): the number you wrote stays, and a subscriber is told only when the audio thread moved the value (a ramp, an automation).

**`read()` vs `.value`:** `.value` returns the signal's last-synced value (updated by `ParamSync` at ~10Hz). `read()` returns the live `AudioParam.value` directly — more accurate during active automations, but doesn't trigger reactive updates.

**`rebind()`:** re-points the param at a different `AudioParam`, keeping the same `SchedulableParam` instance (and its reactive `.value`/`$` surface). For sources whose node is recreated on each restart — an `AudioBufferSourceNode` is one-shot, so each `start()` makes a fresh `playbackRate`. `ParamSync` is keyed on the param, not the AudioParam, so `read()`/`syncFromAudio()` follow automatically with no re-registration; automation queued on the old (dead) node is gone, which is the desired semantics. `reassert` (default `true`) mirrors the current value onto the new param. Used internally by `BufferPlayer`.

## Automation Gotchas

- Always anchor with `setValueAtTime(currentValue, now)` before any ramp — otherwise the ramp starts from whatever value the AudioParam holds at the _previous_ scheduled point, not "now".
- Call `cancelScheduledValues(now)` before starting a new automation sequence if previous automations may still be queued.
- Don't bind a volume `Param` directly to an envelope gain node — use a separate gain. Otherwise envelope writes and volume writes fight for the same `AudioParam`.

## ParamSync

```typescript fragment: signature listing, not runnable code
const DEFAULT_SYNC_INTERVAL_MS = 100; // ~10Hz

class ParamSync {
  static for(ctx: BaseAudioContext): ParamSync; // singleton per context
  register(param: SchedulableParam, intervalMs?: number): void;
  unregister(param: SchedulableParam): void;
  get size(): number;
  get running(): boolean;
}
```

`SchedulableParam` auto-registers/unregisters on construction/dispose — you rarely need to use `ParamSync` directly.

## Readable\<T\>

Shared interface for anything that can be read and tracked: `Param<T>`, `Cell<T>` and `ReadonlyCell<T>` satisfy it. React's `useValue` accepts any of them.

```typescript
interface Readable<T> {
  readonly $: () => T;
  readonly value: T;
  /** Calls `listener(value)` after each change (not on subscribe unless `immediate`); returns an unsubscribe function. Valid for useSyncExternalStore. */
  subscribe(listener: (value: T) => void, options?: { immediate?: boolean }): () => void;
}
```

## `subscribe(listener, options?)`

`Cell`, `ReadonlyCell`, `Param` and `SchedulableParam` share one subscription method: `subscribe(listener, { immediate? })` calls `listener(value)` after each change and returns a function that unsubscribes. With `immediate: true` it also calls the listener once with the current value at subscribe time. Several writes in one `batch` call it once with the final value, and a write that leaves the value unchanged does not call it.

```typescript
const stop = synth.params.volume.subscribe((v) => label.set(v.toFixed(2)), { immediate: true });
// ...later
stop();
```

`subscribe` is a bound method, so it can be passed on directly, for example as the first argument of React's `useSyncExternalStore(cell.subscribe, () => cell.value)`. The listener runs outside tracking: what it reads does not subscribe it to anything, and a subscription made inside an `effect` is not torn down when that effect re-runs. On a `SchedulableParam` it fires on every change, including while a scheduled ramp moves the value (the `ParamSync` read-back updates the signal at its sync interval, 100 ms by default), so a UI bound with `subscribe` follows an automation without polling. The audio thread only advances a param whose node is part of a running graph, so a ramp on a node that nothing pulls does not move the value.

## Cell\<T\>

Reactive container for structured/complex data. Uses Immer `produce` for ergonomic immutable updates via `.update()`. Usable standalone, or attached to an `AudioProcessor` via the `cell` build helper, in which case it appears in the processor's `cells` registry.

```typescript fragment: signature listing, not runnable code
class Cell<T> implements Readable<T> {
  readonly $: SignalAccessor<T>;
  get value(): T;
  set value(v: T);
  /** Calls `listener(value)` after each change (not on subscribe unless `immediate`); returns an unsubscribe function. Valid for useSyncExternalStore. */
  subscribe(listener: (value: T) => void, options?: { immediate?: boolean }): () => void;
  update(recipe: (draft: Draft<T>) => void): void;
}

function cell<T>(initial: T, options?: CellOptions<T>): Cell<T>;
interface CellOptions<T> {
  validate?: (value: T) => void; // throws to refuse a value before it is stored
}
```

`validate` runs on the initial value and before every `.value`, `$(x)` or `update` write; a write it throws on leaves the cell unchanged and notifies no one. The `cell` build helper takes the same options.

**Example:**

```typescript
import { cell } from "@audiorective/core";

interface StepPattern {
  steps: boolean[];
  velocity: number[];
}

const pattern = cell<StepPattern>({
  steps: Array(16).fill(false),
  velocity: Array(16).fill(0.8),
});

pattern.update((draft) => {
  draft.steps[0] = true;
  draft.steps[4] = true;
  draft.velocity[4] = 1.0;
});

pattern.value; // { steps: [true, false, false, false, true, ...], velocity: [...] }
```

`update` runs the recipe through Immer `produce`. A recipe may mutate the draft or return a replacement value, never both. An expression-bodied arrow does both when it mutates and returns the draft, as `Object.assign` does, and Immer throws `An immer producer returned a new value *and* modified its draft. Either return a new value *or* modify the draft.` Use a block body so the arrow returns nothing:

```typescript
pattern.update((p) => Object.assign(p, patch)); // throws: mutates the draft and returns it
pattern.update((p) => {
  Object.assign(p, patch); // ok: block body returns undefined
});
```

To replace the whole value, assign `pattern.value = next` instead.

## ReadonlyCell\<T\>

A tracked view that cannot be written: `.value` has no setter, `$` takes no argument, and there is no `.update()`. Use it for state that may only change through its owner's methods, because the change needs validation, playback, or cancellation. The owner keeps the writable `Cell` private and registers the view.

```typescript fragment: signature listing, not runnable code
class ReadonlyCell<T> implements Readable<T> {
  readonly $: () => T;
  get value(): T;
  /** Calls `listener(value)` after each change (not on subscribe unless `immediate`); returns an unsubscribe function. Valid for useSyncExternalStore. */
  subscribe(listener: (value: T) => void, options?: { immediate?: boolean }): () => void;
}

function readonlyCell<T>(source: Cell<T> | (() => T)): ReadonlyCell<T>;
```

Pass a `Cell` to view it, or a function to view a value derived from other cells and params. A derived view re-runs its readers only when its own value changes. A writable `Cell` is not assignable where a `ReadonlyCell` is declared, so the owner has to opt in with `readonlyCell(...)`.

```typescript fragment: intentional invalid example
class Looper extends AudioProcessor<{}, { region: ReadonlyCell<Region | null> }> {
  private readonly _region: Cell<Region | null>;

  constructor(ctx: AudioContext) {
    const region = cell<Region | null>(null); // a local, like audio nodes, so the build callback can close over it
    super(ctx, () => ({ params: {}, cells: { region: readonlyCell(region) } }));
    this._region = region;
  }

  setRegion(next: Region | null) {
    if (next && next.start >= next.end) throw new RangeError("Region must satisfy start < end.");
    this._region.value = next;
  }
}

looper.cells.region.value; // tracked read
looper.cells.region.value = r; // type error, and throws: use looper.setRegion(r)
```

## effect, computed, batch and untracked

```typescript fragment: signature listing, not runnable code
function effect(fn: () => void): () => void; // runs now and on every change; returns stop
function computed<T>(fn: () => T): () => T; // cached derived value; call it to read
function batch<T>(fn: () => T): T;
function untracked<T>(fn: () => T): T;
```

`effect` and `computed` are the alien-signals observers, exported from core so an app that is not using a framework binding can observe params and cells without depending on `alien-signals` itself. Call the function `effect` returns to stop it.

`batch` applies several writes as one change: effects run once, after `fn` returns, and never observe a state in between. Use it in an owner method that updates more than one cell. `untracked` runs `fn` without subscribing the surrounding effect to what it reads. Use it for an owner's internal reads, so that calling one of its methods inside an effect does not subscribe that effect to the owner's state.

## Cell vs Param

| Use case                                         | Primitive                                   | Why                                                |
| ------------------------------------------------ | ------------------------------------------- | -------------------------------------------------- |
| Numeric audio value, needs ramps/scheduling      | `Param` (`param`/`schedulableParam` helper) | Backs an `AudioParam`; lives in `processor.params` |
| Simple reactive value (BPM, boolean, enum)       | `Param` (`param` helper)                    | Lightweight; lives in `processor.params`           |
| Structured data (step patterns, presets, config) | `Cell` (`cell` helper or standalone)        | Immer-based `.update()`                            |
| State that doesn't belong to an AudioProcessor   | `Cell` (standalone)                         | Usable anywhere                                    |
| State only the owner's methods may change        | `ReadonlyCell` over a private `Cell`        | Tracked reads; writes go through validation        |

## Usage Examples

### Basic Processor with AudioParam Binding

```typescript
class GainProcessor extends AudioProcessor<{ volume: SchedulableParam }> {
  private readonly _gain: GainNode;

  constructor(ctx: AudioContext) {
    const gain = new GainNode(ctx);
    super(ctx, ({ param }) => ({
      params: { volume: param({ default: 0.5, bind: gain.gain }) },
    }));
    this._gain = gain;
  }

  get output() {
    return this._gain;
  }
}

const proc = new GainProcessor(ctx);
proc.output.connect(ctx.destination);

proc.params.volume.value = 0.8; // immediate
proc.params.volume.linearRampToValueAtTime(0, ctx.currentTime + 2); // 2s fade out
```

### Virtual Schedulable Param (ConstantSourceNode)

```typescript
class Sequencer extends AudioProcessor<{ intensity: SchedulableParam }> {
  constructor(ctx: AudioContext) {
    super(ctx, ({ schedulableParam }) => ({
      // no AudioParam to bind to, but we want sample-accurate scheduling
      params: { intensity: schedulableParam({ default: 0 }) },
    }));
  }

  get output() {
    return undefined;
  }

  schedulePattern(startTime: number) {
    this.params.intensity
      .setValueAtTime(0, startTime)
      .linearRampToValueAtTime(1, startTime + 0.5)
      .linearRampToValueAtTime(0, startTime + 1);
  }
}
```

### Computed Values & Effects

Processor-owned effects and graphs, and an `AutomationBinding` watcher, live until their owner or graph handle is disposed. Creating an owner inside a consumer `effect()` does not make its internal watchers children of that consumer effect; retaining the owner across a rerun or stopping the consumer keeps the owner functional.

`computed()` and `effect()` remain instance methods. They run after `super()` returns, so they can read `this.params` directly:

```typescript
class Metronome extends AudioProcessor<{ bpm: Param<number> }> {
  readonly beatDuration: () => number;

  constructor(ctx: AudioContext) {
    super(ctx, ({ param }) => ({
      params: { bpm: param({ default: 120 }) },
    }));

    this.beatDuration = this.computed(() => 60000 / this.params.bpm.value);

    this.effect(() => {
      console.log("Beat duration:", this.beatDuration(), "ms");
    });
  }

  get output() {
    return undefined;
  }
}

const met = new Metronome(ctx);
// logs: "Beat duration: 500 ms"
met.params.bpm.value = 240;
// logs: "Beat duration: 250 ms"
```

### Object Bind (Non-AudioParam Properties)

```typescript fragment: application sketch; app-specific classes or callbacks omitted
class Synth extends AudioProcessor<{ waveform: Param<OscillatorType> }> {
  private readonly osc: OscillatorNode;

  constructor(ctx: AudioContext) {
    const osc = new OscillatorNode(ctx);
    super(ctx, ({ param }) => ({
      params: {
        waveform: param<OscillatorType>({
          default: "sawtooth",
          bind: {
            get: () => osc.type,
            set: (v) => {
              osc.type = v;
            },
          },
        }),
      },
    }));
    this.osc = osc;
    this.osc.start();
  }

  get output() {
    return this.osc;
  }
}

const synth = new Sampler(ctx, { sound: "C4" });
synth.params.waveform.value = "square"; // effect pushes to osc.type
```

### Standalone Params (Outside AudioProcessor)

```typescript
import { Param, SchedulableParam } from "@audiorective/core";

// simple reactive value
const isPlaying = new Param({ default: false });
isPlaying.value = true;

// param with bind — syncs to external state
const osc = new OscillatorNode(ctx);
const waveform = new Param<OscillatorType>({
  default: "sine",
  bind: {
    set: (v) => {
      osc.type = v;
    },
  },
});
waveform.value = "square"; // pushes to osc.type
waveform.dispose(); // cleanup

// schedulable param bound to an existing AudioParam
const gain = new GainNode(ctx);
const vol = new SchedulableParam({
  default: 0.5,
  audioContext: ctx,
  audioParam: gain.gain,
});
vol.linearRampToValueAtTime(0, ctx.currentTime + 1);
vol.dispose(); // cleanup when done
```
