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

## MappedAudioParam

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

See [Params in another unit](#params-in-another-unit).

## ParamOptions\<T\>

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

| Member     | What it does                                                                                                                                                                                                                                                                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default`  | Initial unformatted value; numeric values use the parameter's native units.                                                                                                                                                                                                                                                                                          |
| `bind`     | Optional property binding; omission keeps the parameter as pure reactive state.                                                                                                                                                                                                                                                                                      |
| `display`  | Optional value formatter for presentation; does not change the stored value.                                                                                                                                                                                                                                                                                         |
| `validate` | Throws to refuse a value before it is stored: checked for the initial value and every `.value` or `$(x)` write, so a refused write leaves the param and its `bind` target unchanged.                                                                                                                                                                                 |
| `choices`  | The only values a non-numeric param accepts (for example waveform names). Unlike `min` and `max`, which are UI metadata, this is enforced: a write outside the list throws a `RangeError` naming the choices, exactly like a failed `validate`, and `validate` still runs for listed values. Must be non-empty and include `default`; the list is copied and frozen. |

<!-- /api -->

## ValueRange, ParamRange and ParamSpec

One set of types describes a numeric parameter's range, so every package that declares one uses the same shape. They are pure data and load without the DOM or an `AudioContext`.

<!-- api: core ValueRange ParamRange ParamSpec -->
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

| Member    | What it does                                                                                                                                                                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `min`     | Inclusive lower bound in the value's native units.                                                                                                                                                                                                       |
| `max`     | Inclusive upper bound in the value's native units.                                                                                                                                                                                                       |
| `default` | Initial amount in the parameter's native units, within its declared bounds.                                                                                                                                                                              |
| `step`    | Editing granularity hint for views; not enforced on writes. A position write snaps to it.                                                                                                                                                                |
| `id`      | Stable string identifier used to address the parameter.                                                                                                                                                                                                  |
| `label`   | Optional human-readable control caption; omitted when no caption is supplied.                                                                                                                                                                            |
| `unit`    | Free-text unit of the value: `"Hz"`, `"s"`, `"dB"`, `"%"`, `"st"`, `"ms"`, or the DAWproject words `"hertz"`, `"seconds"`, `"decibel"`, `"normalized"`. `formatParamValue` understands both spellings; any other text is printed after the number as is. |
| `scale`   | Control travel; defaults to `"linear"`. `"log"` needs `min > 0`, or constructing a `Param` and calling the helpers throw a `RangeError`.                                                                                                                 |

<!-- /api -->

<!-- api: core toNormalized fromNormalized formatParamValue -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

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

A `StepSequencer` lane declares per-step numbers as `params: Record<string, ParamRange>` (a `ParamSpec` without the `id`). `ValueRange` alone types ranges with no default or id: the DAW's effect macro mappings, and the CLAP parameter info in `host.parameterInfo`. To declare your own numeric parameter, write a `ParamSpec` (`{ id: "cutoff", label: "Cutoff", min: 0, max: 1, default: 0.5, step: 0.01 }`) and import the type from `@audiorective/core`.

## Param\<T\>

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
| `subscribe`        | Calls `listener(value)` after each change (not on subscribe unless `immediate`); returns an unsubscribe function. Valid for useSyncExternalStore.                                                                                                                                                                                                                                                                                                                                                                               |
| `value`            | Current value; reading inside an effect or computed tracks it. Assigning notifies subscribers and runs the `bind` setter.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `kind`             | What a control for this param is: from `choices`, a boolean `default`, or a number `default`.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `position`         | Where the value sits from 0 (`min`) to 1 (`max`) through `scale` and, on write, `step`. Readable (tracked, so an effect or `useSyncExternalStore` follows it) and writable: a write is clamped to 0..1 and stores `fromNormalized(...)` through the normal write path, so `validate` and `bind` apply. Only a numeric param with a finite `min` below `max` has one: for any other, reading gives `NaN` and writing throws a `RangeError`. A value outside the range reads as 0 or 1 (writes still do not enforce `min`/`max`). |
| `format()`         | `value` (the current one when omitted) as text: the `display` result if the param has one, `"on"`/`"off"` for a toggle, the text of a choice, otherwise the number with its unit and three significant digits ("1.2 kHz", "250 ms", "-6 dB").                                                                                                                                                                                                                                                                                   |
| `reset()`          | Writes `defaultValue` back, through the normal write path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `check()`          | Asks whether `value` could be written, without writing. For an untrusted writer (a UI field, an MCP call): it returns `{ ok: true, value }` or `{ ok: false, message }`. It reports what a write refuses (`choices`, `validate`) and also what a write allows: a wrong type, a number that is not finite, and a number outside `min`..`max` (inclusive; an absent bound is open). Nothing is clamped.                                                                                                                           |
| `dispose()`        | Stops the bind effect, if any. Safe to call twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `[Symbol.dispose]` | Same as `dispose()`, so a param works with `using`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

<!-- /api -->

**Units.** Prefer the symbols (`"Hz"`, `"s"`, `"dB"`) on a `Param`, and keep the DAWproject words where a file format fixes them.

**`choices` versus `min`/`max`.** `min`, `max` and `step` describe a numeric control for a UI and are never enforced: a write outside them is stored (a native `AudioParam` clamps on its own, so refusing here would change what `bind` targets do). `choices` is for a value that has no range, such as a waveform name: it is the whole set of legal values, so it is enforced. A write outside it throws a `RangeError` that lists the choices, before anything is stored, exactly like a `validate` that throws (the value and the `bind` target stay unchanged), and `validate` still runs for listed values. The list must be non-empty and include `default`, checked at construction; the param keeps a frozen copy as `param.choices` so a UI or an agent tool can offer the list. Do not combine it with `min`/`max`.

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

<!-- api: core SchedulableParam -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Numeric Param that mirrors the Web Audio AudioParam scheduling API.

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
| `subscribe`                      | Fires on every change, including while a scheduled ramp moves the value.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `smoothing`                      | Seconds a `.value` write takes to settle; 0 jumps. Scheduled ramps, the initial value and writes before the context clock first runs are never smoothed.                                                                                                                                                                                                                                                                                                                                                                                                                     |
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

**Raw writes.** `$(x)` and `.value = x` are the same write: both update the signal and the backing `AudioParam`. With `smoothing > 0` (an option, or the writable `param.smoothing`) that write moves the `AudioParam` with `setTargetAtTime(x, currentTime + 0.01, smoothing / 5)` instead of jumping, so a dragged control does not click; the first value (the `default`), `rebind()` and the scheduling methods are never smoothed. The default is `0`, the native `AudioParam` behaviour. The `param` and `schedulableParam` build helpers accept `smoothing` too. `$()` reads are unchanged.

## Automation Gotchas

- Always anchor with `setValueAtTime(currentValue, now)` before any ramp — otherwise the ramp starts from whatever value the AudioParam holds at the _previous_ scheduled point, not "now".
- Call `cancelScheduledValues(now)` before starting a new automation sequence if previous automations may still be queued.
- Don't bind a volume `Param` directly to an envelope gain node — use a separate gain. Otherwise envelope writes and volume writes fight for the same `AudioParam`.

## ParamSync

<!-- api: core ParamSync -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Reads native `AudioParam` values back into their `SchedulableParam` signals on a timer, so the UI follows ramps the audio thread runs.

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

`SchedulableParam` auto-registers/unregisters on construction/dispose — you rarely need to use `ParamSync` directly.

## Readable\<T\>

<!-- api: core Readable -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Shared interface for any reactive container that can be read and tracked. Param<T>, Cell<T> and ReadonlyCell<T> satisfy this.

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

| Member        | What it does                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$`           | Tracked accessor for framework integration; reads the same value as `.value`.                                                                     |
| `value`       | Current tracked state; read-only through this interface.                                                                                          |
| `subscribe()` | Calls `listener(value)` after each change (not on subscribe unless `immediate`); returns an unsubscribe function. Valid for useSyncExternalStore. |

<!-- /api -->

`Param`, `Cell` and `ReadonlyCell` all satisfy it, and React's `useValue` accepts any of them.

## `subscribe(listener, options?)`

`Cell`, `ReadonlyCell`, `Param` and `SchedulableParam` share one subscription method: `subscribe(listener, { immediate? })` calls `listener(value)` after each change and returns a function that unsubscribes. With `immediate: true` it also calls the listener once with the current value at subscribe time. Several writes in one `batch` call it once with the final value, and a write that leaves the value unchanged does not call it.

```typescript
const stop = synth.params.volume.subscribe((v) => label.set(v.toFixed(2)), {
  immediate: true,
});
// ...later
stop();
```

`subscribe` is a bound method, so it can be passed on directly, for example as the first argument of React's `useSyncExternalStore(cell.subscribe, () => cell.value)`. The listener runs outside tracking: what it reads does not subscribe it to anything, and a subscription made inside an `effect` is not torn down when that effect re-runs. On a `SchedulableParam` it fires on every change, including while a scheduled ramp moves the value (the `ParamSync` read-back updates the signal at its sync interval, 100 ms by default), so a UI bound with `subscribe` follows an automation without polling. The audio thread only advances a param whose node is part of a running graph, so a ramp on a node that nothing pulls does not move the value.

## Cell\<T\>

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

| Member      | What it does                                                                                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$`         | Raw alien-signals accessor: `$()` reads (tracked), `$(next)` writes.                                                                                                 |
| `subscribe` | Calls `listener(value)` after each change (not on subscribe unless `immediate`); returns an unsubscribe function. Valid for useSyncExternalStore.                    |
| `value`     | Current value; reading inside an effect or computed tracks it. Assigning notifies subscribers when the value changed.                                                |
| `update()`  | Changes the value through an immer `recipe` that mutates a draft; the cell gets the new immutable value, and nothing changes when the recipe leaves the draft as is. |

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

Use it for structured data such as a step pattern, standalone or attached to a processor with the `cell` build helper (it then appears in the processor's `cells`).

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

<!-- api: core ReadonlyCell readonlyCell -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

A tracked view with no way to write: `.value` has no setter and `$` takes no argument. The owner keeps the writable `Cell` private and changes it through its own methods.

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

| Member      | What it does                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$`         | Raw alien-signals accessor: `$()` reads (tracked); it takes no argument.                                                                          |
| `subscribe` | Calls `listener(value)` after each change (not on subscribe unless `immediate`); returns an unsubscribe function. Valid for useSyncExternalStore. |
| `value`     | Current value; reading inside an effect or computed tracks it. There is no setter.                                                                |

Read-only view of a cell, or of a value derived from other cells/params. Readers re-run only when the viewed value changes.

```typescript fragment: generated from the declarations
function readonlyCell<T>(source: Cell<T> | (() => T)): ReadonlyCell<T>;
```

<!-- /api -->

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

<!-- api: core effect computed batch untracked -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

```typescript fragment: generated from the declarations
export function effect(fn: () => void): () => void;
```

```typescript fragment: generated from the declarations
export function computed<T>(getter: (previousValue?: T) => T): () => T;
```

Apply several writes as one change: effects run once, after `fn`, and never observe a state in between.

```typescript fragment: generated from the declarations
function batch<T>(fn: () => T): T;
```

Run `fn` without subscribing the surrounding effect/computed to anything it reads.

```typescript fragment: generated from the declarations
function untracked<T>(fn: () => T): T;
```

<!-- /api -->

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
