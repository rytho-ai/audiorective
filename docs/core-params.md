---
title: Params and State
---

A param is one value that your UI and your audio share, such as a volume or a filter cutoff. A cell holds structured state, such as a step pattern. This page explains how they work together; the [Reference](#reference) at the end lists every type and member.

## Params

### The `.value` pattern

A param reads and writes like a native `AudioParam`: `synth.params.volume.value = 0.5` works the same way as `gainNode.gain.value = 0.5`. Reading `.value` inside an effect tracks it, so the UI updates when it changes. `$` is the raw signal for framework adapters: `$()` reads and `$(x)` writes.

### Plain or schedulable

A `Param` is a reactive value that changes at once. A `SchedulableParam` adds the Web Audio scheduling methods, such as `linearRampToValueAtTime`. The `param` helper decides which one you get:

| Helper call                                           | Result             | Why                                                         |
| ----------------------------------------------------- | ------------------ | ----------------------------------------------------------- |
| `param({ default: 120 })`                             | `Param<number>`    | A reactive number, no scheduling                            |
| `param({ default: 0.5, bind: gain.gain })`            | `SchedulableParam` | Bound to an `AudioParam`                                    |
| `param({ default: -6, bind: { param, map, unmap } })` | `SchedulableParam` | Bound to an `AudioParam` in another unit                    |
| `schedulableParam({ default: 440 })`                  | `SchedulableParam` | No `AudioParam`; a hidden `ConstantSourceNode` schedules it |
| `param({ default: "sine" })`                          | `Param<string>`    | Not a number, so never schedulable                          |
| `param({ default: "sine", bind: { get, set } })`      | `Param<string>`    | Synced to a property, not scheduled                         |

### Params in another unit

A param is often not in its `AudioParam`'s unit: a gain in dB over a `GainNode.gain` that takes a linear number. Bind it with `{ param, map, unmap }` and it stays schedulable:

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

Everything you pass in or read back is in the param's unit, dB here. `map` converts each value on its way to the `AudioParam`, and `unmap` converts it back. The browser still draws a ramp in the native unit. So `linearRampToValueAtTime` is a straight line in gain, not in dB; use `exponentialRampToValueAtTime` for a dB fade.

### Binding a property that is not an `AudioParam`

`bind: { get, set }` keeps a param in step with any property, such as an oscillator's type:

```typescript
import { AudioProcessor, type Param } from "@audiorective/core";

class Synth extends AudioProcessor<{ waveform: Param<OscillatorType> }> {
  private readonly osc: OscillatorNode;

  constructor(ctx: AudioContext) {
    const osc = new OscillatorNode(ctx);
    super(ctx, ({ param }) => ({
      params: {
        waveform: param<OscillatorType>({
          default: "sawtooth",
          bind: { get: () => osc.type, set: (v) => (osc.type = v) },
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

const synth = new Synth(ctx);
synth.params.waveform.value = "square"; // sets osc.type
```

### Scheduling without an `AudioParam`

`schedulableParam` without `bind` still schedules sample-accurately. Core creates a `ConstantSourceNode` and schedules its `offset`. The node is wired through a silent gain to the destination, because the browser stops evaluating a disconnected node.

```typescript
import { AudioProcessor, type SchedulableParam } from "@audiorective/core";

class Swell extends AudioProcessor<{ intensity: SchedulableParam }> {
  constructor(ctx: AudioContext) {
    super(ctx, ({ schedulableParam }) => ({
      params: { intensity: schedulableParam({ default: 0 }) },
    }));
  }

  get output() {
    return undefined;
  }

  play(startTime: number) {
    this.params.intensity
      .setValueAtTime(0, startTime)
      .linearRampToValueAtTime(1, startTime + 0.5)
      .linearRampToValueAtTime(0, startTime + 1);
  }
}
```

### How the UI follows a ramp

A ramp runs on the audio thread, where the page cannot see it. `ParamSync` reads each schedulable param back about every 100 ms, so `.value` and subscribers follow the ramp. Call `read()` when you need the exact value right now.

### Params without a processor

Params also work on their own:

```typescript
import { Param, SchedulableParam } from "@audiorective/core";

const isPlaying = new Param({ default: false });
isPlaying.value = true;

const gain = new GainNode(ctx);
const volume = new SchedulableParam({ default: 0.5, audioContext: ctx, audioParam: gain.gain });
volume.linearRampToValueAtTime(0, ctx.currentTime + 1);
volume.dispose(); // stop syncing when done
```

### Automation gotchas

- Anchor with `setValueAtTime(currentValue, now)` before a ramp. Otherwise the ramp starts from the previous scheduled point, not from now.
- Call `cancelScheduledValues(now)` before a new sequence if older automation may still be queued.
- Do not bind a volume param to the same gain an envelope writes. They fight over one `AudioParam`; give each its own `GainNode`.

## State beyond params

### Cell or Param?

| Use case                                       | Use                                     |
| ---------------------------------------------- | --------------------------------------- |
| A number that needs ramps or scheduling        | `Param` (`param` or `schedulableParam`) |
| A simple value: BPM, a flag, a choice          | `Param` (`param`)                       |
| Structured data: a step pattern, a preset      | `Cell` (`cell`)                         |
| State outside any processor                    | `Cell`, standalone                      |
| State that only the owner's methods may change | `ReadonlyCell` over a private `Cell`    |

### Cells

A cell holds structured data. `update` edits a draft, and the cell gets a new immutable value:

```typescript
import { cell } from "@audiorective/core";

const steps = cell({ on: Array(16).fill(false), velocity: Array(16).fill(0.8) });

steps.update((draft) => {
  draft.on[4] = true;
  draft.velocity[4] = 1;
});
```

### Read-only state

Some state may only change through its owner, because a change needs checking or starts something. The owner keeps the `Cell` private and publishes a `readonlyCell` view of it:

```typescript fragment: intentional invalid example
class Looper extends AudioProcessor<{}, { region: ReadonlyCell<Region | null> }> {
  private readonly _region: Cell<Region | null>;

  constructor(ctx: AudioContext) {
    const region = cell<Region | null>(null); // a local, so the build callback can close over it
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

### Derived values and effects

A processor's own `computed` and `effect` run after `super()` returns, so they can read `this.params`. They live until the processor is disposed:

```typescript
import { AudioProcessor, type Param } from "@audiorective/core";

class Metronome extends AudioProcessor<{ bpm: Param<number> }> {
  readonly beatMs: () => number;

  constructor(ctx: AudioContext) {
    super(ctx, ({ param }) => ({ params: { bpm: param({ default: 120 }) } }));
    this.beatMs = this.computed(() => 60000 / this.params.bpm.value);
    this.effect(() => console.log("Beat:", this.beatMs(), "ms"));
  }

  get output() {
    return undefined;
  }
}
```

Outside a processor, use `effect` and `computed` from `@audiorective/core`. They are the alien-signals functions, re-exported so your app does not depend on alien-signals itself.

### Ranges shared across packages

`ValueRange`, `ParamRange` and `ParamSpec` describe a numeric range the same way in every package. A sequencer lane declares its per-step numbers as `ParamRange`, and the DAW and the WebCLAP host use `ValueRange`. To declare your own numeric parameter as data, write a `ParamSpec`.

## Reference

Everything below is generated from the declarations and their JSDoc.

### ParamBind\<T\>

<!-- api: core ParamBind -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

```typescript fragment: generated from the declarations
interface ParamBind<T> {
  get?: () => T;
  set?: (value: T) => void;
}
```

| Member | What it does                                                                                                                                                                                                                           |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get`  | Optional property reader. It is read once, at construction, to seed the param (`default` applies when it returns `undefined`); later changes to the external state are not polled. Omit it when writes alone keep the binding in sync. |
| `set`  | Optional property writer invoked on reactive changes; receives the unformatted value.                                                                                                                                                  |

<!-- /api -->

### MappedAudioParam

<!-- api: core MappedAudioParam -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

A native `AudioParam` whose unit differs from the param's own (dB to linear gain, a knob taper to hertz): `map` takes the param's value to the native one and `unmap` takes it back.

```typescript fragment: generated from the declarations
interface MappedAudioParam {
  param: AudioParam;
  map: (value: number) => number;
  unmap: (native: number) => number;
}
```

| Member  | What it does                                                                                                                           |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `param` | The native automation target; it keeps its own unit.                                                                                   |
| `map`   | Param value to the native `AudioParam` unit, for every write and every scheduled value. Must be pure and finite for the param's range. |
| `unmap` | Native `AudioParam` value back to the param's value, for the read-back of a running automation and for `read()`; should invert `map`.  |

<!-- /api -->

### ParamOptions\<T\>

<!-- api: core ParamOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

```typescript fragment: generated from the declarations
interface ParamOptions<T> extends Partial<Pick<ParamSpec, "label" | "min" | "max" | "step" | "unit" | "scale">> {
  default: T;
  bind?: ParamBind<T>;
  display?: (value: T) => string;
  validate?: (value: T) => void;
  choices?: readonly T[];
}
```

| Member     | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default`  | Initial unformatted value; numeric values use the parameter's native units.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `bind`     | Optional property binding; omission keeps the parameter as pure reactive state.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `display`  | Optional value formatter for presentation; does not change the stored value.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `validate` | Throws to refuse a value before it is stored: checked for the initial value and every `.value` or `$(x)` write, so a refused write leaves the param and its `bind` target unchanged.                                                                                                                                                                                                                                                                                                                                               |
| `choices`  | The only values a non-numeric param accepts (for example waveform names). Unlike `min` and `max`, which are UI metadata, this is enforced: a write outside the list throws a `RangeError` naming the choices, exactly like a failed `validate`, and `validate` still runs for listed values. Must be non-empty and include `default`; the list is copied and frozen. Do not combine it with `min`/`max`, which are never enforced: a native `AudioParam` clamps on its own, so refusing there would change what `bind` targets do. |

<!-- /api -->

### Param\<T\>

<!-- api: core Param -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

A reactive value with the same `.value` shape as a native `AudioParam`. `min`, `max`, `step`, `label`, `unit`, `scale` and `display` are metadata for UIs and agents; `position`, `format()` and `check()` read them so every control maps the value the same way.

```typescript fragment: generated from the declarations
class Param<T> {
  readonly $: SignalAccessor<T>;
  readonly label?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly choices?: readonly T[];
  readonly unit?: string;
  readonly scale: ParamScale;
  readonly defaultValue: T;
  readonly display?: (value: T) => string;
  readonly subscribe: (
    listener: (value: T) => void,
    options?: {
      immediate?: boolean;
    },
  ) => () => void;
  constructor(options: ParamOptions<T>);
  get value(): T;
  set value(newValue: T);
  get kind(): ParamKind;
  get position(): number;
  set position(t: number);
  format(value?: T): string;
  reset(): void;
  check(value: unknown): ParamCheck<T>;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$`                | Raw alien-signals accessor: `$()` reads (tracked), `$(next)` writes.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `label`            | Display name for a UI control; undefined when not given.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `min`              | Lower bound for a UI control, in the param's own unit. Not enforced: a write below it is stored as is.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `max`              | Upper bound for a UI control, in the param's own unit. Not enforced: a write above it is stored as is.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `step`             | Increment for a UI control, in the param's own unit; undefined means continuous.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `choices`          | The only values this param accepts, as given in `ParamOptions.choices` (frozen); undefined when any value is allowed. Writes outside it throw `RangeError`.                                                                                                                                                                                                                                                                                                                                                                     |
| `unit`             | Free-text unit of the value (`"Hz"`, `"s"`, `"dB"`, or a DAW word such as `"hertz"`); undefined when none was given. `format()` understands both spellings.                                                                                                                                                                                                                                                                                                                                                                     |
| `scale`            | How a control travels from `min` to `max`: `"linear"` (default) or `"log"`. Used by `position`.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `defaultValue`     | The `default` option; `reset()` writes it back. A `bind.get` seed does not change it.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `display`          | Formats a value for display (for example `v => `${v} dB``); undefined means show the raw value.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `subscribe`        | Calls `listener(value)` after each change and returns a function that unsubscribes; `immediate: true` also calls it once now. Several writes in one `batch` call it once, and a write that leaves the value unchanged does not call it. It is bound, so it can be passed on directly (`useSyncExternalStore(x.subscribe, () => x.value)`). The listener runs untracked, and a subscription made inside an `effect` is not torn down when that effect re-runs.                                                                   |
| `value`            | Current value; reading inside an effect or computed tracks it. Assigning notifies subscribers and runs the `bind` setter.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `kind`             | What a control for this param is: from `choices`, a boolean `default`, or a number `default`.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `position`         | Where the value sits from 0 (`min`) to 1 (`max`) through `scale` and, on write, `step`. Readable (tracked, so an effect or `useSyncExternalStore` follows it) and writable: a write is clamped to 0..1 and stores `fromNormalized(...)` through the normal write path, so `validate` and `bind` apply. Only a numeric param with a finite `min` below `max` has one: for any other, reading gives `NaN` and writing throws a `RangeError`. A value outside the range reads as 0 or 1 (writes still do not enforce `min`/`max`). |
| `format()`         | `value` (the current one when omitted) as text: the `display` result if the param has one, `"on"`/`"off"` for a toggle, the text of a choice, otherwise the number with its unit and three significant digits ("1.2 kHz", "250 ms", "-6 dB").                                                                                                                                                                                                                                                                                   |
| `reset()`          | Writes `defaultValue` back, through the normal write path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `check()`          | Asks whether `value` could be written, without writing. For an untrusted writer (a UI field, an MCP call): it returns `{ ok: true, value }` or `{ ok: false, message }`. It reports what a write refuses (`choices`, `validate`) and also what a write allows: a wrong type, a number that is not finite, and a number outside `min`..`max` (inclusive; an absent bound is open). Nothing is clamped.                                                                                                                           |
| `dispose()`        | Stops the bind effect, if any. Safe to call twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `[Symbol.dispose]` | Same as `dispose()`, so a param works with `using`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

<!-- /api -->

### SchedulableParamOptions

<!-- api: core SchedulableParamOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Options of `new SchedulableParam(...)`. The `param` and `schedulableParam` build helpers fill `audioParam`, `audioContext` and `map` for you.

```typescript fragment: generated from the declarations
interface SchedulableParamOptions extends ParamOptions<number> {
  syncInterval?: number;
  audioParam: AudioParam;
  audioContext: BaseAudioContext;
  smoothing?: number;
  map?: {
    to: (value: number) => number;
    from: (native: number) => number;
  };
}
```

| Member         | What it does                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `syncInterval` | Milliseconds between `ParamSync` read-backs of the native value into `.value`; default 100 (about 10 Hz).                                                 |
| `audioParam`   | The native parameter this param drives and reads back.                                                                                                    |
| `audioContext` | The context that owns `audioParam`; its clock times the scheduling methods.                                                                               |
| `smoothing`    | Seconds a `.value` write takes to settle, like `setTargetAtTime`; 0 (default) jumps like a native AudioParam.                                             |
| `map`          | Conversion between this param's unit and the `AudioParam`'s: `to` for every value sent, `from` for every value read back. Omitted when both share a unit. |

<!-- /api -->

### SchedulableParam

<!-- api: core SchedulableParam -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Numeric Param that mirrors the Web Audio AudioParam scheduling API. `$(x)` and `.value = x` are the same write: both update the signal and the backing `AudioParam`. Every scheduling method returns `this`, so calls chain.

```typescript fragment: generated from the declarations
class SchedulableParam extends Param<number> {
  readonly subscribe: Param<number>["subscribe"];
  smoothing: number;
  get audioParam(): AudioParam;
  constructor(options: SchedulableParamOptions);
  rebind(
    audioParam: AudioParam,
    opts?: {
      reassert?: boolean;
    },
  ): void;
  read(): number;
  syncFromAudio(): void;
  setValueAtTime(value: number, time: number): this;
  linearRampToValueAtTime(value: number, endTime: number): this;
  exponentialRampToValueAtTime(value: number, endTime: number): this;
  setTargetAtTime(target: number, startTime: number, timeConstant: number): this;
  cancelScheduledValues(cancelTime: number): this;
  cancelAndHoldAtTime(cancelTime: number): this;
  dispose(): void;
}
```

| Member                           | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subscribe`                      | Fires on every change, including while a scheduled ramp moves the value (the `ParamSync` read-back, every 100 ms by default), so a UI follows an automation without polling. A ramp on a node that nothing pulls does not move the value.                                                                                                                                                                                                                                                                                                                                    |
| `smoothing`                      | Seconds a `.value` write takes to settle; 0 (default) jumps like a native AudioParam. A smoothed write is `setTargetAtTime(x, currentTime + 0.01, smoothing / 5)`, so a dragged control does not click. Scheduled ramps, `rebind()`, the initial value and writes before the context clock first runs are never smoothed.                                                                                                                                                                                                                                                    |
| `audioParam`                     | Backing AudioParam, for graph param sinks. It keeps its native unit: with a `map`, values written to it directly are not converted.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `rebind()`                       | Re-point this param at a different AudioParam. For sources whose node is recreated on each (re)start — the new node carries a fresh AudioParam with no scheduling history. ParamSync is keyed on `this`, not the AudioParam, so read()/syncFromAudio() follow the new target with no re-registration, and any automation queued on the old (now-dead) param is gone with its node. `reassert` (default true) mirrors the current value onto the new param, matching the constructor's `this.value = default`. Pass false to keep whatever value the new param already holds. |
| `read()`                         | The live `AudioParam.value`, in this param's unit. More current than `.value` while a ramp runs (`ParamSync` updates `.value` at about 10 Hz), but reading it is not tracked, so effects and subscribers do not follow it.                                                                                                                                                                                                                                                                                                                                                   |
| `syncFromAudio()`                | Copies the `AudioParam`'s current value into the signal without writing back. It leaves the signal alone while the `AudioParam` holds the 32-bit twin of the stored number, so a value you wrote survives the read-back, and subscribers hear only real moves (a ramp, an automation). `ParamSync` calls it on a timer.                                                                                                                                                                                                                                                      |
| `setValueAtTime()`               | Sets the value to `value` (this param's unit) at AudioContext time `time` (seconds); returns this.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `linearRampToValueAtTime()`      | Ramps linearly to `value`, arriving at AudioContext time `endTime` (seconds); returns this.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `exponentialRampToValueAtTime()` | Ramps exponentially to `value`, arriving at `endTime` (AudioContext seconds); `value` must be non-zero and share the current value's sign; returns this.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `setTargetAtTime()`              | From `startTime` (AudioContext seconds) the value approaches `target` exponentially with `timeConstant` seconds; returns this.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `cancelScheduledValues()`        | Drops every scheduled change at or after `cancelTime` (AudioContext seconds); the value stays where it is now; returns this.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `cancelAndHoldAtTime()`          | Drops scheduled changes after `cancelTime` (AudioContext seconds) and holds the value the automation had reached then; returns this.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `dispose()`                      | Stops the bind effect and stops `ParamSync` reading this param back. Safe to call twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

<!-- /api -->

### ParamSync

<!-- api: core ParamSync -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Reads native `AudioParam` values back into their `SchedulableParam` signals on a timer, so the UI follows ramps the audio thread runs. A `SchedulableParam` registers itself on construction and unregisters on `dispose()`, so apps rarely call this directly.

```typescript fragment: generated from the declarations
class ParamSync {
  static for(ctx: BaseAudioContext): ParamSync;
  register(param: SchedulableParam, intervalMs?: number): void;
  unregister(param: SchedulableParam): void;
  get size(): number;
  get running(): boolean;
}
```

| Member         | What it does                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `for()`        | The shared instance for `ctx`; one rAF loop per context serves every registered param.                                                                |
| `register()`   | Starts mirroring `param`'s native AudioParam value into its signal at most every `intervalMs` milliseconds (default `DEFAULT_SYNC_INTERVAL_MS`, 100). |
| `unregister()` | Stops mirroring `param`; the loop ends with the last one.                                                                                             |
| `size`         | Number of registered params.                                                                                                                          |
| `running`      | True while the rAF loop is active (at least one param is registered).                                                                                 |

<!-- /api -->

### Readable\<T\>

<!-- api: core Readable -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Shared interface for any reactive container that can be read and tracked. Param<T>, Cell<T> and ReadonlyCell<T> satisfy this, and React's `useValue` accepts any of them.

```typescript fragment: generated from the declarations
interface Readable<T> {
  readonly $: ComputedAccessor<NoInfer<T>>;
  readonly value: T;
  subscribe(
    listener: (value: T) => void,
    options?: {
      immediate?: boolean;
    },
  ): () => void;
}
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$`           | Tracked accessor for framework integration; reads the same value as `.value`.                                                                                                                                                                                                                                                                                                                                                                                 |
| `value`       | Current tracked state; read-only through this interface.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `subscribe()` | Calls `listener(value)` after each change and returns a function that unsubscribes; `immediate: true` also calls it once now. Several writes in one `batch` call it once, and a write that leaves the value unchanged does not call it. It is bound, so it can be passed on directly (`useSyncExternalStore(x.subscribe, () => x.value)`). The listener runs untracked, and a subscription made inside an `effect` is not torn down when that effect re-runs. |

<!-- /api -->

### Cell\<T\>

<!-- api: core Cell cell CellOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

A writable observable value: `.value` reads (tracked) and writes, `subscribe` listens, `update` edits through immer.

```typescript fragment: generated from the declarations
class Cell<T> {
  readonly $: SignalAccessor<T>;
  constructor(initial: T, options?: CellOptions<T>);
  readonly subscribe: (
    listener: (value: T) => void,
    options?: {
      immediate?: boolean;
    },
  ) => () => void;
  get value(): T;
  set value(v: T);
  update(recipe: (draft: Draft<T>) => void): void;
}
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$`         | Raw alien-signals accessor: `$()` reads (tracked), `$(next)` writes.                                                                                                                                                                                                                                                                                                                                                                                          |
| `subscribe` | Calls `listener(value)` after each change and returns a function that unsubscribes; `immediate: true` also calls it once now. Several writes in one `batch` call it once, and a write that leaves the value unchanged does not call it. It is bound, so it can be passed on directly (`useSyncExternalStore(x.subscribe, () => x.value)`). The listener runs untracked, and a subscription made inside an `effect` is not torn down when that effect re-runs. |
| `value`     | Current value; reading inside an effect or computed tracks it. Assigning notifies subscribers when the value changed.                                                                                                                                                                                                                                                                                                                                         |
| `update()`  | Changes the value through an immer `recipe` that mutates a draft; the cell gets the new immutable value, and nothing changes when the recipe leaves the draft as is. A recipe may mutate the draft or return a replacement, never both: write `(p) => { Object.assign(p, patch); }` with a block body, because `(p) => Object.assign(p, patch)` returns the draft and immer throws. To replace the whole value, assign `.value` instead.                      |

Creates a writable `Cell` holding `initial`; `options.validate` refuses values before they are stored.

```typescript fragment: generated from the declarations
function cell<T>(initial: T, options?: CellOptions<T>): Cell<T>;
```

Options for a `Cell`.

```typescript fragment: generated from the declarations
interface CellOptions<T> {
  validate?: (value: T) => void;
}
```

| Member     | What it does                                                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate` | Throws to refuse a value before it is stored: checked for the initial value and every `.value`, `$(x)` or `update` write, so a refused write leaves the cell unchanged. |

<!-- /api -->

### ReadonlyCell\<T\>

<!-- api: core ReadonlyCell readonlyCell -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

A tracked view with no way to write: `.value` has no setter and `$` takes no argument. The owner keeps the writable `Cell` private and changes it through its own methods. A writable `Cell` is not assignable where a `ReadonlyCell` is declared, so the owner opts in with `readonlyCell(...)`.

```typescript fragment: generated from the declarations
class ReadonlyCell<T> {
  readonly $: ComputedAccessor<T>;
  constructor(source: Cell<T> | (() => T));
  readonly subscribe: (
    listener: (value: T) => void,
    options?: {
      immediate?: boolean;
    },
  ) => () => void;
  get value(): T;
}
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$`         | Raw alien-signals accessor: `$()` reads (tracked); it takes no argument.                                                                                                                                                                                                                                                                                                                                                                                      |
| `subscribe` | Calls `listener(value)` after each change and returns a function that unsubscribes; `immediate: true` also calls it once now. Several writes in one `batch` call it once, and a write that leaves the value unchanged does not call it. It is bound, so it can be passed on directly (`useSyncExternalStore(x.subscribe, () => x.value)`). The listener runs untracked, and a subscription made inside an `effect` is not torn down when that effect re-runs. |
| `value`     | Current value; reading inside an effect or computed tracks it. There is no setter.                                                                                                                                                                                                                                                                                                                                                                            |

Read-only view of a `Cell`, or, given a function, of a value derived from other cells and params. Readers re-run only when the viewed value changes.

```typescript fragment: generated from the declarations
function readonlyCell<T>(source: Cell<T> | (() => T)): ReadonlyCell<T>;
```

<!-- /api -->

### batch and untracked

<!-- api: core batch untracked -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Apply several writes as one change: effects run once, after `fn`, and never observe a state in between. Use it in an owner method that updates more than one cell.

```typescript fragment: generated from the declarations
function batch<T>(fn: () => T): T;
```

Run `fn` without subscribing the surrounding effect/computed to anything it reads. Use it for an owner's internal reads, so calling its methods inside an effect does not subscribe that effect to the owner's state.

```typescript fragment: generated from the declarations
function untracked<T>(fn: () => T): T;
```

<!-- /api -->

### Ranges

<!-- api: core ValueRange ParamRange ParamSpec toNormalized fromNormalized formatParamValue -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

An inclusive numeric interval. Pure data: no DOM, no `AudioContext`.

```typescript fragment: generated from the declarations
type ValueRange = Readonly<{
  min: number;
  max: number;
}>;
```

| Member | What it does                                       |
| ------ | -------------------------------------------------- |
| `min`  | Inclusive lower bound in the value's native units. |
| `max`  | Inclusive upper bound in the value's native units. |

A numeric parameter's range with its starting value and an optional editing granularity.

```typescript fragment: generated from the declarations
type ParamRange = ValueRange &
  Readonly<{
    default: number;
    step?: number;
  }>;
```

| Member    | What it does                                                                              |
| --------- | ----------------------------------------------------------------------------------------- |
| `min`     | Inclusive lower bound in the value's native units.                                        |
| `max`     | Inclusive upper bound in the value's native units.                                        |
| `default` | Initial amount in the parameter's native units, within its declared bounds.               |
| `step`    | Editing granularity hint for views; not enforced on writes. A position write snaps to it. |

A named numeric parameter: a `ParamRange` with an `id` and an optional display `label`.

```typescript fragment: generated from the declarations
type ParamSpec = ParamRange &
  Readonly<{
    id: string;
    label?: string;
    unit?: string;
    scale?: ParamScale;
  }>;
```

| Member    | What it does                                                                                                                                                                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `min`     | Inclusive lower bound in the value's native units.                                                                                                                                                                                                                                                                                         |
| `max`     | Inclusive upper bound in the value's native units.                                                                                                                                                                                                                                                                                         |
| `default` | Initial amount in the parameter's native units, within its declared bounds.                                                                                                                                                                                                                                                                |
| `step`    | Editing granularity hint for views; not enforced on writes. A position write snaps to it.                                                                                                                                                                                                                                                  |
| `id`      | Stable string identifier used to address the parameter.                                                                                                                                                                                                                                                                                    |
| `label`   | Optional human-readable control caption; omitted when no caption is supplied.                                                                                                                                                                                                                                                              |
| `unit`    | Free-text unit of the value: `"Hz"`, `"s"`, `"dB"`, `"%"`, `"st"`, `"ms"`, or the DAWproject words `"hertz"`, `"seconds"`, `"decibel"`, `"normalized"`. `formatParamValue` understands both spellings; any other text is printed after the number as is. Prefer the symbols, and keep the DAWproject words where a file format fixes them. |
| `scale`   | Control travel; defaults to `"linear"`. `"log"` needs `min > 0`, or constructing a `Param` and calling the helpers throw a `RangeError`.                                                                                                                                                                                                   |

Where `value` sits in `spec`, from 0 (at `min`) to 1 (at `max`), through `scale`. Values outside the range read as 0 or 1; a non-finite value gives `NaN`. Throws `RangeError` for a range that is not finite and increasing, or `"log"` without `min > 0`. Pure: no `Param` needed.

```typescript fragment: generated from the declarations
function toNormalized(spec: NormalizedSpec, value: number): number;
```

The value at position `t` (0..1, clamped) of `spec`, through `scale`, snapped to `step` counted from `min` (never past `max`). The inverse of `toNormalized` up to snapping. A non-finite `t` gives `NaN`; the same `RangeError`s as `toNormalized`.

```typescript fragment: generated from the declarations
function fromNormalized(spec: NormalizedSpec, t: number): number;
```

A number with its unit as text: "1.2 kHz", "250 ms", "-6 dB", "50 %". Hz switches to kHz from 1000 and seconds to ms below 1; `"normalized"` shows as a percentage of 1. Understands the symbols (`"Hz"`, `"s"`, `"dB"`, `"%"`, `"st"`) and the DAW words (`"hertz"`, `"seconds"`, `"decibel"`, `"normalized"`, `"percent"`, `"semitones"`); any other unit text follows the number unchanged. Without a unit the number alone.

```typescript fragment: generated from the declarations
function formatParamValue(value: number, unit?: string): string;
```

<!-- /api -->
