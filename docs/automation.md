---
title: Automation
---

`@audiorective/core/automation` is an optional entry that drives parameters from editable curves. It has three owners: a curve that stores points, a binding that plays a finite range in seconds, and a clip that plays in transport beats. Import the entry explicitly. It runs in Node and does not create an `AudioContext`.

## Choose the automation owner

| Job                                                                 | Owner                                  |
| ------------------------------------------------------------------- | -------------------------------------- |
| Store, draw or sample numeric points                                | `AutomationCurve`                      |
| Play a finite range in seconds, source coordinates or a fixed scale | `AutomationBinding`                    |
| Play a curve in transport beats, with tempo changes or repetition   | `AutomationClip` attached to a `Clock` |

## Follow the transport

An `AutomationClip` plays a curve against a `Clock`, so the automation follows tempo changes, seeks and repeats. Curve times are beats, and curve beat 0 is the transport's beat 0. `loop: true` repeats at `length` beats. Without an explicit `length`, the length follows the last point. A looping curve needs a positive length.

```typescript
import { Clock } from "@audiorective/clock";
import { AutomationClip, AutomationCurve, audioParamTarget } from "@audiorective/core/automation";

const clock = new Clock({ context, bpm: 120 });
const curve = new AutomationCurve([
  { time: 0, value: 0.2, shape: "linear" },
  { time: 2, value: 0.8, shape: "hold" },
  { time: 3, value: 0.4, shape: "hold" },
]);
const clip = new AutomationClip(curve, {
  target: audioParamTarget(gain.gain),
  loop: true,
  length: 4,
});
const detach = clock.attach(clip);
const unsubscribe = clip.cells.attached.subscribe(showAttached, { immediate: true });
// From a user gesture:
await context.resume();
clock.start(context.currentTime + 0.1);
// A tempo edit, clock.seek(), or curve.value replacement keeps the beat mapping.
// Cleanup: unsubscribe(); detach(); clip.dispose();
```

Pause, stop, seek and detach cancel queued automation and hold the target's current value. Resume and seek then continue at the transport's position. Dispose the clip before its target, and leave a shared clock alive when you close one panel. See [`AutomationClip`](#automationclip) for the rest.

## Automate a native parameter

A binding plays a curve on a native `AudioParam` for a finite range in seconds. The audio owner creates the curve and binding, starts them from its playback methods, and disposes the binding before its target processor. The UI edits the same curve through `.value`.

```typescript
import { AudioProcessor, type SchedulableParam } from "@audiorective/core";
import { AutomationBinding, AutomationCurve, audioParamTarget } from "@audiorective/core/automation";

class AutomatedGain extends AudioProcessor<{ gain: SchedulableParam }> {
  private readonly node: GainNode;
  readonly curve = new AutomationCurve([
    { time: 0, value: 0.2, shape: "linear" },
    { time: 2, value: 0.8, shape: "hold" },
  ]);
  readonly automation: AutomationBinding;

  constructor(ctx: AudioContext) {
    const gain = new GainNode(ctx);
    super(ctx, ({ param }) => ({ params: { gain: param({ default: 1, bind: gain.gain }) } }));
    this.node = gain;
    this.automation = new AutomationBinding(ctx, this.curve, audioParamTarget(this.params.gain.audioParam));
  }
  get input() {
    return this.node;
  }
  get output() {
    return this.node;
  }
  playAutomation() {
    this.automation.start();
  }
  stopAutomation() {
    this.automation.stop();
  }
  override dispose() {
    this.automation.dispose();
    super.dispose();
  }
}
```

Connect the processor to a destination and resume the `AudioContext` from a user gesture. While it runs, replacing `processor.curve.value` reprograms the remaining timeline from the current position. The change can cause a discontinuity there, and smoothing is up to you.

## Curve contract

An `AutomationCurve` holds the points and samples them. Assign a new array to edit it, because the points are frozen:

```typescript
processor.curve.value = processor.curve.value.map((p, i) => (i === 1 ? { ...p, value: 0.5 } : p));
```

`$` is the raw signal accessor, as on a core `Param`. `$()` reads (tracked) and `$(points)` writes with the same validation as `.value =`.

Each `AutomationPoint` is `{ time, value, shape }` with an optional `curve` (see [Curved segments](#curved-segments)). `shape: "linear" | "hold"` describes the segment leaving the point. Times use units you choose: seconds, a 0 to 1 envelope or beats. Nothing clamps values to the target's range, so validate your parameter's domain yourself.

### Curved segments

A `"linear"` point may carry `curve`, a number from -1 to 1 that bends the segment leaving it. `0` or absent is a straight ramp. With progress `u` from 0 to 1 across the segment, the value is

```text
value = a + (b - a) * f(u),   f(u) = u ** (2 ** (-3 * curve))

f(0.5):  curve = -1       -0.5     0      0.5     1
                 0.0039   0.1250   0.5    0.7826  0.9170
                 slow start         straight       fast start, then flattens
```

`audioParamTarget` and `AutomationClip` approximate a bend with short linear ramps, so `cancelAndHoldAtTime` and reprogramming keep working.

Three helpers are for code that draws or edits curves:

- `curveProgress(u, curve?)` returns `f(u)`, the shaped progress across a segment.
- `expandCurves(points, minGap?)` returns the polyline as plain linear points, for a writer or target that knows only straight segments.
- `curveThrough(reached, at?)` returns the `curve` that has covered the share `reached` of the segment's range at progress `at`, so a drag handle on a segment can set the bend.

```typescript
import { curveProgress, expandCurves, type AutomationPoint } from "@audiorective/core/automation";

const points: AutomationPoint[] = [
  { time: 0, value: 0, shape: "linear", curve: 0.5 },
  { time: 2, value: 1, shape: "hold" },
];

// Draw the bend as a polyline: the same line the audio follows, to within 1% of the segment's range.
const line = expandCurves(points).map((p) => [p.time, p.value]);

// Or sample one point yourself: halfway across the segment.
const half = points[0].value + (points[1].value - points[0].value) * curveProgress(0.5, points[0].curve);
```

## Binding contract

`AutomationBinding` plays one finite range of a curve on a target, in seconds.

```typescript
const binding = new AutomationBinding(context, curve, target);
binding.start({ when, from, to, secondsPerUnit });
binding.position;
binding.stop();
binding.dispose();
```

All events are scheduled up front, and live edits reprogram from now onward. There is no timer, loop or tempo map. Use `AutomationClip` for those. Choose a common future `when` when a source and the automation must start together. See [`AutomationStartOptions`](#automationstartoptions) for the options and [`AutomationBinding`](#automationbinding) for the ownership rules.

## Native targets, observation and ownership

`audioParamTarget(audioParam)` wraps a native `AudioParam` as an `AutomationTarget`. Pass the native parameter explicitly, for example `effect.params.wet.audioParam`. A plain `Param<number>` supports immediate values only.

A binding or clip owns its target's scheduled events from its start time onward. Stop the binding before a manual `.value` write, target rebind, preset restore, bypass or reconnection, or processor destruction. A binding borrows its target and context, so dispose the binding before the processor.

`binding.position` and `curve.valueAt(position)` give the planned value, not a measurement of the rendered output.

## Domain adapters and waveform composition

An adapter lets a curve drive something that is not one native `AudioParam`, such as a macro that fans out to several parameters. Implement `AutomationTarget`: `program` receives nonempty frozen points in relative seconds plus an absolute audio start, and `hold` cancels later events at an absolute time. See [`AutomationTarget`](#automationtarget).

For a waveform selection, an audio owner combines:

- `WavePlayer` (`@audiorective/player`): decoded audio, selection, audition and stretch mapping.
- waveform widget: drawing, selection gestures and external playhead.
- core curve and binding: source-time envelope and native gain schedule.
- a `GainNode` or effect's native parameter: the actual processing.

For an output-time selection `[start, end]` and a source-time curve, the mapping is `from = player.outputToSource(start)`, `to = player.outputToSource(end)` and `secondsPerUnit = player.duration / player.sourceBuffer.duration`. `WavePlayer.attachSourceAutomation()` applies it at each start and re-anchors its binding on selection changes. The core does not alter source PCM or waveform peaks. A processed preview or offline render must apply the same curve in the same time coordinates.

For a non-looping selection, attach the source-time binding to the `WavePlayer`. It shares the effective start time with the source:

```typescript
const detach = player.attachSourceAutomation(binding);
await player.play({ when: context.currentTime + 0.1 });
// Manual target takeover: detach(); gain.gain.value = manualValue;
// Cleanup: detach(); binding.dispose(); player.dispose();
```

`play()` resolves with the effective start time, or `null` when nothing started. Schedule with enough lookahead for `resume()` to settle. Detach before you write the target directly or replace it. The player borrows the binding, so dispose the binding separately. A looping selection needs a different, repeating automation owner, and this attachment rejects it. For custom players or several clip timelines, the app owns the transport and the coordinate conversion.

For a DAW track macro, use `workspace.trackMacroAutomation(trackId, macroId)` when the macro is live. It returns the `AutomationTarget` that fans the normalized curve out to every mapped parameter. Check for an absent macro before binding it. For a custom processor, implement `program` and `hold` over all of its native targets.

## Reference

Everything below is generated from the declarations and their JSDoc.

### AutomationPoint

<!-- api: core/automation AutomationPoint -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Shape describes the segment leaving this point. Time is in caller-chosen units.

```typescript fragment: generated from the declarations
interface AutomationPoint {
  readonly time: number;
  readonly value: number;
  readonly shape: "linear" | "hold";
  readonly curve?: number;
}
```

| Member  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `time`  | Position on the curve in its own unit (seconds, or beats when played through an `AutomationClip`); 0 or more, unique per curve.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `value` | Target amount in the bound parameter's units; not normalized automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `shape` | Interpolation toward the next point: a linear ramp or a held value.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `curve` | Bend of the segment leaving this point, from -1 to 1; only a `"linear"` point has one, and absent or 0 is a straight ramp. With progress `u` from 0 to 1 across the segment the value is `a + (b - a) * u ** (2 ** (-3 * curve))`: 1 rises fast then flattens (exponent 1/8), -1 starts slow then rises fast (exponent 8), and `+c` and `-c` are mirror images across the diagonal. Endpoints are exact. A `curve` that is not a finite number from -1 to 1 throws `RangeError`. A `curve` on a `"hold"` point is dropped, not refused, so toggling a point's shape never throws. |

<!-- /api -->

### AutomationCurve

<!-- api: core/automation AutomationCurve -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Immutable reactive snapshots through `.value`; `$` exposes the raw signal for advanced use. Construction and every `.value` replacement copy, sort and freeze the points; an invalid replacement throws and keeps the old snapshot. To edit, assign a new array. Times are finite, nonnegative and unique, in caller-chosen units. Values are finite; nothing is normalized, clamped or range-checked, so the caller validates its parameter's domain. At least one point is required. A `shape` describes the segment leaving its point, and at an exact point time the new point's value applies. The curve has no audio resources and no dispose method; read `.value` inside an effect or framework binding to redraw editors.

```typescript fragment: generated from the declarations
class AutomationCurve {
  readonly $: SignalAccessor<readonly AutomationPoint[]>;
  constructor(points: readonly AutomationPoint[]);
  get value(): readonly AutomationPoint[];
  set value(points: readonly AutomationPoint[]);
  valueAt(time: number): number;
}
```

| Member      | What it does                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$`         | Raw signal of the points: `$()` reads (tracked), `$(points)` writes with the same validation as `.value =`.                                                   |
| `value`     | The frozen points, sorted by time; assigning validates, sorts and copies them. Tracked.                                                                       |
| `valueAt()` | Value at `time` (seconds, or beats when the clip plays it in beats); constant before the first point and after the last; finite negative queries are allowed. |

<!-- /api -->

### Curve helpers

<!-- api: core/automation curveProgress curveThrough expandCurves -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Where a segment with this `curve` is at progress `u` (0 to 1): `u ** (2 ** (-3 * curve))`, exactly 0 at 0 and 1 at 1; `curve` 0 or absent leaves `u` as it is.

```typescript fragment: generated from the declarations
function curveProgress(u: number, curve?: number): number;
```

The `curve` (-1 to 1) whose segment has covered the fraction `reached` of its range at progress `at` (default the middle), for an editor that lets a handle on the segment be dragged: 0.5 at the middle is straight (0). A `reached` past what a curve of 1 or -1 gives is clamped to that curve. Rounded to thousandths, which is far finer than a hand sets it.

```typescript fragment: generated from the declarations
function curveThrough(reached: number, at?: number): number;
```

`points` with every bent segment replaced by the straight sub-ramps that follow it to within 1% of its range (the gap stays under 0.5%, with at most 64 of them): the same polyline for a reader or writer that knows only straight segments. The points come back without `curve`; a curve with no bend is returned as it is. `minGap` drops a sub-point closer than that to the one before it.

```typescript fragment: generated from the declarations
function expandCurves(points: readonly AutomationPoint[], minGap?: number): readonly AutomationPoint[];
```

<!-- /api -->

### AutomationTarget

<!-- api: core/automation AutomationTarget audioParamTarget -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Exclusive scheduling capability. program replaces events from `when` onward; points are nonempty, frozen and in relative seconds starting at zero. hold cancels future events while preserving the value at the supplied absolute audio time. Domain adapters own target resolution and nonlinear fanout, and must implement both methods. If `program` throws, the binding attempts an immediate hold, becomes stopped and rethrows the original error unwrapped. Signal reads inside an adapter do not become scheduling dependencies.

```typescript fragment: generated from the declarations
interface AutomationTarget {
  program(points: readonly AutomationPoint[], when: number): void;
  hold(time: number): void;
}
```

| Member      | What it does                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------ |
| `program()` | Replaces events from absolute AudioContext `when` seconds; point times are relative seconds from zero. |
| `hold()`    | Cancels future events and holds the value at absolute audio `time` (seconds).                          |

Explicitly targets a native timeline, including `schedulableParam.audioParam`. Pass the native `AudioParam`, for example `effect.params.wet.audioParam`; a plain `Param<number>` supports immediate values only. A macro implemented by a `SchedulableParam` subclass may fan out to several parameters, so use a domain adapter for it. Stop holds the audio timeline, including an in-progress ramp, and needs native `cancelAndHoldAtTime`. A bent segment is programmed as consecutive `linearRampToValueAtTime` sub-ramps, as few as keep every gap within 0.5% of the segment's range and at most 64 (not `setValueCurveAtTime`, so hold and reprogramming keep working).

```typescript fragment: generated from the declarations
function audioParamTarget(param: AudioParam): AutomationTarget;
```

<!-- /api -->

### AutomationStartOptions

<!-- api: core/automation AutomationStartOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

```typescript fragment: generated from the declarations
interface AutomationStartOptions {
  when?: number;
  from?: number;
  to?: number;
  secondsPerUnit?: number;
}
```

| Member           | What it does                                                            |
| ---------------- | ----------------------------------------------------------------------- |
| `when`           | Absolute audio seconds. A past time is clamped to now. Default: now.    |
| `from`           | Curve position. Default: 0.                                             |
| `to`             | Curve endpoint, captured at start. Default: max(from, last point time). |
| `secondsPerUnit` | Constant conversion from curve units to audio seconds. Default: 1.      |

<!-- /api -->

### AutomationBinding

<!-- api: core/automation AutomationBinding -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Finite native scheduling, with reactive reprogramming and explicit ownership/cleanup. The context needs only a `currentTime` getter, and native targets must belong to that audio clock. All finite events are scheduled up front, and live curve edits replace the events from now onward without restarting sources. There is no JS timer, loop, tempo map or transport; use `AutomationClip` for those. Choose a common future `when` when a source and the automation need a shared start. The binding owns its target's scheduled events from its start time onward: stop it before a manual `.value` write, target rebind, preset restore or processor destruction. It borrows its target and context and disposes neither; dispose it before the processor. It adds no poller and does not change `SchedulableParam` readback. `position` and `curve.valueAt(position)` give the planned value, not a measurement of the rendered output.

```typescript fragment: generated from the declarations
class AutomationBinding {
  readonly context: Pick<BaseAudioContext, "currentTime">;
  readonly curve: AutomationCurve;
  constructor(context: Pick<BaseAudioContext, "currentTime">, curve: AutomationCurve, target: AutomationTarget);
  get position(): number;
  start(options?: AutomationStartOptions): void;
  stop(): void;
  dispose(): void;
}
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`   | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `curve`     | The curve this binding plays; edits reprogram the running automation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `position`  | Audio-clock position, clamped to the range. After the endpoint the final value holds and the binding stays subscribed until stop or dispose; `stop` retains the stopped position.                                                                                                                                                                                                                                                                                                                                                                                               |
| `start()`   | Plays the curve from `options.from` (curve units, default 0) to `options.to` at audio time `options.when` (default now), converting units with `secondsPerUnit` (default 1). Throws when disposed or an option is not finite. Times are nonnegative and `to >= from`; invalid options leave an existing run untouched. A zero-length range sets a constant. `to` is captured at start, so extending the curve does not extend a run; call `start` again to change the range or scale. A future `when` keeps the `from` position until then. A later start replaces the old run. |
| `stop()`    | Cancel queued events now, including a not-yet-started run, and hold the current target value. Does not dispose the target.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `dispose()` | Dispose before the borrowed target/processor. Safe to call repeatedly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

<!-- /api -->

### AutomationClip

<!-- api: core/automation AutomationClip AutomationClipOptions AutomationClipWindow AutomationClipTransport -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Automation points in beats, aligned with a Clock: `clock.attach(clip)` maps curve beat 0 to transport beat 0. Follows live tempo and curve edits, including inside the look-ahead. Pause, stop, seek, detach and dispose cancel queued automation while holding the target's actual current value. Resume/seek continue at the clock's beat. Nonlinear beat/time mappings use linear segments no longer than 1 ms, with exact knots and loop seams. One clip follows one clock at a time and borrows its exclusive target; dispose before the target, and leave a shared clock alive when closing one panel. Curve time is in beats and its beat 0 is the transport's beat 0; attaching during playback uses the current position. A future start leaves the target unchanged until it. Linear curves become short linear segments in audio time (up to 1 ms each under a changing tempo); knots, hold jumps and loop seams keep their mapped times. `cells.attached` is read-only state. The function returned by `clock.attach` detaches the clip; attach again to enable it at the current position.

```typescript fragment: generated from the declarations
class AutomationClip {
  readonly curve: AutomationCurve;
  readonly cells: Readonly<{
    attached: ReadonlyCell<boolean>;
  }>;
  constructor(curve: AutomationCurve, options: AutomationClipOptions);
  attached(handle: AutomationClipTransport): () => void;
  schedule(window: AutomationClipWindow, timing: BeatTiming): void;
  reset(): void;
  transport(
    change: Readonly<{
      type: string;
    }>,
  ): void;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member             | What it does                                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `curve`            | The curve this clip plays; edits reprogram the running automation.                                                                                                   |
| `cells`            | —                                                                                                                                                                    |
| `attached()`       | Clock scheduler contract; a single active transport owns the target timeline. A second attachment throws and keeps the first.                                        |
| `schedule()`       | Clock scheduler contract; applications use clock.attach(clip).                                                                                                       |
| `reset()`          | Clock scheduler contract: preserve actual current audio while cancelling the old mapping.                                                                            |
| `transport()`      | Clock scheduler contract: a tempo edit re-times queued points from the transport.                                                                                    |
| `dispose()`        | Detach, cancel owned automation and stop watching curve edits; safe to call twice. `[Symbol.dispose]()` does the same, and an aborted constructor `signal` calls it. |
| `[Symbol.dispose]` | —                                                                                                                                                                    |

```typescript fragment: generated from the declarations
interface AutomationClipOptions {
  target: AutomationTarget;
  loop?: boolean;
  length?: number;
  signal?: AbortSignal;
}
```

| Member   | What it does                                                                                                                                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `target` | Exclusive destination; use audioParamTarget(param.audioParam) for a schedulable parameter.                                                                                                                                                                   |
| `loop`   | Repeat every `length` beats. Default false.                                                                                                                                                                                                                  |
| `length` | Positive beats; default the curve's last point time, following edits. A shorter length truncates the curve; a longer one holds its last value before wrapping. A looping clip needs a positive length. A finite single-point curve holds its constant value. |
| `signal` | Aborting disposes the clip and detaches it from its clock.                                                                                                                                                                                                   |

Structural clock scheduler window; applications attach the clip instead of calling schedule.

```typescript fragment: generated from the declarations
interface AutomationClipWindow {
  beat: {
    start: number;
    end: number;
  };
  time: {
    current: number;
  };
  own(event: CancellableEvent, when: number): void;
}
```

| Member  | What it does                                                                          |
| ------- | ------------------------------------------------------------------------------------- |
| `beat`  | Quarter-note beat interval to schedule, half-open [start, end).                       |
| `time`  | `current`: the audio-context time of the tick, in seconds.                            |
| `own()` | Registers an event at absolute AudioContext seconds for later transport cancellation. |

Structural Clock handle, so this pure module never imports a clock or constructs audio nodes.

```typescript fragment: generated from the declarations
interface AutomationClipTransport {
  readonly timeline: BeatTiming & {
    readonly now: number;
  };
  refresh(): void;
  detach(): void;
}
```

| Member      | What it does                                                                     |
| ----------- | -------------------------------------------------------------------------------- |
| `timeline`  | Borrowed beat/audio-time mapping with the current absolute AudioContext seconds. |
| `refresh()` | Retracts and refills pending automation after an edit.                           |
| `detach()`  | Stops following the transport and retracts owned automation.                     |

<!-- /api -->

## Common errors

| Message                                                                                              | Cause                                                                                               | Fix                                                                                                                          |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `AutomationCurve needs nonempty finite points with nonnegative unique times and linear/hold shapes.` | Invalid curve replacement                                                                           | Supply finite `{ time, value, shape }` points with unique times >= 0; replace `.value` instead of mutating frozen snapshots. |
| `AutomationCurve point curve must be a finite number from -1 to 1.`                                  | A point's `curve` is not a finite number in -1..1 (also thrown by the `Project` automation setters) | Pass a `curve` from -1 to 1, or leave it out for a straight segment.                                                         |
| `AutomationCurve sample time must be finite.`                                                        | Nonfinite query                                                                                     | Pass finite curve coordinates to `valueAt`.                                                                                  |
| `AutomationBinding needs finite nonnegative times, to >= from, and positive secondsPerUnit.`         | Invalid start/range/scale or overflow                                                               | Correct start options; current run is preserved.                                                                             |
| `AutomationClip target needs program and hold methods.`                                              | Invalid target adapter                                                                              | Supply an `AutomationTarget`, or wrap a native parameter with `audioParamTarget`.                                            |
| `AutomationClip length must be positive finite beats.`                                               | Invalid explicit length                                                                             | Supply a finite length greater than zero, or omit it to follow the last point.                                               |
| `AutomationClip loop needs a positive length in beats.`                                              | A looping curve has no positive endpoint or length                                                  | Supply a positive `length` or a curve whose last point is after beat zero.                                                   |
| `AutomationClip is disposed.`                                                                        | Attaching a disposed clip                                                                           | Create a new clip.                                                                                                           |
| `AutomationClip is already attached to a clock.`                                                     | One clip was attached to two clocks                                                                 | Detach it from the first clock before attaching elsewhere.                                                                   |
| `AutomationBinding is disposed.`                                                                     | Reusing disposed binding                                                                            | Create a new binding; dispose bindings before their borrowed targets.                                                        |
