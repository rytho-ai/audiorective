import { describe, expect, test } from "vitest";
import { Sampler, playSound } from "../src";

const RATE = 44100;

/** A buffer of `seconds` whose first half is `first` and second half is `second`. */
function halves(context: BaseAudioContext, seconds: number, first: number, second: number): AudioBuffer {
  const buffer = context.createBuffer(1, Math.round(seconds * context.sampleRate), context.sampleRate);
  const data = buffer.getChannelData(0);
  data.fill(first);
  data.fill(second, data.length >> 1);
  return buffer;
}

async function render(seconds: number, setup: (context: OfflineAudioContext) => void): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, Math.round(seconds * RATE), RATE);
  setup(context);
  return (await context.startRendering()).getChannelData(0);
}
const at = (data: Float32Array, seconds: number) => data[Math.round(seconds * RATE)]!;
const hit = (when = 0, extra: object = {}) => ({ when, velocity: 1, pitch: 0, duration: Infinity, ...extra });

describe("a buffer voice with loop", () => {
  test("without loop a short buffer ends; with loop it plays until stopped", async () => {
    const data = await render(1, (context) => {
      const buffer = halves(context, 0.1, 0.5, 0.5);
      playSound(context, buffer, context.destination, hit(0));
      playSound(context, buffer, context.destination, hit(0.5, {}), { loop: true });
    });
    expect(at(data, 0.05)).toBeCloseTo(0.5, 5);
    expect(at(data, 0.3)).toBe(0); // the one-shot is over
    expect(at(data, 0.7)).toBeCloseTo(0.5, 5); // the looping one is still going
    expect(at(data, 0.99)).toBeCloseTo(0.5, 5);
  });

  test("loopStart and loopEnd bound the repeated region, in seconds of the buffer", async () => {
    const data = await render(1, (context) => {
      // 0.2 s: 0.2 for the first 0.1 s, 0.6 for the next; loop only the second half
      playSound(context, halves(context, 0.2, 0.2, 0.6), context.destination, hit(0), { loop: true, loopStart: 0.1, loopEnd: 0.2 });
    });
    expect(at(data, 0.05)).toBeCloseTo(0.2, 5); // the intro plays once
    expect(at(data, 0.15)).toBeCloseTo(0.6, 5);
    expect(at(data, 0.5)).toBeCloseTo(0.6, 5); // and never comes back
    expect(at(data, 0.95)).toBeCloseTo(0.6, 5);
  });

  test("loopEnd before the buffer end cuts the loop short", async () => {
    const data = await render(1, (context) => {
      // loop the first half only: the second half (0.9) is never heard
      playSound(context, halves(context, 0.2, 0.3, 0.9), context.destination, hit(0), { loop: true, loopStart: 0, loopEnd: 0.1 });
    });
    for (const t of [0.05, 0.25, 0.6, 0.95]) expect(at(data, t)).toBeCloseTo(0.3, 5);
  });

  test("a finite hit duration holds the loop that long, then releases it", async () => {
    const data = await render(1, (context) => {
      playSound(context, halves(context, 0.05, 0.5, 0.5), context.destination, hit(0, { duration: 0.3 }), { loop: true, release: 0.1 });
    });
    expect(at(data, 0.25)).toBeCloseTo(0.5, 5);
    expect(at(data, 0.35)).toBeCloseTo(0.25, 2); // halfway down the 0.1 s release that begins at 0.3
    expect(at(data, 0.5)).toBe(0);
  });

  test("stop fades a looping voice over its release and ends it", async () => {
    const data = await render(1, (context) => {
      const voice = playSound(context, halves(context, 0.05, 0.5, 0.5), context.destination, hit(0), { loop: true, release: 0.2 });
      voice.stop(0.4);
    });
    expect(at(data, 0.39)).toBeCloseTo(0.5, 5);
    expect(at(data, 0.5)).toBeCloseTo(0.25, 2);
    expect(at(data, 0.7)).toBe(0);
  });

  test("the loop follows the pitch: an octave up crosses the loop twice as often but still never ends", async () => {
    const data = await render(0.6, (context) => {
      playSound(context, halves(context, 0.1, 0.5, 0.5), context.destination, hit(0, { pitch: 12 }), { loop: true });
    });
    expect(at(data, 0.55)).toBeCloseTo(0.5, 5);
  });

  test("a sound factory or a note name ignores loop", async () => {
    const data = await render(0.3, (context) => {
      playSound(context, (ctx) => new ConstantSourceNode(ctx, { offset: 0.4 }), context.destination, hit(0, { duration: 0.1 }), {
        loop: true,
        loopStart: 0.1,
      });
    });
    expect(at(data, 0.05)).toBeCloseTo(0.4, 5);
    expect(at(data, 0.25)).toBe(0);
  });

  test("loop points are validated", () => {
    const context = new OfflineAudioContext(1, RATE, RATE);
    const buffer = halves(context, 0.1, 0.5, 0.5);
    for (const bad of [{ loopStart: -1 }, { loopEnd: Number.NaN }, { loopStart: Infinity }]) {
      expect(() => playSound(context, buffer, context.destination, hit(0), { loop: true, ...bad })).toThrow(
        "Sound hit needs finite seconds from 0 for loopStart and loopEnd.",
      );
    }
  });
});

describe("Sampler takes loop in its play options", () => {
  test("trigger({ loop: true }) loops until the voice is stopped, and counts as one active voice", async () => {
    const context = new AudioContext();
    const buffer = halves(context, 0.05, 0.5, 0.5);
    const sampler = new Sampler(context, { sound: buffer, release: 0.01 });
    const voice = sampler.trigger({ loop: true })!;
    await new Promise((resolve) => setTimeout(resolve, 250)); // five times the buffer's length
    expect(voice.playing.value).toBe(true);
    expect(sampler.cells.activeVoices.value).toBe(1);
    voice.stop();
    expect(sampler.cells.activeVoices.value).toBe(0);
    sampler.dispose();
    await context.close();
  });

  test("noteOn({ loop: true }) holds until noteOff, a one-shot noteOn ends by itself", async () => {
    const context = new AudioContext();
    const sampler = new Sampler(context, { sound: halves(context, 0.05, 0.5, 0.5), release: 0.01 });
    sampler.noteOn("C4", { loop: true });
    sampler.noteOn("D4");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(sampler.cells.heldNotes.value).toEqual([60]);
    expect(sampler.cells.activeVoices.value).toBe(1);
    sampler.noteOff("C4");
    expect(sampler.cells.activeVoices.value).toBe(0);
    sampler.dispose();
    await context.close();
  });

  test("stopAll ends a looping voice and polyphony 1 steals it", async () => {
    const context = new AudioContext();
    const sampler = new Sampler(context, { sound: halves(context, 0.05, 0.5, 0.5), release: 0.01, polyphony: 1, steal: "oldest" });
    const first = sampler.trigger({ loop: true })!;
    const second = sampler.trigger({ loop: true })!;
    expect(first.playing.value).toBe(false);
    expect(second.playing.value).toBe(true);
    expect(sampler.cells.activeVoices.value).toBe(1);
    sampler.stopAll();
    expect(sampler.cells.activeVoices.value).toBe(0);
    sampler.dispose();
    await context.close();
  });
});
