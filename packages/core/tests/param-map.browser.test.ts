import { describe, expect, test } from "vitest";
import { AudioProcessor, type SchedulableParam } from "../src";

const toGain = (dB: number) => 10 ** (dB / 20);
const toDb = (gain: number) => 20 * Math.log10(gain);

class Trim extends AudioProcessor<{ level: SchedulableParam; plain: SchedulableParam }> {
  readonly gain: GainNode;
  constructor(ctx: BaseAudioContext, smoothing = 0.05) {
    const gain = new GainNode(ctx, { gain: 0 });
    const other = new GainNode(ctx, { gain: 0 });
    super(ctx, ({ param }) => ({
      params: {
        level: param({ default: -6, min: -60, max: 12, unit: "dB", bind: { param: gain.gain, map: toGain, unmap: toDb }, smoothing }),
        plain: param({ default: 0.5, bind: other.gain }),
      },
    }));
    this.gain = gain;
  }
}

/** Renders a constant 1 through the trim's gain, running `act` at `at` seconds. */
async function render(act: (trim: Trim, ctx: OfflineAudioContext) => void, at = 0.1, seconds = 0.4, smoothing?: number) {
  const ctx = new OfflineAudioContext(1, Math.round(seconds * 44100), 44100);
  const trim = new Trim(ctx, smoothing);
  const source = new ConstantSourceNode(ctx, { offset: 1 });
  source.connect(trim.gain).connect(ctx.destination);
  source.start();
  void ctx.suspend(Math.round((at * 44100) / 128) * (128 / 44100)).then(() => {
    act(trim, ctx);
    return ctx.resume();
  });
  const out = (await ctx.startRendering()).getChannelData(0);
  return { out, trim };
}

const maxStep = (data: Float32Array, from = 1) => data.slice(from).reduce((max, v, i) => Math.max(max, Math.abs(v - data[from + i - 1]!)), 0);

describe("param bound with a unit map", () => {
  test("starts at the mapped default and reads in the param's unit", async () => {
    const { out, trim } = await render(() => {}, 0.1, 0.2);
    expect(out[100]).toBeCloseTo(toGain(-6), 5);
    expect(trim.params.level.value).toBe(-6);
    expect(trim.params.level.read()).toBeCloseTo(-6, 4);
    trim.dispose();
  });

  test("a dB write glides in gain without a step", async () => {
    const { out, trim } = await render((t) => {
      t.params.level.value = 6;
    });
    const end = toGain(6);
    expect(trim.params.level.value).toBe(6);
    expect(out[out.length - 1]).toBeCloseTo(end, 3);
    // the whole move is 0.5 -> 2.0; a jump would be one step of 1.5
    const step = maxStep(out);
    expect(step).toBeLessThan(0.01);
    const jump = maxStep((await render((t) => (t.params.level.value = 6), 0.1, 0.4, 0)).out);
    expect(jump).toBeGreaterThan(1);
    trim.dispose();
  });

  test("scheduled values are given in the param's unit and mapped at the endpoints", async () => {
    const { out, trim } = await render((t, ctx) => {
      const now = ctx.currentTime;
      t.params.level.setValueAtTime(-6, now).exponentialRampToValueAtTime(6, now + 0.2);
    });
    // an exponential ramp between two gains is a straight line in dB: the middle is 0 dB
    const mid = out[Math.round(0.2 * 44100)]!;
    expect(mid).toBeCloseTo(1, 1);
    expect(out[out.length - 1]).toBeCloseTo(toGain(6), 2);
    trim.dispose();
  });

  test("the read-back during a ramp reports the param's unit", async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const trim = new Trim(ctx);
    trim.gain.connect(ctx.destination);
    const level = trim.params.level;
    level.setValueAtTime(-6, ctx.currentTime).linearRampToValueAtTime(-6 + 0.0001, ctx.currentTime + 0.05);
    level.syncFromAudio();
    expect(level.value).toBeCloseTo(-6, 2); // not 0.5
    trim.gain.gain.cancelScheduledValues(0);
    trim.gain.gain.value = toGain(-20);
    level.syncFromAudio();
    expect(level.value).toBeCloseTo(-20, 3);
    trim.dispose();
    await ctx.close();
  });

  test("a bind without a map is unchanged", async () => {
    const { trim } = await render((t) => {
      t.params.plain.value = 0.25;
    });
    expect(trim.params.plain.value).toBe(0.25);
    expect(trim.params.plain.read()).toBeCloseTo(0.25);
    trim.dispose();
  });
});
