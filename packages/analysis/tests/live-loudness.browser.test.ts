import { describe, expect, test } from "vitest";
import { AudioProcessor, effect } from "@audiorective/core";
import { measureLoudness } from "../src/loudness";
import { LiveLoudness, type LiveLoudnessLevels } from "../src/live";

const RATE = 48_000;
const sine = (seconds: number, frequency: number, amplitude: number, phase = 0) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / RATE + phase));

/** Plays `left`/`right` through a meter on an offline context and returns the meter's last levels. `middle` runs at `suspendAt` seconds. */
async function render(
  left: Float32Array,
  right: Float32Array,
  middle?: { at: number; run(meter: LiveLoudness): void },
): Promise<{ levels: LiveLoudnessLevels; seen: LiveLoudnessLevels[] }> {
  const context = new OfflineAudioContext(2, left.length, RATE);
  const meter = new LiveLoudness(context);
  await meter.ready;
  const buffer = context.createBuffer(2, left.length, RATE);
  buffer.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
  buffer.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(meter.input);
  meter.output.connect(context.destination);
  source.start();
  const seen: LiveLoudnessLevels[] = [];
  const stop = effect(() => void seen.push(meter.cells.levels.value));
  if (middle) void context.suspend(middle.at).then(() => (middle.run(meter), context.resume()));
  const rendered = await context.startRendering();
  await new Promise((resolve) => setTimeout(resolve, 300)); // the last messages of the render thread arrive after it ends
  stop();
  const levels = meter.cells.levels.value;
  // pass-through: the meter does not change the audio
  expect(rendered.getChannelData(0)[RATE]).toBeCloseTo(left[RATE], 6);
  meter.dispose();
  return { levels, seen };
}

describe("LiveLoudness", () => {
  test("is an AudioProcessor with input, output and a levels cell that starts empty", async () => {
    const context = new OfflineAudioContext(2, 128, RATE);
    const meter = new LiveLoudness(context);
    expect(meter).toBeInstanceOf(AudioProcessor);
    expect(meter.cells.levels.value).toEqual({ momentaryLUFS: null, shortTermLUFS: null, integratedLUFS: null, truePeakDbTP: null });
    await meter.ready;
    meter.dispose();
    meter.dispose();
  });

  test("a 997 Hz tone at -20 dBFS: integrated is within 0.1 LU of measureLoudness, momentary and short-term settle to it", async () => {
    const tone = sine(8, 997, 0.1);
    const expected = measureLoudness({ sampleRate: RATE, channels: [tone, tone] });
    const { levels } = await render(tone, tone);
    console.info(
      `live vs measureLoudness: integrated ${levels.integratedLUFS!.toFixed(3)} vs ${expected.integratedLUFS!.toFixed(3)} LUFS, momentary ${levels.momentaryLUFS!.toFixed(3)}, ` +
        `short-term ${levels.shortTermLUFS!.toFixed(3)}, true peak ${levels.truePeakDbTP!.toFixed(3)} vs ${expected.truePeakDbTP!.toFixed(3)} dBTP`,
    );
    expect(expected.integratedLUFS).toBeCloseTo(-20, 0);
    expect(Math.abs(levels.integratedLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
    expect(Math.abs(levels.momentaryLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
    expect(Math.abs(levels.shortTermLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
    expect(Math.abs(levels.truePeakDbTP! - expected.truePeakDbTP!)).toBeLessThan(0.05);
  }, 30_000);

  test("the cell updates about ten times a second and the windows fill in order: momentary at 0.4 s, short-term at 3 s", async () => {
    const tone = sine(5, 997, 0.1);
    const { seen } = await render(tone, tone);
    const updates = seen.length - 1; // the first read is the empty start
    expect(updates).toBeGreaterThan(30); // 5 s: integrated and the windows change at most every 100 ms, a steady tone settles after a few
    expect(updates).toBeLessThan(55);
    const firstMomentary = seen.findIndex((l) => l.momentaryLUFS !== null);
    const firstShort = seen.findIndex((l) => l.shortTermLUFS !== null);
    expect(firstMomentary).toBeGreaterThan(0);
    expect(firstShort).toBeGreaterThan(firstMomentary);
  }, 30_000);

  test("true peak sees between the samples: a tone at 12 kHz with samples at 70.7% reads about 0 dBTP like measureLoudness", async () => {
    const tone = sine(2, 12_000, 1, Math.PI / 4);
    const expected = measureLoudness({ sampleRate: RATE, channels: [tone, tone] });
    expect(expected.samplePeakDbFS!).toBeLessThan(-2.9);
    const { levels } = await render(tone, tone);
    expect(levels.truePeakDbTP!).toBeGreaterThan(-0.5);
    expect(Math.abs(levels.truePeakDbTP! - expected.truePeakDbTP!)).toBeLessThan(0.05);
  }, 30_000);

  test("gating: a long quiet passage does not pull the integrated value down", async () => {
    const loud = sine(4, 997, 0.1);
    const track = new Float32Array(RATE * 12);
    track.set(loud, 0);
    track.set(sine(4, 997, 0.1 * 10 ** (-15 / 20)), RATE * 8); // 15 LU lower: below the relative gate
    const expected = measureLoudness({ sampleRate: RATE, channels: [track, track] });
    const { levels } = await render(track, track);
    expect(Math.abs(levels.integratedLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
    expect(levels.integratedLUFS!).toBeCloseTo(-20, 0);
  }, 30_000);

  test("reset() clears the integrated loudness and the true peak: after a loud part, a quiet one reads only itself", async () => {
    const track = new Float32Array(RATE * 8);
    track.set(sine(3.5, 997, 0.5), 0); // 0.5 s of silence before the reset, so no step is left in the filter's memory
    track.set(sine(4, 997, 0.05), RATE * 4);
    const quiet = measureLoudness({ sampleRate: RATE, channels: [track.subarray(RATE * 4), track.subarray(RATE * 4)] });
    const { levels, seen } = await render(track, track, { at: 4, run: (meter) => meter.reset() });
    expect(seen.some((l) => l.truePeakDbTP! > -7)).toBe(true); // the loud part (0.5 = -6 dBFS) was seen before the reset
    expect(Math.abs(levels.integratedLUFS! - quiet.integratedLUFS!)).toBeLessThan(0.15);
    expect(levels.truePeakDbTP!).toBeCloseTo(-26, 0);
  }, 30_000);

  test("silence reads null everywhere", async () => {
    const silence = new Float32Array(RATE * 4);
    const { levels } = await render(silence, silence);
    expect(levels).toEqual({ momentaryLUFS: null, shortTermLUFS: null, integratedLUFS: null, truePeakDbTP: null });
  }, 30_000);

  test("live on a realtime context: a 997 Hz oscillator at -20 dBFS settles to the measured loudness", async () => {
    const context = new AudioContext({ sampleRate: RATE });
    await context.resume();
    const meter = new LiveLoudness(context);
    await meter.ready;
    const osc = new OscillatorNode(context, { frequency: 997 });
    const gain = new GainNode(context, { gain: 0.1 });
    osc.connect(gain).connect(meter.input); // the output stays unconnected: the tap keeps running
    osc.start();
    const started = performance.now();
    while (meter.cells.levels.value.shortTermLUFS === null && performance.now() - started < 8000) await new Promise((r) => setTimeout(r, 50));
    const tone = sine(5, 997, 0.1);
    const expected = measureLoudness({ sampleRate: RATE, channels: [tone, tone] });
    const { momentaryLUFS, shortTermLUFS, integratedLUFS, truePeakDbTP } = meter.cells.levels.value;
    console.info(`realtime: momentary ${momentaryLUFS}, short-term ${shortTermLUFS}, integrated ${integratedLUFS}, true peak ${truePeakDbTP}`);
    expect(Math.abs(integratedLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
    expect(Math.abs(momentaryLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
    expect(Math.abs(shortTermLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
    expect(truePeakDbTP!).toBeCloseTo(-20, 0);
    meter.reset();
    expect(meter.cells.levels.value.integratedLUFS).toBeNull();
    osc.stop();
    meter.dispose();
    await context.close();
  }, 30_000);
});
