import { defineGraph } from "@audiorective/core";
import { describe, expect, it } from "vitest";
import { Distortion, FeedbackDelay } from "../src/index";
import { DistortionModule, FeedbackDelayModule, createFeedbackDelayModule } from "../src/modules";

const FRAMES = 48000;
/** Bursts of noise and a tone, louder than 1 at times, different left and right. */
function sound(context: BaseAudioContext) {
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: FRAMES, sampleRate: context.sampleRate });
  let seed = 9;
  for (const ch of [0, 1]) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < FRAMES; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const on = i % 9000 < 3000 ? 1 : 0;
      d[i] = on * (0.9 * Math.sin((i * (ch + 2)) / 31) + 0.6 * (seed / 2 ** 31 - 1));
    }
  }
  return new AudioBufferSourceNode(context, { buffer });
}
async function render(sampleRate: number, make: (context: OfflineAudioContext, source: AudioNode) => Promise<unknown>) {
  const context = new OfflineAudioContext(2, FRAMES, sampleRate);
  const source = sound(context);
  await make(context, source);
  source.start();
  const out = await context.startRendering();
  return [out.getChannelData(0), out.getChannelData(1)];
}
const apart = (a: Float32Array[], b: Float32Array[]) =>
  Math.max(...a.map((x, ch) => x.reduce((m, v, i) => Math.max(m, Math.abs(v - b[ch]![i]!)), 0)));
type Stereo = InstanceType<typeof DistortionModule> | InstanceType<typeof FeedbackDelayModule>;
async function through(context: OfflineAudioContext, source: AudioNode, module: Stereo) {
  const split = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
  const merge = new ChannelMergerNode(context, { numberOfInputs: 2 });
  source.connect(split);
  merge.connect(context.destination);
  defineGraph(
    () => [
      [split, module.jacks.left, { output: 0 }],
      [split, module.jacks.right, { output: 1 }],
      [module.jacks.outLeft, merge, { input: 0 }],
      [module.jacks.outRight, merge, { input: 1 }],
    ],
    { context },
  );
  await module.settled();
}

describe("effects as modules sound like the classes", () => {
  it.each([
    [44100, 0],
    [48000, 0.27],
    [96000, 1],
  ])("Distortion at %i Hz, distortion %f", async (rate, distortion) => {
    const a = await render(rate, async (context, source) => {
      const fx = new Distortion(context, { distortion });
      await fx.ready;
      defineGraph(
        () => [
          [source, fx],
          [fx, context.destination],
        ],
        { context },
      );
    });
    const b = await render(rate, async (context, source) => {
      await DistortionModule.load(context);
      await through(context, source, new DistortionModule(context, { params: { distortion } }));
    });
    expect(Math.max(...a[0]!)).toBeGreaterThan(0.5);
    expect(apart(a, b)).toBeLessThan(1e-6);
  });
  it.each([
    [44100, { delayTime: 0.19, feedback: 0.3, tone: 5000, wet: 0.2 }],
    [48000, { delayTime: 0.0503, feedback: 0.99, tone: 20000, wet: 1 }],
    [96000, { delayTime: 0, feedback: 0, tone: 300, wet: 0.5 }],
  ])("FeedbackDelay at %i Hz, %o", async (rate, params) => {
    const a = await render(rate, async (context, source) => {
      const fx = new FeedbackDelay(context, params);
      await fx.ready;
      defineGraph(
        () => [
          [source, fx],
          [fx, context.destination],
        ],
        { context },
      );
    });
    const b = await render(rate, async (context, source) => {
      await FeedbackDelayModule.load(context);
      await through(context, source, new FeedbackDelayModule(context, { params }));
    });
    expect(Math.max(...a[0]!)).toBeGreaterThan(0.1);
    expect(apart(a, b)).toBeLessThan(1e-6);
  });
});

it("a sliding delay time leaves no trace of the 128-frame steps", async () => {
  const context = new OfflineAudioContext(1, FRAMES, 48000);
  await FeedbackDelayModule.load(context);
  const delay = new FeedbackDelayModule(context, { params: { feedback: 0, delayTime: 0.1 } });
  delay.params.delayTime.setValueAtTime(0.1, 0);
  delay.params.delayTime.linearRampToValueAtTime(0.12, 1);
  const tone = new OscillatorNode(context, { frequency: 1000 });
  defineGraph(
    () => [
      [tone, delay.jacks.left],
      [delay.jacks.outLeft, context.destination],
    ],
    { context },
  );
  await delay.settled();
  tone.start();
  const out = (await context.startRendering()).getChannelData(0);
  // the slide plays the tone at 980 Hz; steps every 128 frames would put tones 375 Hz to its sides
  const at = (f: number) => {
    let re = 0;
    let im = 0;
    const [from, n] = [16000, 24000];
    for (let i = 0; i < n; i++) {
      const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / n) + 0.08 * Math.cos((4 * Math.PI * i) / n);
      re += w * out[from + i]! * Math.cos((2 * Math.PI * f * i) / 48000);
      im += w * out[from + i]! * Math.sin((2 * Math.PI * f * i) / 48000);
    }
    return Math.hypot(re, im);
  };
  const main = at(980);
  for (const side of [-750, -375, 375, 750]) expect(20 * Math.log10(at(980 + side) / main)).toBeLessThan(-90);
});

it("takes another longest delay, and refuses one that cannot be", () => {
  expect(createFeedbackDelayModule({ maxDelay: 2.5 }).describe().params.delayTime!.max).toBe(2.5);
  expect(createFeedbackDelayModule({ maxDelay: 2.5 }).type).toBe("feedback-delay-2-5");
  for (const maxDelay of [0, 61, NaN]) expect(() => createFeedbackDelayModule({ maxDelay })).toThrow(/maxDelay must be above 0/);
});
