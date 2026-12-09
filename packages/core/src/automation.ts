import { effect, getActiveSub, setActiveSub, signal } from "alien-signals";
import { CURVE_TOLERANCE, MAX_CURVE_STEPS, curveKnots, curveProgress, curveThrough, fitSlice } from "./automation-curve";
import type { SignalAccessor } from "./types";

export { CURVE_TOLERANCE, MAX_CURVE_STEPS, curveKnots, curveProgress, curveThrough };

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
   * `a + (b - a) * u ** (2 ** (-3 * curve))`: 1 rises fast then flattens (exponent 1/8), -1 starts slow then rises fast (exponent 8), and a negative curve mirrors the positive one.
   */
  readonly curve?: number;
}

const CURVE_MESSAGE = "AutomationCurve point curve must be a finite number from -1 to 1.";

/**
 * The point as an `AutomationCurve` stores it: only `time`, `value`, `shape` and, when it bends, `curve`. A `curve` of 0, or on a `"hold"` point (a step has no bend), is dropped. Throws `RangeError` for a `curve`
 * that is not a finite number from -1 to 1. Time and value are not checked here: their owner's range rules apply.
 */
export function normalizeAutomationPoint(point: AutomationPoint): AutomationPoint {
  const curve = point.curve;
  if (curve !== undefined && (typeof curve !== "number" || !Number.isFinite(curve) || curve < -1 || curve > 1)) throw new RangeError(CURVE_MESSAGE);
  return Object.freeze(
    curve && point.shape === "linear"
      ? { time: point.time, value: point.value, shape: point.shape, curve }
      : { time: point.time, value: point.value, shape: point.shape },
  );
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

function segment(points: readonly AutomationPoint[], time: number): number {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (points[mid].time <= time) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}

function sample(points: readonly AutomationPoint[], time: number): number {
  const i = segment(points, time);
  const a = points[i];
  const b = points[i + 1];
  if (time <= a.time || !b || a.shape === "hold") return a.value;
  const ratio = curveProgress((time - a.time) / (b.time - a.time), a.curve);
  return a.value * (1 - ratio) + b.value * ratio;
}

/**
 * `points` with every bent segment replaced by the straight sub-ramps that follow it to within `CURVE_TOLERANCE` of its range (at most `MAX_CURVE_STEPS` of them): the same polyline for a reader or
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
 * The points that carry on the curve from time `at` (any time on it, in its own unit) to `until` (default the end of the segment in force), for an editor that cuts a curve there: one point at `at` with the value
 * there and the shape of the segment in force, and when that segment is bent, either the closest curve for its remaining part (when within twice `CURVE_TOLERANCE` of the original, always for a part that ends early
 * and begins at the segment's start) or, when no such curve exists, the straight sub-ramps that follow the original, so a bend is never lost to more than 1% of its range. Times stay in the curve's own frame.
 */
export function leadPoints(points: readonly AutomationPoint[], at: number, until = Infinity): AutomationPoint[] {
  const i = points.findLastIndex((p) => p.time <= at);
  const a = points[i];
  const b = points[i + 1];
  const value = sample(points, at);
  if (!a) return [{ time: at, value, shape: "hold" }];
  if (!a.curve || a.shape !== "linear" || !b) return [{ time: at, value, shape: a.shape }];
  const length = b.time - a.time;
  const from = (at - a.time) / length;
  const to = Math.min(1, (until - a.time) / length);
  const fit = fitSlice(a.curve, from, to);
  if (fit.error <= 2 * CURVE_TOLERANCE)
    return [fit.curve ? { time: at, value, shape: "linear", curve: fit.curve } : { time: at, value, shape: "linear" }];
  const out: AutomationPoint[] = [{ time: at, value, shape: "linear" }];
  for (const knot of curveKnots(a.curve)) {
    if (knot <= from || knot >= to) continue;
    const f = curveProgress(knot, a.curve);
    out.push({ time: a.time + knot * length, value: a.value * (1 - f) + b.value * f, shape: "linear" });
  }
  return out;
}

/**
 * The part of `points` from `from` to `to` (curve units) as points that start at 0: a first point at `from` with the value there and the shape of the segment in force, the points inside, and, when `to` is given
 * and after `from`, a closing `"hold"` point at `to - from`. A bent segment that lies whole inside keeps its `curve`; one that is cut at either end comes as the straight sub-ramps that follow it.
 */
export function windowPoints(points: readonly AutomationPoint[], from: number, to = Infinity): AutomationPoint[] {
  const i = segment(points, from);
  const governing = points[i];
  const out: AutomationPoint[] = [{ time: 0, value: sample(points, from), shape: from < points[0].time ? "hold" : governing.shape }];
  const inside = points.filter((p) => p.time > from && p.time < to);
  const end = Number.isFinite(to) && to > from ? to : undefined;
  const ends = [...inside.map((p) => p.time), ...(end === undefined ? [] : [end])];
  let start = from;
  let origin = from < points[0].time ? undefined : governing;
  let k = 0;
  for (const stop of ends) {
    const next = points[segment(points, start) + 1];
    if (origin?.curve && origin.shape === "linear" && next) {
      if (start === origin.time && stop === next.time) out[out.length - 1] = { ...out[out.length - 1], curve: origin.curve };
      else {
        const length = next.time - origin.time;
        for (const knot of curveKnots(origin.curve)) {
          const time = origin.time + knot * length;
          if (time > start && time < stop) {
            const f = curveProgress(knot, origin.curve);
            out.push({ time: time - from, value: origin.value * (1 - f) + next.value * f, shape: "linear" });
          }
        }
      }
    }
    if (stop === end && k === inside.length) out.push({ time: stop - from, value: sample(points, stop), shape: "hold" });
    else {
      const p = inside[k++];
      out.push({ time: p.time - from, value: p.value, shape: p.shape });
      origin = p;
    }
    start = stop;
  }
  return out;
}

/** Immutable reactive snapshots through `.value`; `$` exposes the raw signal for advanced use. */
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
 * points are relative seconds starting at zero. hold cancels future events while
 * preserving the value at the supplied absolute audio time. Domain adapters own fanout.
 */
export interface AutomationTarget {
  /** Replaces events from absolute AudioContext `when` seconds; point times are relative seconds from zero. */
  program(points: readonly AutomationPoint[], when: number): void;
  /** Cancels future events and holds the value at absolute audio `time` (seconds). */
  hold(time: number): void;
}

/** Explicitly targets a native timeline, including `schedulableParam.audioParam`. */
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

/** Finite native scheduling, with reactive reprogramming and explicit ownership/cleanup. */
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

  /** Audio-clock position, clamped to the range; stop retains the stopped position. */
  get position(): number {
    const a = this._anchor;
    return a ? Math.min(a.to, a.from + Math.max(0, this.context.currentTime - a.when) / a.secondsPerUnit) : this._position;
  }

  /** Plays the curve from `options.from` (curve units, default 0) to `options.to` at audio time `options.when` (default now), converting units with `secondsPerUnit` (default 1). Throws when disposed or an option is not finite. */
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

  /** Cancel queued events now, including a not-yet-started run. Does not dispose the target. */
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
