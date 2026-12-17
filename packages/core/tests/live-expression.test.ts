import { expect, test } from "vitest";
import { Sampler, playSound } from "../src";

for (const rate of [44100, 48000]) {
  function setup(seconds = 1) {
    const ctx = new OfflineAudioContext(1, Math.ceil(rate * seconds), rate);
    const sound = ctx.createBuffer(1, rate, rate);
    sound.getChannelData(0).fill(0.5);
    const sampler = new Sampler(ctx, { sound, release: 0.02 });
    sampler.connect(ctx.destination);
    const render = async () => {
      const data = (await ctx.startRendering()).getChannelData(0);
      return (t: number) => data[Math.round(rate * t)]!;
    };
    return { ctx, sound, sampler, render };
  }
  test(`express changes one unison voice and keeps the score at ${rate}`, async () => {
    const { sampler, render } = setup();
    sampler.noteOn(60, { loop: true });
    const b = sampler.noteOn(60, { loop: true, expression: { gain: [{ time: 0, value: 0.8 }] } })!;
    expect(b.express!({ gain: 0.5, when: 0.1, ramp: 0.2 })).toBe(true);
    b.express!({ gainFactor: 0.25, when: 0.2, ramp: 0.1 });
    b.express!({ pitchCents: 50, when: 0.22 });
    b.express!({ gain: 1, when: 0.4 });
    b.stop(0.5);
    expect(b.express!({ gain: 2, when: 0.51 })).toBe(false);
    const at = await render();
    expect(at(0.15)).toBeCloseTo(0.85, 3);
    expect(at(0.2)).toBeCloseTo(0.8, 3);
    expect(at(0.32)).toBeCloseTo(0.575, 3);
    expect(at(0.41)).toBeCloseTo(0.9, 3);
    expect(at(0.55)).toBeCloseTo(0.5, 3);
  });
  test(`change a sounding voice after the render clock has advanced at ${rate}`, async () => {
    const { ctx, sampler, render } = setup();
    sampler.noteOn(60, { loop: true });
    const v = sampler.noteOn(60, { loop: true })!;
    const pause = ctx.suspend(0.3);
    const audio = render();
    await pause;
    expect(v.express!({ gain: 0.2, pitchCents: 100, ramp: 0.1 })).toBe(true);
    v.stop(0.6);
    await ctx.resume();
    const at = await audio;
    expect(at(0.29)).toBeCloseTo(1);
    expect(at(0.45)).toBeCloseTo(0.6);
    expect(at(0.65)).toBeCloseTo(0.5);
    expect(v.express!({ gain: 1 })).toBe(false);
  });
  test(`live pitch adds to score and preserves loop phase at ${rate}`, async () => {
    const { sound, sampler, render } = setup();
    const samples = sound.getChannelData(0);
    for (let i = 0; i < rate; i++) samples[i] = Math.sin((2 * Math.PI * 220 * i) / rate) * 0.2;
    const b = sampler.noteOn(60, { loop: true, detune: 25, expression: { pitch: [{ time: 0, value: 100 }] } })!;
    b.express!({ pitchCents: 200, when: 0.15, ramp: 0.05 });
    b.express!({ pitchCents: 0, when: 0.55, ramp: 0.05 });
    const at = await render();
    function frequency(t: number) {
      const crossings = [];
      for (let i = Math.round(t * rate); i < (t + 0.25) * rate; i++) if (at(i / rate) < 0 && at((i + 1) / rate) >= 0) crossings.push(i);
      return (rate * (crossings.length - 1)) / (crossings.at(-1)! - crossings[0]!);
    }
    expect(Math.abs(frequency(0.24) - 265.43)).toBeLessThan(0.1);
    expect(Math.abs(frequency(0.7) - 236.47)).toBeLessThan(0.1);
  });
  test(`one-shot playback follows actual speed at ${rate}`, async () => {
    for (const cents of [-1200, 1200]) {
      const { sampler, render } = setup(1.6);
      const v = sampler.trigger()!;
      v.express!({ pitchCents: cents, when: 0.5 });
      const at = await render();
      const end = cents > 0 ? 0.75 : 1.5;
      expect(at(end - 0.02)).toBeCloseTo(0.5);
      expect(at(end + 0.02)).toBe(0);
    }
  });
  test(`sample offsets and spans follow the changing playback speed at ${rate}`, async () => {
    const { sampler, sound, render } = setup();
    sound.getChannelData(0).fill(0, 0, Math.round(rate * 0.2));
    const v = sampler.trigger({ offset: 0.25, duration: 0.4 })!;
    v.express!({ pitchCents: -1200, when: 0.2 });
    const at = await render();
    expect(at(0.03)).toBeCloseTo(0.5);
    expect(at(0.57)).toBeCloseTo(0.5);
    expect(at(0.63)).toBe(0);
  });
  test(`freeze gesture levels at release at ${rate}`, async () => {
    const { sampler, render } = setup();
    const v = sampler.noteOn(60, { loop: true })!;
    v.express!({ gain: 0.2, when: 0.2 });
    v.express!({ gain: 0.4, when: 0.2 });
    v.express!({ gain: 10, when: 0.505 });
    v.stop(0.5);
    const at = await render();
    expect(at(0.3)).toBeCloseTo(0.2);
    expect(at(0.51)).toBeCloseTo(0.1);
    expect(at(0.53)).toBe(0);
  });
  test(`live writes reject invalid or expired targets at ${rate}`, async () => {
    const { ctx, sound, sampler, render } = setup();
    const v = sampler.trigger({ when: 0.2, loop: true })!;
    expect(() => v.express!({ pitchCents: 200, gain: -1 })).toThrow();
    expect(() => v.express!({ gain: 0.8, gainFactor: 0.2 })).toThrow();
    expect(() => v.express!({})).toThrow();
    expect(() => v.express!({ gain: 1, when: Infinity })).toThrow();
    expect(() => v.express!({ gain: 1, ramp: -0.1 })).toThrow();
    v.stop();
    expect(v.express!({ gain: 1 })).toBe(false);
    const single = new Sampler(ctx, { sound, polyphony: 1 });
    const old = single.noteOn(60)!;
    single.noteOn(60);
    expect(old.express!({ gain: 0 })).toBe(false);
    single.dispose();
    const tone = playSound(ctx, "C4", ctx.createGain(), { when: 0, velocity: 1, pitch: 0, duration: 0.1 });
    expect(tone.express).toBeUndefined();
    const at = await render();
    expect(at(0.3)).toBe(0);
  });
}
