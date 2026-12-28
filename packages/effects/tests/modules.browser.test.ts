import { defineGraph } from "@audiorective/core";
import { describe, expect, it } from "vitest";
import { Channel, Distortion, FeedbackDelay, Filter } from "../src/index";
import {
  ChannelModule,
  DistortionModule,
  FeedbackDelayModule,
  FilterModule,
  VoiceFilterModule,
  VoicePanModule,
  createFeedbackDelayModule,
} from "../src/modules";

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
type Stereo =
  | InstanceType<typeof ChannelModule>
  | InstanceType<typeof FilterModule>
  | InstanceType<typeof DistortionModule>
  | InstanceType<typeof FeedbackDelayModule>;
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

const TYPES = ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"] as const;
describe("FilterModule sounds like Filter", () => {
  const cases = TYPES.flatMap((type, i) => [
    {
      type,
      frequency: 60 * 2.1 ** i,
      Q: 0.3 + 2 * i,
      gain: i % 2 ? -9 : 12,
      rolloff: ([-12, -24, -48] as const)[i % 3]!,
      rate: [44100, 48000, 96000][i % 3]!,
    },
    { type, frequency: 22050, Q: 3, gain: 6, rolloff: -12 as const, rate: 44100 }, // half the sample rate
    { type, frequency: 700, Q: -2, gain: 6, rolloff: -12 as const, rate: 48000 },
  ]);
  it.each(cases)("$type $frequency Hz, Q $Q, $rolloff dB, at $rate Hz", async ({ rate, rolloff, ...params }) => {
    const a = await render(rate, async (context, source) => {
      const fx = new Filter(context, { ...params, rolloff });
      defineGraph(
        () => [
          [source, fx],
          [fx, context.destination],
        ],
        { context },
      );
    });
    const b = await render(rate, async (context, source) => {
      await FilterModule.load(context);
      await through(context, source, new FilterModule(context, { params: { ...params, rolloff: String(rolloff) as "-12" } }));
    });
    const peak = Math.max(...a.map((x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
    expect(apart(a, b)).toBeLessThan(1e-6 * Math.max(1, peak));
  });

  it("follows `octaves` at audio rate as the node follows its detune, in every voice", async () => {
    const play = async (module: boolean) => {
      const context = new OfflineAudioContext(2, FRAMES, 48000);
      const source = sound(context);
      const wobble = new OscillatorNode(context, { frequency: 300 });
      const depth = new GainNode(context, { gain: 1.5 });
      wobble.connect(depth);
      if (module) {
        await VoiceFilterModule.load(context);
        const filter = new VoiceFilterModule(context, { voices: 2, params: { frequency: 1200, Q: 9 } });
        const [ins, outs] = [new ChannelMergerNode(context, { numberOfInputs: 2 }), new ChannelSplitterNode(context, { numberOfOutputs: 2 })];
        const [split, merge] = [new ChannelSplitterNode(context, { numberOfOutputs: 2 }), new ChannelMergerNode(context, { numberOfInputs: 2 })];
        source.connect(split);
        for (const v of [0, 1]) {
          split.connect(ins, v, v);
          outs.connect(merge, v, v);
        }
        ins.connect(filter.jacks.in.node);
        const both = new ChannelMergerNode(context, { numberOfInputs: 2 });
        depth.connect(both, 0, 0);
        depth.connect(both, 0, 1);
        both.connect(filter.jacks.octaves.node);
        filter.jacks.out.node.connect(outs);
        merge.connect(context.destination);
        await filter.settled();
      } else {
        const node = new BiquadFilterNode(context, { frequency: 1200, Q: 9 });
        depth.connect(new GainNode(context, { gain: 1200 })).connect(node.detune);
        source.connect(node).connect(context.destination);
      }
      source.start();
      wobble.start();
      const out = await context.startRendering();
      return [out.getChannelData(0), out.getChannelData(1)];
    };
    const [a, b] = [await play(false), await play(true)];
    expect(a[0]!.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeGreaterThan(0.5);
    expect(apart(a, b)).toBeLessThan(1e-5);
  });

  it("does not click when a knob jumps", async () => {
    const context = new OfflineAudioContext(1, FRAMES, 48000);
    await FilterModule.load(context);
    const filter = new FilterModule(context, { params: { frequency: 200 } });
    filter.params.frequency.setValueAtTime(200, 0);
    filter.params.frequency.setValueAtTime(8000, 0.5);
    const tone = new OscillatorNode(context, { frequency: 100 });
    defineGraph(
      () => [
        [tone, filter.jacks.left],
        [filter.jacks.outLeft, context.destination],
      ],
      { context },
    );
    await filter.settled();
    tone.start();
    const out = (await context.startRendering()).getChannelData(0);
    // the class, its frequency smoothed over 10 ms, bends the tone by 0.006 here; a bare jump by 0.29
    let bend = 0;
    for (let i = 20000; i < 30000; i++) bend = Math.max(bend, Math.abs(out[i + 1]! - 2 * out[i]! + out[i - 1]!));
    expect(bend).toBeLessThan(6e-3);
  });
});

describe("level and place", () => {
  it.each([-1, -0.35, 0, 0.6, 1])("ChannelModule at pan %f sounds like Channel", async (pan) => {
    const a = await render(48000, async (context, source) => {
      const channel = new Channel(context, { gain: 0.7, pan });
      defineGraph(
        () => [
          [source, channel],
          [channel, context.destination],
        ],
        { context },
      );
    });
    const b = await render(48000, async (context, source) => {
      await ChannelModule.load(context);
      await through(context, source, new ChannelModule(context, { params: { gain: 0.7, pan } }));
    });
    expect(Math.max(...a.map((x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)))).toBeGreaterThan(0.5);
    expect(apart(a, b)).toBeLessThan(1e-6);
  });
  it("VoicePanModule follows its jack as StereoPannerNode follows its pan", async () => {
    const play = async (module: boolean) => {
      const context = new OfflineAudioContext(2, FRAMES, 48000);
      const tone = new OscillatorNode(context, { frequency: 440 });
      const sway = new OscillatorNode(context, { frequency: 30 }); // from -1 to 1, on top of 0.2: past the right end too
      if (module) {
        await VoicePanModule.load(context);
        const pan = new VoicePanModule(context, { voices: 1, params: { pan: 0.2 } });
        const merge = new ChannelMergerNode(context, { numberOfInputs: 2 });
        tone.connect(pan.jacks.in.node);
        sway.connect(pan.jacks.pan.node);
        pan.jacks.left.node.connect(merge, 0, 0);
        pan.jacks.right.node.connect(merge, 0, 1);
        merge.connect(context.destination);
        await pan.settled();
      } else {
        const node = new StereoPannerNode(context, { pan: 0.2 });
        sway.connect(node.pan);
        tone.connect(node).connect(context.destination);
      }
      tone.start();
      sway.start();
      const out = await context.startRendering();
      return [out.getChannelData(0), out.getChannelData(1)];
    };
    expect(apart(await play(false), await play(true))).toBeLessThan(1e-6);
  });
});
