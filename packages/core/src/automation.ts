import { effect, getActiveSub, setActiveSub, signal } from "alien-signals";
import { curveKnots, curveProgress, curveThrough } from "./automation-curve";
import { normalizeAutomationPoint, sample, windowPoints } from "./automation-points";
import type { SignalAccessor } from "./types";

export { curveProgress, curveThrough };

/** Shape describes the segment leaving this point. Time is in caller-chosen units. */
export interface AutomationPoint {
  /** Position on the curve in its own unit (seconds, or beats when played through an `AutomationClip`); 0 or more, unique per curve. */
  readonly time: number;
  /** Target amount in the bound parameter's units; not normalized automatically. */
  readonly value: number;
  /** Interpolation toward the next point: a linear ramp or a held value. */
  readonly shape: "linear" | "hold";
  /**
   * Bend of the segment leaving this point, from -1 to 1; only a `"linear"` point has one, and absent or 0 is a straight ramp. With progress `u` from 0 to 1 across the segment the value is
   * `a + (b - a) * u ** (2 ** (-3 * curve))`: 1 rises fast then flattens (exponent 1/8), -1 starts slow then rises fast (exponent 8), and `+c` and `-c` are mirror images across the diagonal. Endpoints are exact.
   * A `curve` that is not a finite number from -1 to 1 throws `RangeError`. A `curve` on a `"hold"` point is dropped, not refused, so toggling a point's shape never throws.
   */
  readonly curve?: number;
}

function pointsCopy(points: readonly AutomationPoint[]): readonly AutomationPoint[] {
  if (
    !Array.isArray(points) ||
    points.length === 0 ||
    Array.from(points).some(
      (p) => !p || !Number.isFinite(p.time) || p.time < 0 || !Number.isFinite(p.value) || (p.shape !== "linear" && p.shape !== "hold"),
    )
  ) {
    throw new RangeError("AutomationCurve needs nonempty finite points with nonnegative unique times and linear/hold shapes.");
  }
  const copy = points.map(normalizeAutomationPoint).sort((a, b) => a.time - b.time);
  if (copy.some((p, i) => i > 0 && p.time === copy[i - 1].time)) {
    throw new RangeError("AutomationCurve needs nonempty finite points with nonnegative unique times and linear/hold shapes.");
  }
  return Object.freeze(copy);
}

/**
 * `points` with every bent segment replaced by the straight sub-ramps that follow it to within 1% of its range (the gap stays under 0.5%, with at most 64 of them): the same polyline for a reader or
 * writer that knows only straight segments. The points come back without `curve`; a curve with no bend is returned as it is. `minGap` drops a sub-point closer than that to the one before it.
 */
export function expandCurves(points: readonly AutomationPoint[], minGap = 0): readonly AutomationPoint[] {
  if (!points.some((point) => point.curve && point.shape === "linear")) return points;
  const out: AutomationPoint[] = [];
  points.forEach((point, i) => {
    out.push(Object.freeze({ time: point.time, value: point.value, shape: point.shape }));
    const next = points[i + 1];
    if (!next || !point.curve || point.shape !== "linear") return;
    const length = next.time - point.time;
    const knots = curveKnots(point.curve);
    for (let k = 1; k < knots.length - 1; k++) {
      const time = point.time + knots[k] * length;
      if (time - out[out.length - 1].time <= minGap || next.time - time <= minGap) continue;
      const f = curveProgress(knots[k], point.curve);
      out.push(Object.freeze({ time, value: point.value * (1 - f) + next.value * f, shape: "linear" as const }));
    }
  });
  return Object.freeze(out);
}

/**
 * Immutable reactive snapshots through `.value`; `$` exposes the raw signal for advanced use.
 * Construction and every `.value` replacement copy, sort and freeze the points; an invalid replacement throws and keeps the old snapshot. To edit, assign a new array.
 * Times are finite, nonnegative and unique, in caller-chosen units. Values are finite; nothing is normalized, clamped or range-checked, so the caller validates its parameter's domain.
 * At least one point is required. A `shape` describes the segment leaving its point, and at an exact point time the new point's value applies.
 * The curve has no audio resources and no dispose method; read `.value` inside an effect or framework binding to redraw editors.
 */
export class AutomationCurve {
  /** Raw signal of the points: `$()` reads (tracked), `$(points)` writes with the same validation as `.value =`. */
  readonly $: SignalAccessor<readonly AutomationPoint[]>;

  constructor(points: readonly AutomationPoint[]) {
    const raw = signal(pointsCopy(points));
    // Raw `$(points)` writes get the same validation, sorting and freezing as `.value =`.
    this.$ = ((...args: [] | [readonly AutomationPoint[]]) => {
      if (args.length === 0) return raw();
      raw(pointsCopy(args[0]));
    }) as SignalAccessor<readonly AutomationPoint[]>;
  }

  /** The frozen points, sorted by time; assigning validates, sorts and copies them. Tracked. */
  get value(): readonly AutomationPoint[] {
    return this.$();
  }

  set value(points: readonly AutomationPoint[]) {
    this.$(points);
  }

  /** Value at `time` (seconds, or beats when the clip plays it in beats); constant before the first point and after the last; finite negative queries are allowed. */
  valueAt(time: number): number {
    if (!Number.isFinite(time)) throw new RangeError("AutomationCurve sample time must be finite.");
    return sample(this.value, time);
  }
}

/**
 * Exclusive scheduling capability. program replaces events from `when` onward;
 * points are nonempty, frozen and in relative seconds starting at zero. hold cancels future events while
 * preserving the value at the supplied absolute audio time. Domain adapters own target resolution and nonlinear fanout, and must implement both methods.
 * If `program` throws, the binding attempts an immediate hold, becomes stopped and rethrows the original error unwrapped. Signal reads inside an adapter do not become scheduling dependencies.
 */
export interface AutomationTarget {
  /** Replaces events from absolute AudioContext `when` seconds; point times are relative seconds from zero. */
  program(points: readonly AutomationPoint[], when: number): void;
  /** Cancels future events and holds the value at absolute audio `time` (seconds). */
  hold(time: number): void;
}

/**
 * Explicitly targets a native timeline, including `schedulableParam.audioParam`. Pass the native `AudioParam`, for example `effect.params.wet.audioParam`; a plain `Param<number>` supports immediate values only.
 * A macro implemented by a `SchedulableParam` subclass may fan out to several parameters, so use a domain adapter for it. Stop holds the audio timeline, including an in-progress ramp, and needs native `cancelAndHoldAtTime`.
 * A bent segment is programmed as consecutive `linearRampToValueAtTime` sub-ramps, as few as keep every gap within 0.5% of the segment's range and at most 64 (not `setValueCurveAtTime`, so hold and reprogramming keep working).
 */
export function audioParamTarget(param: AudioParam): AutomationTarget {
  return {
    hold(time) {
      param.cancelAndHoldAtTime(time);
    },
    program(source, when) {
      // A bent segment is a run of straight ramps, so a seek, a cancel or a reprogram in the middle of one only meets ordinary events.
      const points = expandCurves(source);
      param.cancelAndHoldAtTime(when);
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (i === 0 || points[i - 1].shape === "hold") param.setValueAtTime(p.value, when + p.time);
        else param.linearRampToValueAtTime(p.value, when + p.time);
      }
    },
  };
}

export interface AutomationStartOptions {
  /** Absolute audio seconds. A past time is clamped to now. Default: now. */
  when?: number;
  /** Curve position. Default: 0. */
  from?: number;
  /** Curve endpoint, captured at start. Default: max(from, last point time). */
  to?: number;
  /** Constant conversion from curve units to audio seconds. Default: 1. */
  secondsPerUnit?: number;
}

interface Anchor {
  when: number;
  from: number;
  to: number;
  secondsPerUnit: number;
}

// Target callbacks may read other signals; those must not become curve dependencies.
function withoutTracking<T>(fn: () => T): T {
  const previous = getActiveSub();
  setActiveSub(undefined);
  try {
    return fn();
  } finally {
    setActiveSub(previous);
  }
}

/**
 * Finite native scheduling, with reactive reprogramming and explicit ownership/cleanup.
 * The context needs only a `currentTime` getter, and native targets must belong to that audio clock. All finite events are scheduled up front, and live curve edits replace the events from now onward
 * without restarting sources. There is no JS timer, loop, tempo map or transport; use `AutomationClip` for those. Choose a common future `when` when a source and the automation need a shared start.
 * The binding owns its target's scheduled events from its start time onward: stop it before a manual `.value` write, target rebind, preset restore or processor destruction.
 * It borrows its target and context and disposes neither; dispose it before the processor. It adds no poller and does not change `SchedulableParam` readback.
 * `position` and `curve.valueAt(position)` give the planned value, not a measurement of the rendered output.
 */
export class AutomationBinding {
  private _anchor?: Anchor;
  private _position = 0;
  private _disposed = false;
  private readonly _dispose: () => void;

  constructor(
    readonly context: Pick<BaseAudioContext, "currentTime">,
    /** The curve this binding plays; edits reprogram the running automation. */
    readonly curve: AutomationCurve,
    private readonly target: AutomationTarget,
  ) {
    this._dispose = withoutTracking(() =>
      effect(() => {
        const points = curve.value;
        if (this._anchor) withoutTracking(() => this._program(points));
      }),
    );
  }

  /** Audio-clock position, clamped to the range. After the endpoint the final value holds and the binding stays subscribed until stop or dispose; `stop` retains the stopped position. */
  get position(): number {
    const a = this._anchor;
    return a ? Math.min(a.to, a.from + Math.max(0, this.context.currentTime - a.when) / a.secondsPerUnit) : this._position;
  }

  /**
   * Plays the curve from `options.from` (curve units, default 0) to `options.to` at audio time `options.when` (default now), converting units with `secondsPerUnit` (default 1). Throws when disposed or an option is not finite.
   * Times are nonnegative and `to >= from`; invalid options leave an existing run untouched. A zero-length range sets a constant. `to` is captured at start, so extending the curve does not extend a run; call `start` again to change the range or scale.
   * A future `when` keeps the `from` position until then. A later start replaces the old run.
   */
  start(options: AutomationStartOptions = {}): void {
    if (this._disposed) throw new Error("AutomationBinding is disposed.");
    const now = this.context.currentTime;
    const from = options.from ?? 0;
    const to =
      options.to ??
      Math.max(
        from,
        withoutTracking(() => this.curve.value.at(-1)!.time),
      );
    const when = options.when ?? now;
    const secondsPerUnit = options.secondsPerUnit ?? 1;
    if (
      ![from, to, when, secondsPerUnit].every(Number.isFinite) ||
      from < 0 ||
      to < from ||
      when < 0 ||
      secondsPerUnit <= 0 ||
      !Number.isFinite(Math.max(now, when) + (to - from) * secondsPerUnit)
    ) {
      throw new RangeError("AutomationBinding needs finite nonnegative times, to >= from, and positive secondsPerUnit.");
    }
    this.stop();
    this._anchor = { when: Math.max(now, when), from, to, secondsPerUnit };
    withoutTracking(() => this._program(this.curve.value));
  }

  private _program(points: readonly AutomationPoint[]): void {
    const a = this._anchor!;
    const when = Math.max(a.when, this.context.currentTime);
    const from = Math.min(a.to, a.from + (when - a.when) / a.secondsPerUnit);
    const window = windowPoints(points, from, a.to).map((p) => ({ ...p, time: p.time * a.secondsPerUnit }));
    try {
      this.target.program(Object.freeze(window.map((p) => Object.freeze(p))), when);
    } catch (error) {
      this._position = this.position;
      this._anchor = undefined;
      // A target may have partially scheduled before failing. Preserve the original error.
      try {
        this.target.hold(this.context.currentTime);
      } catch {
        /* best-effort cleanup */
      }
      throw error;
    }
  }

  /** Cancel queued events now, including a not-yet-started run, and hold the current target value. Does not dispose the target. */
  stop(): void {
    if (!this._anchor) return;
    this._position = this.position;
    this._anchor = undefined;
    withoutTracking(() => this.target.hold(this.context.currentTime));
  }

  /** Dispose before the borrowed target/processor. Safe to call repeatedly. */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._dispose();
    this.stop();
  }
}

export { AutomationClip, type AutomationClipOptions, type AutomationClipWindow, type AutomationClipTransport } from "./AutomationClip";
