import { describe, expect, test } from "vitest";
import {
  AutomationBinding,
  AutomationCurve,
  audioParamTarget,
  curveProgress,
  curveThrough,
  expandCurves,
  type AutomationPoint,
} from "../src/automation";
import { CURVE_TOLERANCE, MAX_CURVE_STEPS } from "../src/automation-curve";
import { curveKnots, leadPoints, normalizeAutomationPoint, windowPoints } from "../src/internal";

const bent = (curve: number, a = 0, b = 1, length = 1): AutomationCurve =>
  new AutomationCurve([
    { time: 0, value: a, shape: "linear", curve },
    { time: length, value: b, shape: "hold" },
  ]);

const CURVES = [-1, -0.75, -0.5, -0.25, -0.1, -0.01, 0.01, 0.1, 0.25, 0.5, 0.75, 1];

/** The largest gap between the sub-ramps of `curve` and the curve itself, over a fine grid of progress. */
function worstGap(curve: number): number {
  const knots = curveKnots(curve);
  let worst = 0;
  for (let i = 0; i + 1 < knots.length; i++) {
    const y0 = curveProgress(knots[i], curve);
    const y1 = curveProgress(knots[i + 1], curve);
    for (let j = 0; j <= 400; j++) {
      const v = j / 400;
      worst = Math.max(worst, Math.abs(curveProgress(knots[i] + (knots[i + 1] - knots[i]) * v, curve) - (y0 + (y1 - y0) * v)));
    }
  }
  return worst;
}

describe("curved segments: the maths", () => {
  test("endpoints are exact and f(0.5) follows u ** 2 ** (-3 c)", () => {
    for (const c of CURVES) {
      const curve = bent(c, 0.3, 0.9);
      expect(curve.valueAt(0)).toBe(0.3);
      expect(curve.valueAt(1)).toBe(0.9);
      expect(curve.valueAt(0.5)).toBeCloseTo(0.3 + 0.6 * 0.5 ** (2 ** (-3 * c)), 12);
    }
    // The table the docs show.
    const half = (c: number) => curveProgress(0.5, c);
    expect(half(0)).toBe(0.5);
    expect(half(1)).toBeCloseTo(0.917, 3);
    expect(half(-1)).toBeCloseTo(0.0039, 4);
    expect(half(0.5)).toBeCloseTo(0.78265, 4);
  });

  test("a curve of 1 rises fast and -1 starts slow, and +c and -c are inverse curves (mirror images across the diagonal)", () => {
    expect(bent(1).valueAt(0.1)).toBeGreaterThan(0.1);
    expect(bent(-1).valueAt(0.9)).toBeLessThan(0.9);
    for (const c of [0.1, 0.4, 0.8, 1]) for (const u of [0.05, 0.3, 0.5, 0.9]) expect(curveProgress(curveProgress(u, c), -c)).toBeCloseTo(u, 12);
  });

  test("a descending bent segment mirrors the rising one, and a straight one is untouched", () => {
    const up = bent(0.6, 0, 1);
    const down = bent(0.6, 1, 0);
    for (const t of [0.1, 0.4, 0.8]) expect(down.valueAt(t)).toBeCloseTo(1 - up.valueAt(t), 12);
    expect(bent(0, 2, 4).valueAt(0.25)).toBe(2.5);
  });

  test("the sub-ramps that approximate a bend stay within the tolerance, in at most MAX_CURVE_STEPS", () => {
    let worst = 0;
    for (const c of CURVES) {
      const knots = curveKnots(c);
      expect(knots[0]).toBe(0);
      expect(knots.at(-1)).toBe(1);
      expect(knots.length - 1).toBeLessThanOrEqual(MAX_CURVE_STEPS);
      expect(knots.every((k, i) => i === 0 || k > knots[i - 1])).toBe(true);
      worst = Math.max(worst, worstGap(c));
    }
    expect(worst).toBeLessThanOrEqual(CURVE_TOLERANCE);
    expect(worst).toBeLessThan(0.01);
    expect(curveKnots(0)).toEqual([0, 1]);
    expect(curveKnots(1).length - 1).toBeGreaterThan(curveKnots(0.1).length - 1);
  });
});

describe("curveThrough", () => {
  test("is the curve whose middle is at the given level, 0 for the straight middle, clamped to -1 and 1", () => {
    expect(curveThrough(0.5)).toBe(0);
    for (const c of [-1, -0.6, -0.1, 0.2, 0.7, 1]) expect(curveThrough(curveProgress(0.5, c))).toBeCloseTo(c, 2);
    expect(curveThrough(0.99)).toBe(1);
    expect(curveThrough(0.001)).toBe(-1);
    expect(curveThrough(0)).toBe(-1);
    expect(curveThrough(1)).toBe(1);
    expect(curveProgress(0.25, curveThrough(curveProgress(0.25, 0.4), 0.25))).toBeCloseTo(curveProgress(0.25, 0.4), 3);
    expect(curveThrough(NaN)).toBe(0);
  });
});

describe("curved segments: points and validation", () => {
  test("old points have no curve key and stay as they were", () => {
    const curve = new AutomationCurve([
      { time: 0, value: 0, shape: "linear" },
      { time: 1, value: 1, shape: "hold" },
    ]);
    expect(curve.value).toStrictEqual([
      { time: 0, value: 0, shape: "linear" },
      { time: 1, value: 1, shape: "hold" },
    ]);
    expect(curve.valueAt(0.25)).toBe(0.25);
  });

  test("a curve is kept on a linear point, and dropped when it is 0 or the point holds", () => {
    const curve = new AutomationCurve([
      { time: 0, value: 0, shape: "linear", curve: 0.5 },
      { time: 1, value: 1, shape: "linear", curve: 0 },
      { time: 2, value: 0, shape: "hold", curve: 0.7 },
      { time: 3, value: 1, shape: "hold" },
    ]);
    expect(curve.value).toStrictEqual([
      { time: 0, value: 0, shape: "linear", curve: 0.5 },
      { time: 1, value: 1, shape: "linear" },
      { time: 2, value: 0, shape: "hold" },
      { time: 3, value: 1, shape: "hold" },
    ]);
    expect(normalizeAutomationPoint({ time: 0, value: 1, shape: "hold", curve: -1 })).toStrictEqual({ time: 0, value: 1, shape: "hold" });
  });

  test.each([[NaN], [Infinity], [1.0001], [-1.5], ["0.5"], [null]])("refuses a curve of %j", (curve) => {
    const make = () => new AutomationCurve([{ time: 0, value: 0, shape: "linear", curve: curve as number }]);
    expect(make).toThrow(RangeError);
    // Even on a hold point: a bad value is refused before the point is normalised.
    expect(() => new AutomationCurve([{ time: 0, value: 0, shape: "hold", curve: curve as number }])).toThrow(RangeError);
  });

  test("a rejected write keeps the previous points", () => {
    const curve = bent(0.5);
    const before = curve.value;
    expect(() => (curve.value = [{ time: 0, value: 0, shape: "linear", curve: 2 }])).toThrow(RangeError);
    expect(curve.value).toBe(before);
  });
});

describe("curved segments: helpers for cuts and writers", () => {
  const points: AutomationPoint[] = [
    { time: 0, value: 0, shape: "linear", curve: 0.8 },
    { time: 4, value: 1, shape: "linear", curve: -0.6 },
    { time: 8, value: 0.2, shape: "hold" },
  ];
  const curve = new AutomationCurve(points);
  const polyline = (list: readonly AutomationPoint[]) => new AutomationCurve(list);

  test("expandCurves turns every bend into straight points within the tolerance, and returns a straight curve as it is", () => {
    const flat = [
      { time: 0, value: 0, shape: "linear" as const },
      { time: 1, value: 1, shape: "hold" as const },
    ];
    expect(expandCurves(flat)).toBe(flat);
    const dense = expandCurves(points);
    expect(dense.length).toBeGreaterThan(points.length);
    expect(dense.some((p) => p.curve !== undefined)).toBe(false);
    const line = polyline(dense);
    for (let t = 0; t <= 8; t += 0.01) expect(Math.abs(line.valueAt(t) - curve.valueAt(t))).toBeLessThan(0.01 * 1);
    // The original points are among them, in order and unique.
    expect(points.every((p) => dense.some((d) => d.time === p.time && d.value === p.value))).toBe(true);
    expect(dense.every((p, i) => i === 0 || p.time > dense[i - 1].time)).toBe(true);
  });

  test("windowPoints keeps a whole bent segment bent and cuts a partial one into sub-ramps within the tolerance", () => {
    const whole = windowPoints(points, 0, 4);
    expect(whole).toEqual([
      { time: 0, value: 0, shape: "linear", curve: 0.8 },
      { time: 4, value: 1, shape: "hold" },
    ]);
    const cut = windowPoints(points, 1, 6);
    expect(cut[0]).toEqual({ time: 0, value: curve.valueAt(1), shape: "linear" });
    expect(cut.at(-1)).toEqual({ time: 5, value: curve.valueAt(6), shape: "hold" });
    const line = polyline(cut.map((p) => ({ ...p, time: p.time + 1 })));
    for (let t = 1; t <= 6; t += 0.01) expect(Math.abs(line.valueAt(t) - curve.valueAt(t))).toBeLessThan(0.01);
    // A window that opens inside a bend and has no end runs on to the last point.
    const open = windowPoints(points, 6);
    expect(open[0].time).toBe(0);
    expect(open.at(-1)).toEqual({ time: 2, value: 0.2, shape: "hold" });
  });

  test("windowPoints of an unbent curve is what the binding always built", () => {
    const plain: AutomationPoint[] = [
      { time: 0, value: 0, shape: "linear" },
      { time: 1, value: 1, shape: "hold" },
      { time: 2, value: 0.5, shape: "linear" },
      { time: 3, value: 0, shape: "hold" },
    ];
    expect(windowPoints(plain, 0.5, 2.5)).toStrictEqual([
      { time: 0, value: 0.5, shape: "linear" },
      { time: 0.5, value: 1, shape: "hold" },
      { time: 1.5, value: 0.5, shape: "linear" },
      { time: 2, value: 0.25, shape: "hold" },
    ]);
  });

  test("leadPoints carries a cut bend on with the closest curve, or with sub-ramps, within 1% of the range", () => {
    for (const c of [0.3, 1, -0.5, -1]) {
      const original = new AutomationCurve([
        { time: 0, value: 0, shape: "linear", curve: c },
        { time: 10, value: 1, shape: "hold" },
      ]);
      for (const at of [1, 2.5, 5, 8]) {
        const lead = leadPoints(original.value, at);
        const rest = polyline([...lead, { time: 10, value: 1, shape: "hold" }]);
        for (let t = at; t <= 10; t += 0.02) expect(Math.abs(rest.valueAt(t) - original.valueAt(t)), `c ${c} at ${at} t ${t}`).toBeLessThan(0.01);
      }
      // A part that starts at the segment's start keeps the very same curve.
      expect(leadPoints(original.value, 0, 6)[0].curve).toBe(c);
    }
    expect(leadPoints(points, 20)).toEqual([{ time: 20, value: 0.2, shape: "hold" }]);
  });
});

const rate = 8000;
function dc(seconds: number) {
  const ctx = new OfflineAudioContext(1, Math.ceil(rate * seconds), rate);
  const source = new ConstantSourceNode(ctx, { offset: 1 });
  const gain = new GainNode(ctx, { gain: 0 });
  source.connect(gain).connect(ctx.destination);
  source.start();
  return { ctx, gain };
}
/** The largest gap between the rendered gain and `expected`, over `[from, to]` seconds, as a fraction of `range`. */
function worstRendered(buffer: AudioBuffer, expected: (time: number) => number, from: number, to: number, range: number): number {
  const data = buffer.getChannelData(0);
  let worst = 0;
  for (let i = Math.ceil(from * rate); i <= Math.min(data.length - 1, Math.floor(to * rate)); i++)
    worst = Math.max(worst, Math.abs(data[i] - expected(i / rate)) / range);
  return worst;
}

describe("curved segments: native scheduling", () => {
  test("a straight segment is still a single ramp; a bent one is a run of ramps", () => {
    const events: string[] = [];
    const param = {
      cancelAndHoldAtTime: () => events.push("hold"),
      setValueAtTime: () => events.push("set"),
      linearRampToValueAtTime: () => events.push("ramp"),
    } as unknown as AudioParam;
    const target = audioParamTarget(param);
    target.program(
      [
        { time: 0, value: 0, shape: "linear" },
        { time: 1, value: 1, shape: "hold" },
      ],
      0,
    );
    expect(events).toEqual(["hold", "set", "ramp"]);
    events.length = 0;
    target.program(
      [
        { time: 0, value: 0, shape: "linear", curve: 0.7 },
        { time: 1, value: 1, shape: "hold" },
      ],
      0,
    );
    const ramps = events.filter((e) => e === "ramp").length;
    expect(ramps).toBe(curveKnots(0.7).length - 1);
    expect(ramps).toBeGreaterThan(1);
    expect(ramps).toBeLessThanOrEqual(MAX_CURVE_STEPS);
  });

  test.each([1, 0.4, -0.4, -1])("an offline render of curve %d follows valueAt within 1% of the range", async (c) => {
    const { ctx, gain } = dc(1.2);
    const curve = new AutomationCurve([
      { time: 0, value: 0.2, shape: "linear", curve: c },
      { time: 1, value: 1.4, shape: "hold" },
    ]);
    const binding = new AutomationBinding(ctx, curve, audioParamTarget(gain.gain));
    binding.start({ when: 0 });
    const buffer = await ctx.startRendering();
    const gap = worstRendered(buffer, (t) => curve.valueAt(Math.min(t, 1)), 0, 1.2, 1.2);
    expect(gap).toBeLessThan(0.01);
    console.info(`curve ${c}: max gap ${(gap * 100).toFixed(3)}% of the range`);
    binding.dispose();
  });

  test("a start in the middle of a bend plays the rest of it", async () => {
    const { ctx, gain } = dc(0.6);
    const curve = bent(1, 0, 1, 1);
    const binding = new AutomationBinding(ctx, curve, audioParamTarget(gain.gain));
    binding.start({ when: 0, from: 0.3, to: 1 });
    const buffer = await ctx.startRendering();
    expect(worstRendered(buffer, (t) => curve.valueAt(0.3 + t), 0, 0.6, 1)).toBeLessThan(0.01);
    binding.dispose();
  });

  test("stopping in the middle of a bend holds the value it had reached", async () => {
    const { ctx, gain } = dc(1.5);
    const curve = bent(0.8, 0, 1, 1);
    const binding = new AutomationBinding(ctx, curve, audioParamTarget(gain.gain));
    binding.start({ when: 0 });
    const suspended = ctx.suspend(0.5);
    const rendered = ctx.startRendering();
    await suspended;
    const stopped = ctx.currentTime;
    binding.stop();
    await ctx.resume();
    const buffer = await rendered;
    const held = curve.valueAt(stopped);
    expect(worstRendered(buffer, () => held, stopped + 0.01, 1.4, 1)).toBeLessThan(0.01);
    expect(held).toBeGreaterThan(0.5);
    binding.dispose();
  });

  test("a live edit of the bend reprograms the rest of the run", async () => {
    const { ctx, gain } = dc(1);
    const curve = bent(0, 0, 1, 1);
    const binding = new AutomationBinding(ctx, curve, audioParamTarget(gain.gain));
    binding.start({ when: 0 });
    const suspended = ctx.suspend(0.3);
    const rendered = ctx.startRendering();
    await suspended;
    const edited = ctx.currentTime;
    curve.value = [
      { time: 0, value: 0, shape: "linear", curve: 1 },
      { time: 1, value: 1, shape: "hold" },
    ];
    await ctx.resume();
    const buffer = await rendered;
    const after = new AutomationCurve(curve.value);
    expect(worstRendered(buffer, (t) => after.valueAt(t), edited + 0.01, 1, 1)).toBeLessThan(0.01);
    binding.dispose();
  });

  test("points without a curve render exactly as before: a plain linear ramp", async () => {
    const { ctx, gain } = dc(1);
    const binding = new AutomationBinding(
      ctx,
      new AutomationCurve([
        { time: 0, value: 0, shape: "linear" },
        { time: 1, value: 1, shape: "hold" },
      ]),
      audioParamTarget(gain.gain),
    );
    binding.start({ when: 0 });
    const buffer = await ctx.startRendering();
    expect(worstRendered(buffer, (t) => t, 0, 1, 1)).toBeLessThan(1e-6);
    binding.dispose();
  });
});
