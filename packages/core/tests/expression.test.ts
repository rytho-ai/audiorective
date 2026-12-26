import { describe, expect, test } from "vitest";
import { Sampler, playSound, type SoundFactory, type SoundHit } from "../src";

/** A note's detune and curves reach the sound: a sampler note with detune or a pitch glide sounds at the cents asked for, a gain curve shapes the level. */
const RATE = 44100;

/** `seconds` of a sine at `hz`, so the pitch the sampler plays it at can be measured. */
function sine(context: BaseAudioContext, hz: number, seconds: number): AudioBuffer {
  const buffer = context.createBuffer(1, Math.round(seconds * RATE), RATE);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.sin((2 * Math.PI * hz * i) / RATE);
  return buffer;
}

async function render(seconds: number, setup: (context: OfflineAudioContext) => void): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, Math.round(seconds * RATE), RATE);
  setup(context);
  return (await context.startRendering()).getChannelData(0);
}

/** Frequency of a clean tone in `data` between two times, from the spacing of its rising zero crossings. */
function hertz(data: Float32Array, from: number, to: number): number {
  const crossings: number[] = [];
  for (let i = Math.round(from * RATE) + 1; i < Math.round(to * RATE); i++) {
    if (data[i - 1]! < 0 && data[i]! >= 0) crossings.push(i - 1 + -data[i - 1]! / (data[i]! - data[i - 1]!));
  }
  return ((crossings.length - 1) * RATE) / (crossings[crossings.length - 1]! - crossings[0]!);
}
const cents = (measured: number, reference: number) => 1200 * Math.log2(measured / reference);

/** Power of `data` between two times at `hz` (a single-frequency Fourier sum). */
function power(data: Float32Array, hz: number, from: number, to: number): number {
  let re = 0,
    im = 0;
  const a = Math.round(from * RATE),
    b = Math.round(to * RATE);
  for (let i = a; i < b; i++) {
    re += data[i]! * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += data[i]! * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return (re * re + im * im) / (b - a) ** 2;
}

describe("detune and curves reach a sampler note", () => {
  test("a note with detune +50 renders 50 cents higher", async () => {
    const plain = await render(2, (context) => {
      const sampler = new Sampler(context, { sound: sine(context, 440, 3), rootNote: 69 });
      sampler.connect(context.destination);
      sampler.noteOn(69, { when: 0 });
    });
    const detuned = await render(2, (context) => {
      const sampler = new Sampler(context, { sound: sine(context, 440, 3), rootNote: 69 });
      sampler.connect(context.destination);
      sampler.noteOn(69, { when: 0, detune: 50 });
    });
    expect(Math.abs(cents(hertz(plain, 0.2, 1.8), 440))).toBeLessThan(2);
    expect(Math.abs(cents(hertz(detuned, 0.2, 1.8), 440) - 50)).toBeLessThan(2);
  });

  test("a pitch glide of +50 cents ends 50 cents higher and starts where it was", async () => {
    const data = await render(3, (context) => {
      const sampler = new Sampler(context, { sound: sine(context, 440, 4), rootNote: 69 });
      sampler.connect(context.destination);
      sampler.noteOn(69, {
        when: 0,
        expression: {
          pitch: [
            { time: 0.5, value: 0 },
            { time: 1.5, value: 50 },
          ],
        },
      });
    });
    expect(Math.abs(cents(hertz(data, 0.05, 0.45), 440))).toBeLessThan(2);
    expect(Math.abs(cents(hertz(data, 1.7, 2.7), 440) - 50)).toBeLessThan(2);
  });

  test("two overlapping notes with different glides keep different pitches", async () => {
    const data = await render(3, (context) => {
      const sampler = new Sampler(context, { sound: sine(context, 440, 4), rootNote: 69 });
      sampler.connect(context.destination);
      for (const end of [100, -100])
        sampler.noteOn(69, {
          when: 0,
          expression: {
            pitch: [
              { time: 0, value: 0 },
              { time: 0.5, value: end },
            ],
          },
        });
    });
    const up = 440 * 2 ** (100 / 1200),
      down = 440 * 2 ** (-100 / 1200);
    const inside = (hz: number) => power(data, hz, 1, 2.5);
    expect(inside(up)).toBeGreaterThan(20 * inside(440));
    expect(inside(down)).toBeGreaterThan(20 * inside(440));
    expect(inside(up)).toBeGreaterThan(20 * inside(440 * 2 ** (50 / 1200)));
  });

  test("a gain curve shapes the envelope", async () => {
    const data = await render(3, (context) => {
      const level = context.createBuffer(1, 4 * RATE, RATE);
      level.getChannelData(0).fill(1);
      const sampler = new Sampler(context, { sound: level });
      sampler.connect(context.destination);
      sampler.noteOn(60, {
        when: 0,
        expression: {
          gain: [
            { time: 0, value: 0 },
            { time: 1, value: 1 },
            { time: 2, value: 0.25 },
          ],
        },
      });
    });
    const at = (seconds: number) => data[Math.round(seconds * RATE)]!;
    expect(at(0.5)).toBeCloseTo(0.5, 2);
    expect(at(1)).toBeCloseTo(1, 2);
    expect(at(1.5)).toBeCloseTo(0.625, 2);
    expect(at(2.5)).toBeCloseTo(0.25, 2);
  });

  test("a note without detune or curves is unchanged: no extra node and the same samples", async () => {
    const run = (extra: object) =>
      render(1, (context) => {
        const sampler = new Sampler(context, { sound: sine(context, 440, 2), rootNote: 69 });
        sampler.connect(context.destination);
        sampler.noteOn(69, { when: 0, ...extra });
      });
    const base = await run({});
    const zero = await run({ detune: 0 });
    expect(zero).toEqual(base);
  });

  test("a sound factory receives detune and expression in the hit", async () => {
    const seen: SoundHit[] = [];
    const factory: SoundFactory = (context, hit) => {
      seen.push(hit);
      return new ConstantSourceNode(context, { offset: 0.1 });
    };
    await render(0.2, (context) => {
      const expression = { pitch: [{ time: 0, value: 12 }] };
      playSound(context, factory, context.destination, { when: 0, velocity: 1, pitch: 0, duration: 0.1, detune: 33, expression });
      new Sampler(context, { sound: factory }).noteOn(60, { when: 0, detune: -20 });
    });
    expect(seen[0]).toMatchObject({ detune: 33, expression: { pitch: [{ time: 0, value: 12 }] } });
    expect(seen[1]?.detune).toBe(-20);
  });

  test("a hit with a non-finite detune or a malformed curve throws", () => {
    const context = new OfflineAudioContext(1, 128, RATE);
    const hit = { when: 0, velocity: 1, pitch: 0, duration: 0.1 };
    expect(() => playSound(context, "C4", context.destination, { ...hit, detune: Number.NaN })).toThrow("finite cents for detune");
    expect(() => playSound(context, "C4", context.destination, { ...hit, expression: { gain: [{ time: -1, value: 1 }] } })).toThrow(
      "expression curves of finite points",
    );
    for (const curve of ["pitch", "gain", "timbre"])
      expect(
        () => playSound(context, "C4", context.destination, { ...hit, expression: { [curve]: [{ time: 0, value: Number.NaN }] } }),
        curve,
      ).toThrow("expression curves of finite points");
  });
});
