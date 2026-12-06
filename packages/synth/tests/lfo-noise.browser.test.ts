import { describe, expect, it } from "vitest";
import { Lfo, Noise } from "../src";
import { control, frequencyOf, RATE, render } from "./measure";

const maxOf = (x: Float32Array) => x.reduce((m, v) => Math.max(m, v), -Infinity);
const minOf = (x: Float32Array) => x.reduce((m, v) => Math.min(m, v), Infinity);

describe("Lfo", () => {
  it("runs at its rate within 1 % and between minus and plus level", async () => {
    const [sin, tri, saw, sqr] = await render(4, ["sin", "tri", "saw", "sqr"], async (ctx) => {
      await Lfo.load(ctx);
      return new Lfo(ctx, { params: { rate: 3, level: 0.6 } });
    });
    for (const w of [sin!, tri!, saw!]) expect(Math.abs(frequencyOf(w, RATE, 0, 0.2) / 3 - 1)).toBeLessThan(0.01);
    for (const w of [sin!, tri!, saw!, sqr!]) {
      expect(maxOf(w)).toBeCloseTo(0.6, 2);
      expect(minOf(w)).toBeCloseTo(-0.6, 2);
    }
  });

  it("doubles its rate for each octave on the rate input", async () => {
    const [sin] = await render(3, ["sin"], async (ctx) => {
      await Lfo.load(ctx);
      const l = new Lfo(ctx, { params: { rate: 2 } });
      control(ctx, [[0, 1]]).connect(l.jacks.rate.node);
      return l;
    });
    expect(Math.abs(frequencyOf(sin!, RATE, 0, 0.2) / 4 - 1)).toBeLessThan(0.01);
  });

  it("follows a clock: one cycle per clock pulse at the matching rate, and frees itself when the clock stops", async () => {
    // a 4 Hz clock (8 ms gates every 250 ms); the rate param asks for 4 Hz: one cycle per pulse
    const steps: Array<[number, number]> = [[0, 0]];
    for (let t = 0.1; t < 2; t += 0.25) steps.push([t, 1], [t + 0.008, 0]);
    const [sin] = await render(4, ["sin"], async (ctx) => {
      await Lfo.load(ctx);
      const l = new Lfo(ctx, { params: { rate: 4, sync: 1 } });
      control(ctx, steps).connect(l.jacks.clock.node);
      return l;
    });
    // locked: a rising zero crossing every 0.25 s between 0.6 and 1.8 s
    const up: number[] = [];
    for (let i = Math.round(0.6 * RATE); i < Math.round(1.8 * RATE); i++) if (sin![i - 1]! < 0 && sin![i]! >= 0) up.push(i / RATE);
    for (let k = 1; k < up.length; k++) expect(up[k]! - up[k - 1]!).toBeCloseTo(0.25, 2);
    expect(up.length).toBeGreaterThanOrEqual(4);
    // the clock stops after 1.85 s; after four of its periods the oscillator runs on its own at the rate param
    const free = frequencyOf(sin!.slice(Math.round(3 * RATE)), RATE, 0, 0);
    expect(Math.abs(free / 4 - 1)).toBeLessThan(0.05);
  });
});

describe("Noise", () => {
  it("makes white noise of level RMS, and the same noise for the same id", async () => {
    const make = (id: string) =>
      render(1, ["white", "pink"], async (ctx) => {
        await Noise.load(ctx);
        return new Noise(ctx, { id, params: { level: 1, colour: 0 } });
      });
    const [white, pink] = await make("n1");
    const [again] = await make("n1");
    const [other] = await make("n2");
    const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
    expect(rms(white!)).toBeGreaterThan(0.5);
    expect(rms(white!)).toBeLessThan(0.65);
    expect(Array.from(again!.slice(1000, 1100))).toEqual(Array.from(white!.slice(1000, 1100)));
    expect(Array.from(other!.slice(1000, 1100))).not.toEqual(Array.from(white!.slice(1000, 1100)));
    // pink has the white noise's RMS (calibrated) and less energy at the top of the spectrum: its first difference is smaller
    expect(Math.abs(rms(pink!) / rms(white!) - 1)).toBeLessThan(0.35);
    const rough = (x: Float32Array) => rms(x.slice(1).map((v, i) => v - x[i]!)) / rms(x);
    expect(rough(pink!)).toBeLessThan(rough(white!) * 0.8);
  });
});
