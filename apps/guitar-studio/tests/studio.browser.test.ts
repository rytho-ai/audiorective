import { expect, it } from "vitest";
import { StudioAudio } from "../src/studio/audio";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it("plays six measured strings through the whole rig; mute and bypass preserve their meanings", async () => {
  const rig = new StudioAudio();
  await rig.start();
  try {
    await wait(80);
    expect(rig.levels().mic).toBe(0);
    for (let string = 0; string < 6; string++) rig.pluck(string, 3, 0.8);
    await wait(100);
    for (let retry = 0; retry < 10 && rig.levels().string0 === 0; retry++) await wait(30);
    const levels = rig.levels();
    for (const [key, level] of Object.entries(levels)) {
      expect(level, key).toBeGreaterThan(0);
      expect(level, key).toBeLessThanOrEqual(1);
    }
    rig.pitch(0, 5.4);
    rig.set("mute", 1);
    rig.set("pickup", 0.8);
    rig.set("pluck", 0.6);
    rig.set("amp:gain", 0.6);
    rig.set("amp:presence", 0.8);
    rig.set("mode", 0.5);
    rig.mute();
    await wait(150);
    expect(rig.levels().string0).toBeLessThan(0.00001);
    rig.pluck(0, 0, 1);
    await wait(80);
    expect(rig.levels().mic).toBeGreaterThan(0);
    rig.mute();
    await wait(1000);
    for (const [id, level] of Object.entries(rig.levels())) expect(level, id).toBeLessThan(0.001);
  } finally {
    await rig.dispose();
  }
});

it("changes real measured sound with mic position, pedal order, and pedal parameters", async () => {
  const rig = new StudioAudio();
  await rig.start();
  try {
    rig.set("amp:gain", 0.15);
    rig.set("amp:master", 0.8);
    const measure = async () => {
      rig.mute();
      await wait(150);
      rig.pluck(1, 5, 1);
      await wait(30);
      let sum = 0;
      for (let i = 0; i < 15; i++) {
        await wait(10);
        sum += rig.levels().mic;
      }
      return sum / 15;
    };
    rig.set("micX", 0.5);
    const center = await measure();
    rig.set("micX", 0);
    const edge = await measure();
    expect(Math.abs(center - edge)).toBeGreaterThan(0.001);
    rig.set("distance", 1);
    const far = await measure();
    expect(Math.abs(far - edge)).toBeGreaterThan(0.001);
    rig.set("angle", 1);
    const angled = await measure();
    expect(Math.abs(angled - far)).toBeGreaterThan(0.001);
    rig.set("distance", 0);
    rig.set("angle", 0);
    rig.set("micX", 0.5);
    rig.set("overdrive:drive", 0.9);
    rig.set("overdrive:level", 0.12);
    rig.set("overdrive:tone", 0.15);
    rig.set("distortion:gain", 0.9);
    rig.set("distortion:filter", 0.9);
    rig.set("distortion:volume", 0.7);
    rig.toggle("overdrive", true);
    rig.toggle("distortion", true);
    const first = await measure();
    rig.reorder(["distortion", "overdrive", "chorus", "phaser", "delay", "reverb"]);
    const second = await measure();
    expect(Math.abs(first - second)).toBeGreaterThan(0.001);
    rig.set("overdrive:level", 0);
    const zero = await measure();
    expect(zero).toBeLessThan(second * 0.1);
    rig.toggle("overdrive", false);
    const bypass = await measure();
    expect(bypass).toBeGreaterThan(0.001);
    for (const id of ["chorus", "phaser", "delay", "reverb"]) {
      rig.toggle(id, true);
      rig.set(`${id}:mix`, 0.3);
    }
    rig.set("phaser:feedback", 0.8);
    rig.set("phaser:speed", 0.7);
    rig.set("reverb:tone", 0.4);
    rig.set("reverb:decay", 0.4);
    rig.set("delay:time", 0.2);
    rig.set("delay:feedback", 0.5);
    rig.set("chorus:rate", 0.6);
    rig.set("chorus:depth", 0.7);
    expect(await measure()).toBeGreaterThan(0);
    console.info("studio measured RMS levels", { center, edge, far, angled, first, second, zero, bypass });
  } finally {
    await rig.dispose();
  }
});

it("bends the frequency of an already vibrating string without retriggering", async () => {
  const rig = new StudioAudio();
  await rig.start();
  try {
    // Inspect the real string tap rather than trusting the requested fret value.
    const output = (rig as unknown as { strings: { outputs: GainNode[] } }).strings.outputs[5];
    const tap = new AnalyserNode(output.context);
    output.connect(tap);
    tap.fftSize = 8192;
    tap.smoothingTimeConstant = 0;
    const dominant = () => {
      const bins = new Float32Array(tap.frequencyBinCount);
      tap.getFloatFrequencyData(bins);
      let best = 1;
      for (let i = 2; i < bins.length; i++) if (bins[i] > bins[best]) best = i;
      return best;
    };
    rig.pluck(5, 0, 1);
    await wait(220);
    const before = dominant();
    rig.pitch(5, 12);
    await wait(220);
    const after = dominant();
    expect(after / before).toBeGreaterThan(1.9);
    expect(after / before).toBeLessThan(2.1);
    console.info("studio bend spectral bins", { before, after });
  } finally {
    await rig.dispose();
  }
});
