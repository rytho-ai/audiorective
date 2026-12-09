import { CURVE_TOLERANCE, curveKnots, curveProgress, fitSlice } from "./automation-curve";
import type { AutomationPoint } from "./automation";

// The point helpers that only sibling packages use. `internal.ts` re-exports them as `@audiorective/core/internal`; `automation.ts` uses them for its own classes.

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

export function segment(points: readonly AutomationPoint[], time: number): number {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (points[mid].time <= time) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}

export function sample(points: readonly AutomationPoint[], time: number): number {
  const i = segment(points, time);
  const a = points[i];
  const b = points[i + 1];
  if (time <= a.time || !b || a.shape === "hold") return a.value;
  const ratio = curveProgress((time - a.time) / (b.time - a.time), a.curve);
  return a.value * (1 - ratio) + b.value * ratio;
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
