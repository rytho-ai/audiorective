import { Effect, type EffectOptions } from "@audiorective/effects";
import { afterEach, describe, expect, test } from "vitest";
import { defineEffect } from "../src/effect-preset";
import { effect } from "@audiorective/core";
import { TrackEffects, type EffectSlot } from "../src/track-effects";

const disposers: Array<() => void | Promise<unknown>> = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose();
});

/**
 * Reads the value inside an effect, changes it through the owner's public method, and checks that the effect
 * re-ran and saw a new value. Public readers must never be plain fields.
 */
async function expectTracked(read: () => unknown, mutate: () => void | Promise<unknown>) {
  const seen: unknown[] = [];
  const stop = effect(() => void seen.push(read()));
  const first = seen[0];
  try {
    await mutate();
  } finally {
    stop();
  }
  expect(seen.length).toBeGreaterThan(1);
  expect(Object.is(seen[seen.length - 1], first)).toBe(false);
}

const filter = (wet: number): EffectSlot => ({ id: "f", type: "filter", enabled: true, wet, mode: "lowpass", frequency: 800, q: 1 });

describe("TrackEffects readers are tracked", () => {
  const chain = () => {
    const context = new AudioContext();
    const chain = new TrackEffects(context, [filter(1)]);
    disposers.push(
      () => context.close(),
      () => chain.dispose(),
    );
    return chain;
  };
  test.each([
    ["effects getter", (r: TrackEffects) => r.effects],
    ["cells.effects", (r: TrackEffects) => r.cells.effects.value],
  ] as const)("%s follows setEffects", async (_name, read) => {
    const r = chain();
    await expectTracked(
      () => read(r),
      () => r.setEffects([filter(0.5)]),
    );
  });
  test("latency follows a latent slot", async () => {
    class Late extends Effect {
      constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
        const delay = new DelayNode(ctx, { delayTime: 100 / ctx.sampleRate, maxDelayTime: 1 });
        super(ctx, { input: delay, output: delay }, () => ({ params: {}, cells: {}, latency: 100 }), opts);
      }
    }
    const late = defineEffect({ id: "test.late", name: "Late", parameters: [], create: (context) => new Late(context) });
    const context = new AudioContext();
    const r = new TrackEffects(context, [], [], { definition: () => late, warn: () => undefined });
    disposers.push(
      () => context.close(),
      () => r.dispose(),
    );
    const slot = late.slot({ id: "l" });
    await r.prepare([slot]);
    await expectTracked(
      () => r.latency,
      () => r.setEffects([slot]),
    );
    expect(r.latency).toBe(100);
  });
  test("setEffects inside an effect does not subscribe it", () => {
    const r = chain();
    let runs = 0;
    const stop = effect(() => {
      runs++;
      r.setEffects([filter(0.25)]);
    });
    r.setEffects([filter(0.75)]);
    stop();
    expect(runs).toBe(1);
  });
  test("a response reader follows slot replacement", () => {
    const r = chain();
    const frequencies = new Float32Array([800]);
    const magnitude = new Float32Array(1);
    const phase = new Float32Array(1);
    const seen: boolean[] = [];
    const stop = effect(() => void seen.push(r.readFilterResponse("f", frequencies, magnitude, phase)));
    try {
      r.setEffects([]);
      r.setEffects([filter(0.5)]);
      expect(seen).toEqual([true, false, true]);
    } finally {
      stop();
    }
  });
});
