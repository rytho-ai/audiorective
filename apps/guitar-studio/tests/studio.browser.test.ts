import { expect, it, vi } from "vitest";
import { AudioContext as ThreeAudio, type WebGLRenderer } from "three";
import { StudioStrings } from "../src/studio/audio-strings";
import { StudioAudio } from "../src/studio/audio";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * Retries until the check passes, and fails with its last error after 5 s of rendered audio. A busy runner delivers a pluck, a bend or a mute to the audio thread
 * late, and may render far less than a second of audio in a second.
 */
const heard = async (rig: StudioAudio, check: () => void) => {
  const end = rig.now + 5;
  for (;;) {
    try {
      return check();
    } catch (error) {
      if (rig.now >= end) throw error;
    }
    await wait(10);
  }
};
/** Waits for `seconds` of rendered audio. */
const played = async (rig: StudioAudio, seconds: number) => {
  const end = rig.now + seconds;
  while (rig.now < end) await wait(5);
};
/** A mute must silence the string within 0.3 s of rendered audio. Left alone, it rings longer than that; the audio clock slows down with a busy runner. */
const muted = async (rig: StudioAudio, string: string) => {
  const end = rig.now + 0.3;
  while (rig.now < end && rig.levels()[string] >= 0.00001) await wait(5);
  expect(rig.levels()[string], string).toBeLessThan(0.00001);
};

it("shares one context with the canvas, recovers after interruption and closes it on teardown", async () => {
  const canvas = document.createElement("canvas");
  const rig = new StudioAudio({ domElement: canvas } as WebGLRenderer);
  expect(rig.now).toBe(0);
  const start = rig.start();
  expect(rig.start()).toBe(start);
  await start;
  const ctx = ThreeAudio.getContext();
  try {
    expect(ctx.state).toBe("running");
    const suspended = new Promise<void>((resolve) => {
      ctx.addEventListener("statechange", () => resolve(), { once: true });
    });
    await ctx.suspend();
    await suspended;
    expect(rig.now).toBe(ctx.currentTime);
    canvas.click();
    await heard(rig, () => expect(ctx.state).toBe("running"));
    rig.pluck(1, 3, 0.7);
    await heard(rig, () => expect(rig.levels().mic).toBeGreaterThan(0));
  } finally {
    await rig.dispose();
  }
  expect(ctx.state).toBe("closed");
});

it("can attach the renderer again after a failed first gesture", async () => {
  const rig = new StudioAudio({ domElement: document.createElement("canvas") } as WebGLRenderer);
  const load = vi.spyOn(StudioStrings, "load").mockRejectedValueOnce(new Error("worklet failed"));
  try {
    await expect(rig.start()).rejects.toThrow("worklet failed");
    const failed = ThreeAudio.getContext();
    expect(failed.state).toBe("closed");
    await rig.start();
    expect(ThreeAudio.getContext()).not.toBe(failed);
    expect(ThreeAudio.getContext().state).toBe("running");
  } finally {
    load.mockRestore();
    await rig.dispose();
  }
});

it("plays six measured strings through the whole rig; mute and bypass preserve their meanings", async () => {
  const rig = new StudioAudio();
  await rig.start();
  try {
    await played(rig, 0.08);
    expect(rig.levels().mic).toBe(0);
    for (let string = 0; string < 6; string++) rig.pluck(string, 3, 0.8);
    await heard(rig, () => {
      for (const [key, level] of Object.entries(rig.levels())) {
        expect(level, key).toBeGreaterThan(0);
        expect(level, key).toBeLessThanOrEqual(1);
      }
    });
    rig.pitch(0, 5.4);
    rig.set("mute", 1);
    rig.set("pickup", 0.8);
    rig.set("pluck", 0.6);
    rig.set("amp:gain", 0.6);
    rig.set("amp:presence", 0.8);
    rig.set("mode", 0.5);
    rig.mute();
    await muted(rig, "string0");
    rig.pluck(0, 0, 1);
    await heard(rig, () => {
      expect(rig.levels().string0).toBeGreaterThan(0.001);
      expect(rig.levels().mic).toBeGreaterThan(0);
    });
    rig.mute();
    await heard(rig, () => {
      for (const [id, level] of Object.entries(rig.levels())) expect(level, id).toBeLessThan(0.001);
    });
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
      await muted(rig, "string1");
      await played(rig, 0.15);
      rig.pluck(1, 5, 1);
      await heard(rig, () => expect(rig.levels().string1).toBeGreaterThan(0.001));
      await played(rig, 0.03);
      let sum = 0;
      for (let i = 0; i < 15; i++) {
        await played(rig, 0.01);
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
    // The loudest partial can change during a slide. Measure the repeating
    // period of the string waveform across the 250–1000 Hz range instead.
    const pitch = () => {
      const samples = new Float32Array(tap.fftSize);
      tap.getFloatTimeDomainData(samples);
      const rate = tap.context.sampleRate;
      const limit = Math.ceil(rate / 250);
      let best = 0;
      let period = 0;
      for (let lag = Math.floor(rate / 1000); lag <= limit; lag++) {
        let cross = 0,
          left = 0,
          right = 0;
        for (let i = 0; i < samples.length - limit; i++) {
          const a = samples[i],
            b = samples[i + lag];
          cross += a * b;
          left += a * a;
          right += b * b;
        }
        const score = cross / Math.sqrt(left * right);
        if (score > best) {
          best = score;
          period = lag;
        }
      }
      expect(best).toBeGreaterThan(0.9);
      return rate / period;
    };
    let before = 0;
    let after = 0;
    rig.pluck(5, 0, 1);
    await heard(rig, () => {
      before = pitch();
      expect(Math.abs(before - 329.63)).toBeLessThan(5);
    });
    rig.pitch(5, 12);
    await heard(rig, () => {
      after = pitch();
      expect(after / before).toBeGreaterThan(1.9);
      expect(after / before).toBeLessThan(2.1);
    });
    console.info("studio bend frequency (Hz)", { before, after });
  } finally {
    await rig.dispose();
  }
});
