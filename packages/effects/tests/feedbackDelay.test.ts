import { describe, expect, it } from "vitest";
import { assertLatency } from "@audiorective/devtools";
import { FeedbackDelay } from "../src";
import { burst, clickScore, impulse, lagBetween, maxAbs, peaks, renderEffect, sine } from "./helpers/render";

const RATES = [44100, 48000];
const echo = (ctx: BaseAudioContext, o: ConstructorParameters<typeof FeedbackDelay>[1] = {}) => new FeedbackDelay(ctx, { wet: 1, ...o });

describe("FeedbackDelay", () => {
  it.each(RATES)("repeats are exactly delayTime apart on every pass at %i Hz (a native feedback loop drifts by 128 samples)", async (sr) => {
    const time = 0.38;
    const d = Math.round(time * sr);
    const { L, R } = await renderEffect((ctx) => echo(ctx, { delayTime: time, feedback: 0.5, maxDelay: 1 }), {
      sampleRate: sr,
      seconds: 3.4,
      input: impulse(sr, 3.4),
    });
    const found = peaks(L, 1e-3, 64);
    // 0.5^k falls below 1e-3 after 10 repeats
    expect(found.length).toBeGreaterThanOrEqual(8);
    found.forEach((at, k) => expect(at).toBe((k + 1) * d));
    // level: 1, 0.5, 0.25, ... through the loop's DC blocker (a few 1e-4 off)
    found.slice(0, 8).forEach((at, k) => expect(Math.abs(L[at]!)).toBeCloseTo(0.5 ** k, 2));
    expect(maxAbs(R, 0, R.length)).toBeCloseTo(maxAbs(L, 0, L.length), 5); // a mono impulse is upmixed to both channels
  });

  it.each(RATES)("a time that falls between samples keeps the spacing to a few hundredths of a sample at %i Hz", async (sr) => {
    const time = 0.3931;
    const exact = time * sr;
    const { L } = await renderEffect((ctx) => echo(ctx, { delayTime: time, feedback: 0.7 }), {
      sampleRate: sr,
      seconds: 3,
      input: [burst(1000, 0.01, sr, 3)],
    });
    // the burst occupies samples 0..480; repeat k sits at k * exact + 240 (its middle). The estimator has a small bias of its own (a parabola through
    // the correlation peak), so the measured spacing is held against the same estimate on two synthetic bursts exactly `exact` samples apart.
    const mid = (k: number) => Math.round(k * exact + 0.005 * sr);
    const second = burst(1000, 0.01, sr, 3, 0.5, exact);
    const ref = burst(1000, 0.01, sr, 3).map((v, i) => v + second[i]!);
    const expected = lagBetween(ref, mid(0), mid(1), 400);
    for (let k = 2; k <= 6; k++) expect(Math.abs(lagBetween(L, mid(k - 1), mid(k), 400) - expected)).toBeLessThan(0.06); // what is left is the 5 Hz DC blocker's phase lead at 1 kHz (0.04 sample)
  });

  it("declares latency 0 and the first sound of a zero delay arrives with no lag", async () => {
    await assertLatency((ctx) => new FeedbackDelay(ctx, { delayTime: 0, feedback: 0 }), {
      sampleRates: RATES,
      ready: (p) => (p as FeedbackDelay).ready,
    });
  });

  it("tone darkens each pass and the spacing stays exact: the first repeat is bright, later ones are low-passed", async () => {
    const sr = 48000;
    const d = 0.1 * sr;
    const { L } = await renderEffect((ctx) => echo(ctx, { delayTime: 0.1, feedback: 0.8, tone: 2000 }), {
      sampleRate: sr,
      seconds: 1,
      input: impulse(sr, 1),
    });
    expect(L[d]).toBeCloseTo(1, 3); // the first repeat never passed the loop filter
    expect(maxAbs(L, 2 * d - 20, 2 * d + 40)).toBeLessThan(0.55); // one pass through a 2 kHz one-pole spreads the impulse (0.8 x 0.23 at its peak)
    // a 300 Hz burst keeps its shape through the filter (which delays it by 3.3 samples at low frequencies, and the loop reads that much earlier)
    const b = await renderEffect((ctx) => echo(ctx, { delayTime: 0.1, feedback: 0.8, tone: 2000 }), {
      sampleRate: sr,
      seconds: 1,
      input: [burst(300, 0.04, sr, 1)],
    });
    const mid = (k: number) => k * d + 0.02 * sr;
    for (let k = 2; k <= 6; k++) expect(Math.abs(lagBetween(b.L, mid(k - 1), mid(k), 1200) - d)).toBeLessThan(0.6); // the DC blocker's phase lead at 300 Hz is the rest (0.5 sample)
  });

  it("is stable near and beyond feedback 1: the tail never grows", async () => {
    const sr = 44100;
    for (const feedback of [0.99, 1, 1.5]) {
      const { L } = await renderEffect((ctx) => echo(ctx, { delayTime: 0.05, feedback: 0.5 }), {
        sampleRate: sr,
        seconds: 6,
        input: impulse(sr, 6),
        configure: (e) => (e.params.feedback.value = feedback),
      });
      const first = maxAbs(L, 0, Math.round(0.06 * sr));
      expect(maxAbs(L, Math.round(5 * sr), L.length)).toBeLessThanOrEqual(first * 1.12); // at most +1 dB of the first repeat
    }
  });

  it("a steady DC input does not pile up in the loop", async () => {
    const sr = 44100;
    const dc = new Float32Array(sr * 3).fill(0.25);
    const { L } = await renderEffect((ctx) => echo(ctx, { delayTime: 0.05, feedback: 0.99 }), { sampleRate: sr, seconds: 3, input: [dc] });
    expect(maxAbs(L)).toBeLessThan(0.6); // without a DC blocker this climbs to 0.25 / (1 - 0.99) = 25
  });

  it("changing feedback, tone and delayTime while a sine plays does not click", async () => {
    const sr = 48000;
    const times = [0.8, 1.1, 1.4, 1.7, 2.0, 2.3];
    const run = (name: "feedback" | "tone" | "delayTime", a: number, b: number) =>
      renderEffect((ctx) => echo(ctx, { delayTime: 0.3, feedback: 0.6, tone: 20000 }), {
        sampleRate: sr,
        seconds: 3,
        input: [sine(220, 3, sr, 0.5)],
        configure: (e) => (e.params[name].value = a),
        steps: times.map((at, i) => ({ at, run: (e: FeedbackDelay) => (e.params[name].value = i % 2 === 0 ? b : a) })),
      });
    for (const [name, a, b] of [
      ["feedback", 0.2, 0.9],
      ["tone", 20000, 500],
      ["delayTime", 0.3, 0.25],
    ] as const) {
      const { L } = await run(name, a, b);
      const { ratio, step } = clickScore(L, times, sr);
      // a delay-time glide bends the pitch, so it is allowed the same steps as a 1 kHz tone (0.13), never a jump
      expect(ratio, `${name}: step ${step}`).toBeLessThan(0.6); // the DC blocker's phase lead at 300 Hz is the rest (0.5 sample)
    }
  });

  it("a second dispose() is safe", async () => {
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const fx = echo(ctx, { delayTime: 0.1, feedback: 0.5 });
    await fx.ready;
    fx.dispose();
    fx.dispose();
    expect(fx.cells.status.value).toBe("ready");
  });
});
