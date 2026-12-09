/**
 * The bend of an automation segment, pure and shared by the curve, its scheduling targets and the project editors.
 * A segment leaving a point with `curve` c runs a to b along `a + (b - a) * u ** (2 ** (-3 * c))`, `u` being the progress 0 to 1 across it.
 */

/** Largest gap, as a fraction of |b - a|, between a bent segment and the straight sub-ramps that approximate it. */
export const CURVE_TOLERANCE = 0.005;
/** Most sub-ramps one bent segment is approximated with. */
export const MAX_CURVE_STEPS = 64;

const exponent = (curve: number): number => 2 ** (-3 * curve);

/** Where a segment with this `curve` is at progress `u` (0 to 1): `u ** (2 ** (-3 * curve))`, exactly 0 at 0 and 1 at 1; `curve` 0 or absent leaves `u` as it is. */
export function curveProgress(u: number, curve?: number): number {
  if (!curve) return u;
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return u ** exponent(curve);
}

/**
 * The `curve` (-1 to 1) whose segment has covered the fraction `reached` of its range at progress `at` (default the middle), for an editor that lets a handle on the segment be dragged: 0.5 at the middle is
 * straight (0). A `reached` past what a curve of 1 or -1 gives is clamped to that curve. Rounded to thousandths, which is far finer than a hand sets it.
 */
export function curveThrough(reached: number, at = 0.5): number {
  if (!(at > 0 && at < 1) || !Number.isFinite(reached)) return 0;
  if (reached <= at ** 8) return -1;
  if (reached >= at ** 0.125) return 1;
  return Math.round((-Math.log2(Math.log(reached) / Math.log(at)) / 3) * 1000) / 1000 || 0;
}

const SAMPLES = [0.05, 0.1, 0.2, 0.35, 0.5, 0.65, 0.8, 0.9, 0.95];
const cache = new Map<number, readonly number[]>();

/** The largest gap between `curve` and the polyline through `knots`, as a fraction of the segment's range. */
function deviation(curve: number, knots: readonly number[]): number {
  let worst = 0;
  for (let i = 0; i + 1 < knots.length; i++) {
    const u0 = knots[i];
    const u1 = knots[i + 1];
    const y0 = curveProgress(u0, curve);
    const y1 = curveProgress(u1, curve);
    for (const v of SAMPLES) {
      const u = u0 + (u1 - u0) * v;
      worst = Math.max(worst, Math.abs(curveProgress(u, curve) - (y0 + (y1 - y0) * v)));
    }
  }
  return worst;
}

/**
 * Progress values 0 to 1 (both included, increasing) at which the straight sub-ramps approximating a bent segment meet: none between for a straight segment, otherwise
 * `(k / n) ** (2 / exponent)`, the spacing that gives every sub-ramp the same gap to the curve, with the fewest `n` (at most `MAX_CURVE_STEPS`) that keeps every gap within `CURVE_TOLERANCE`.
 */
export function curveKnots(curve?: number): readonly number[] {
  if (!curve) return [0, 1];
  const known = cache.get(curve);
  if (known) return known;
  const spread = 2 / exponent(curve);
  let knots: number[] = [0, 1];
  for (let n = 2; n <= MAX_CURVE_STEPS; n++) {
    knots = Array.from({ length: n + 1 }, (_, k) => (k === n ? 1 : (k / n) ** spread));
    if (deviation(curve, knots) <= CURVE_TOLERANCE) break;
  }
  if (cache.size >= 256) cache.clear();
  cache.set(curve, Object.freeze(knots));
  return cache.get(curve)!;
}

/**
 * The `curve` that best makes the part of a bent segment between progress `from` and `to` (0 to 1) a segment of its own, and how far that is from the original part
 * (a fraction of the part's range). A part that starts at the segment's start keeps its shape exactly; one that starts later is not itself a power curve, so the fit is the closest one.
 */
export function fitSlice(curve: number | undefined, from: number, to: number): { curve: number; error: number } {
  if (!curve) return { curve: 0, error: 0 };
  if (from <= 0) return { curve, error: 0 };
  const f0 = curveProgress(from, curve);
  const span = curveProgress(to, curve) - f0;
  if (!(to > from) || !(span > 1e-12)) return { curve: 0, error: 0 };
  const grid = Array.from({ length: 33 }, (_, i) => i / 32);
  const targets = grid.map((v) => (curveProgress(from + (to - from) * v, curve) - f0) / span);
  const error = (c: number) => grid.reduce((worst, v, i) => Math.max(worst, Math.abs(curveProgress(v, c) - targets[i])), 0);
  let best = 0;
  let least = error(0);
  const scan = (center: number, step: number, count: number) => {
    for (let i = -count; i <= count; i++) {
      const c = Math.max(-1, Math.min(1, center + i * step));
      const e = error(c);
      if (e < least) {
        least = e;
        best = c;
      }
    }
  };
  scan(0, 0.02, 50);
  scan(best, 0.002, 10);
  scan(best, 0.0002, 10);
  return { curve: Math.abs(best) < 1e-4 ? 0 : Number(best.toFixed(4)), error: least };
}
