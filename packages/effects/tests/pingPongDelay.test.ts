import { describe, expect, it } from "vitest";
import { assertLatency } from "@audiorective/devtools";
import { PingPongDelay } from "../src";
import { clickScore, impulse, maxAbs, peaks, renderEffect, sine } from "./helpers/render";

const RATES = [44100, 48000];
const make = (ctx: BaseAudioContext, o: ConstructorParameters<typeof PingPongDelay>[1] = {}) => new PingPongDelay(ctx, { wet: 1, ...o });

describe("PingPongDelay", () => {
  it("an impulse echoes alternately L/R at delayTime with feedback decay", async () => {
    const sr = 44100;
    const { L, R } = await renderEffect((ctx) => make(ctx, { delayTime: 0.1, feedback: 0.5 }), {
      sampleRate: sr,
      seconds: 1,
      input: impulse(sr, 1, 2),
    });
    const at = (d: Float32Array, t: number) => maxAbs(d, Math.round(t * sr) - 4, Math.round(t * sr) + 4);
    expect(at(L, 0.1)).toBeGreaterThan(0.4);
    expect(at(R, 0.1)).toBeLessThan(0.05);
    expect(at(R, 0.2)).toBeGreaterThan(0.2);
    expect(at(L, 0.2)).toBeLessThan(0.05);
    expect(at(L, 0.3)).toBeGreaterThan(0.1);
    expect(at(L, 0.3)).toBeLessThan(at(L, 0.1));
  });

  it.each(RATES)("every echo is exactly delayTime after the one before at %i Hz, not 128 samples late from the second on", async (sr) => {
    const time = 0.38;
    const d = Math.round(time * sr);
    const { L, R } = await renderEffect((ctx) => make(ctx, { delayTime: time, feedback: 0.7 }), {
      sampleRate: sr,
      seconds: 3.4,
      input: impulse(sr, 3.4, 2),
    });
    // left carries the odd echoes (1, 3, 5, ...), right the even ones; together they are one train a delayTime apart
    const left = peaks(L, 1e-3, 64);
    const right = peaks(R, 1e-3, 64);
    expect(left.length).toBeGreaterThanOrEqual(3);
    left.forEach((at, i) => expect(at).toBe((2 * i + 1) * d));
    right.forEach((at, i) => expect(at).toBe((2 * i + 2) * d));
    // levels: the first echo is half the impulse (input summed to mono), each pass multiplies by the feedback
    expect(L[d]).toBeCloseTo(0.5, 3);
    expect(R[2 * d]).toBeCloseTo(0.5 * 0.7, 3);
    expect(L[3 * d]).toBeCloseTo(0.5 * 0.49, 3);
  });

  it("a right-only input is summed to mono, so the first L echo is at half amplitude", async () => {
    const sr = 44100;
    const right = [new Float32Array(sr), new Float32Array(sr)];
    right[1]![0] = 1;
    const { L } = await renderEffect((ctx) => make(ctx, { delayTime: 0.1, feedback: 0.5 }), { sampleRate: sr, seconds: 1, input: right });
    expect(L[Math.round(0.1 * sr)]).toBeCloseTo(0.5, 3);
  });

  it("declares latency 0 and a zero delay is a plain wire", async () => {
    await assertLatency((ctx) => new PingPongDelay(ctx, { delayTime: 0, feedback: 0 }), {
      sampleRates: RATES,
      ready: (p) => (p as PingPongDelay).ready,
    });
  });

  it("changing delayTime and feedback while a sine plays does not click", async () => {
    const sr = 48000;
    const times = [0.8, 1.1, 1.4, 1.7, 2.0, 2.3];
    for (const [name, a, b] of [
      ["feedback", 0.2, 0.9],
      ["delayTime", 0.3, 0.25],
    ] as const) {
      const { L } = await renderEffect((ctx) => make(ctx, { delayTime: 0.3, feedback: 0.5 }), {
        sampleRate: sr,
        seconds: 3,
        input: [sine(220, 3, sr, 0.5)],
        configure: (e) => (e.params[name].value = a),
        steps: times.map((at, i) => ({ at, run: (e: PingPongDelay) => (e.params[name].value = i % 2 === 0 ? b : a) })),
      });
      const { ratio, step } = clickScore(L, times, sr);
      expect(ratio, `${name}: step ${step}`).toBeLessThan(0.3);
    }
  });

  it("maxDelay above the limit is refused", () => {
    const ctx = new OfflineAudioContext(2, 128, 44100);
    expect(() => new PingPongDelay(ctx, { maxDelay: 61 })).toThrow(/PingPongDelay: maxDelay must be above 0 and at most 60/);
  });
});
