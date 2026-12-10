import { describe, expect, test } from "vitest";
import { AudioProcessor, effect } from "@audiorective/core";
import { LivePitch, type PitchReading } from "../src/live";
import { dspPitchAnalyzer } from "../src/pitch";
import { centsBetween, pcm, pluck, sine } from "./pitch-audio";

const RATE = 48_000;

/** Plays `samples` through a tuner on an offline context (output left unconnected: a dead-end tap) and returns the readings seen and the last one. */
async function render(samples: Float32Array, options?: ConstructorParameters<typeof LivePitch>[1], connectOutput = false) {
  const context = new OfflineAudioContext(1, samples.length, RATE);
  const tuner = new LivePitch(context, options);
  await tuner.ready;
  const buffer = context.createBuffer(1, samples.length, RATE);
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(tuner.input);
  if (connectOutput) tuner.output.connect(context.destination);
  source.start();
  const seen: PitchReading[] = [];
  const stop = effect(() => void seen.push(tuner.cells.reading.value));
  const rendered = await context.startRendering();
  await new Promise((resolve) => setTimeout(resolve, 300)); // the last messages of the render thread arrive after it ends
  stop();
  const last = tuner.cells.reading.value;
  tuner.dispose();
  return { seen, last, rendered };
}

describe("LivePitch", () => {
  test("is an AudioProcessor with input, output and a reading cell that starts unvoiced", async () => {
    const context = new OfflineAudioContext(1, 128, RATE);
    const tuner = new LivePitch(context);
    expect(tuner).toBeInstanceOf(AudioProcessor);
    expect(tuner.cells.reading.value).toEqual({ voiced: false, hz: null, midi: null, note: null, cents: null, clarity: 0 });
    await tuner.ready;
    tuner.dispose();
    tuner.dispose();
  });

  test("a held A2 string, as a dead-end tap: ends on A2 within 1 cent of the offline analyzer and reads the note, midi and cents", async () => {
    const samples = pluck(110, 1.5, RATE, 5);
    const { last, seen } = await render(samples);
    const offline = await dspPitchAnalyzer()(pcm(samples, RATE));
    const expected = offline.frames.find((f) => f.time >= 1.3 && f.hz !== null)!.hz!;
    console.info(
      `LivePitch on 110 Hz: last reading ${last.hz!.toFixed(3)} Hz ${last.note} ${last.cents!.toFixed(2)} c, offline ${expected.toFixed(3)} Hz, ${seen.length} cell updates in 1.5 s`,
    );
    expect(last).toMatchObject({ voiced: true, note: "A2", midi: 45 });
    expect(Math.abs(centsBetween(last.hz!, 110))).toBeLessThan(1);
    expect(Math.abs(centsBetween(last.hz!, expected))).toBeLessThan(1);
    expect(Math.abs(last.cents!)).toBeLessThan(1);
    expect(last.clarity).toBeGreaterThan(0.9);
  }, 30_000);

  test("silence reads unvoiced; a tone and then silence ends unvoiced; the readings in between never show a wrong note", async () => {
    const quiet = await render(new Float32Array(RATE));
    expect(quiet.last.voiced).toBe(false);
    const samples = new Float32Array(RATE * 2);
    samples.set(sine(329.628, 0.8, RATE), RATE / 2);
    const { last, seen } = await render(samples);
    const heard = seen.filter((r) => r.voiced);
    expect(heard.length).toBeGreaterThan(5);
    expect(new Set(heard.map((r) => r.note))).toEqual(new Set(["E4"]));
    expect(last.voiced).toBe(false);
    expect(last.hz).toBeNull();
  }, 30_000);

  test("the audio passes through unchanged when the output is connected", async () => {
    const samples = sine(220, 0.5, RATE);
    const { rendered } = await render(samples, undefined, true);
    expect(rendered.getChannelData(0)[10_000]).toBeCloseTo(samples[10_000], 6);
  }, 30_000);

  test("options set the range, the tuning and the settings are checked", async () => {
    const tuned = await render(sine(440, 1, RATE), { a4: 432, minHz: 70 });
    expect(tuned.last.note).toBe("A4"); // 440 Hz is 31.77 cents above an A4 of 432 Hz
    expect(tuned.last.cents).toBeCloseTo(1200 * Math.log2(440 / 432), 1);
    const context = new OfflineAudioContext(1, 128, RATE);
    expect(() => new LivePitch(context, { minHz: 0 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { maxHz: 20_000 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { hop: 0 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { a4: -1 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { hold: -1 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { hold: NaN })).toThrow(RangeError);
  }, 30_000);

  test("hold keeps the note after the sound stops: with 1 s a tone that ended 0.95 s before the end still reads, with the default it does not", async () => {
    const samples = new Float32Array(RATE * 2);
    samples.set(sine(329.628, 0.8, RATE), RATE / 4); // 0.25 s to 1.05 s
    const short = await render(samples);
    const long = await render(samples, { hold: 1 });
    expect(short.last.voiced).toBe(false);
    expect(long.last).toMatchObject({ voiced: true, note: "E4" }); // the render ends 0.95 s after the tone
  }, 30_000);

  test("built in an offline graph and rendered at once, without awaiting `ready`, it passes the audio through and reads nothing", async () => {
    // A rig builder constructs the graph and starts the render in one go: the worklet is not in the graph yet, which is harmless.
    const samples = sine(220, 0.5, RATE);
    const context = new OfflineAudioContext(1, samples.length, RATE);
    const tuner = new LivePitch(context);
    const buffer = context.createBuffer(1, samples.length, RATE);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = new AudioBufferSourceNode(context, { buffer });
    source.connect(tuner.input);
    tuner.output.connect(context.destination);
    source.start();
    const rendered = await context.startRendering();
    expect(rendered.getChannelData(0)[10_000]).toBeCloseTo(samples[10_000], 6);
    await expect(tuner.ready).resolves.toBeUndefined(); // the module still loads, after the render
    expect(tuner.cells.reading.value.voiced).toBe(false);
    tuner.dispose();
  }, 30_000);
});
