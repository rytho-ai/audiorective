import { defineGraph } from "@audiorective/core";
import { describe, expect, it } from "vitest";
import { DynamicsCompressorModule } from "../src/modules";

const FRAMES = 36000;
type Settings = Partial<Record<"threshold" | "knee" | "ratio" | "attack" | "release", number>>;
/** Hits, a tone in steps of level, and noise, one after the other; the right side softer and another tone. Louder than 1 at times. */
function sound(context: BaseAudioContext) {
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: FRAMES, sampleRate: context.sampleRate });
  for (const side of [0, 1]) {
    const d = buffer.getChannelData(side);
    let seed = 5 + side;
    for (let i = 0; i < FRAMES; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 2 ** 31 - 1;
      const t = i / 48000;
      const hit = Math.exp(-(t % 0.09) * 45);
      const tone = Math.sin(2 * Math.PI * (180 + side * 95) * t);
      const part = Math.floor((i / FRAMES) * 3);
      d[i] =
        (side ? 0.7 : 1) *
        (part === 0 ? hit * (1.3 * tone + 0.2 * noise) : part === 1 ? [0.02, 0.9, 0.2, 1.4][Math.floor(i / 3000) % 4]! * tone : 0.4 * noise);
    }
  }
  const source = new AudioBufferSourceNode(context, { buffer });
  source.start();
  return source;
}
async function render(sampleRate: number, connect: (context: OfflineAudioContext, source: AudioNode) => Promise<void>) {
  const context = new OfflineAudioContext(2, FRAMES, sampleRate);
  await connect(context, sound(context));
  const out = await context.startRendering();
  return [out.getChannelData(0), out.getChannelData(1)];
}
const node = (settings: Settings) => async (context: OfflineAudioContext, source: AudioNode) =>
  void source.connect(new DynamicsCompressorNode(context, settings)).connect(context.destination);
const module =
  (settings: Settings, then?: (m: InstanceType<typeof DynamicsCompressorModule>) => void) =>
  async (context: OfflineAudioContext, source: AudioNode) => {
    await DynamicsCompressorModule.load(context);
    const m = new DynamicsCompressorModule(context, { params: settings });
    const split = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
    const merge = new ChannelMergerNode(context, { numberOfInputs: 2 });
    source.connect(split);
    merge.connect(context.destination);
    defineGraph(
      () => [
        [split, m.jacks.left, { output: 0 }],
        [split, m.jacks.right, { output: 1 }],
        [m.jacks.outLeft, merge, { input: 0 }],
        [m.jacks.outRight, merge, { input: 1 }],
      ],
      { context },
    );
    then?.(m);
    await m.settled();
  };
const peakOf = (x: Float32Array[]) => Math.max(...x.map((d) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));

describe("DynamicsCompressorModule", () => {
  it.each<[number, Settings]>([
    [44100, {}],
    [48000, {}],
    [96000, {}],
    [48000, { threshold: -8, ratio: 20, knee: 0, attack: 0.002, release: 0.1 }],
    [44100, { threshold: -28, ratio: 8 }],
    [48000, { threshold: -14, ratio: 12 }],
    [96000, { threshold: -100, knee: 40, ratio: 1, attack: 1, release: 1 }],
    [48000, { threshold: 0, knee: 0, ratio: 20, attack: 0, release: 0 }],
  ])("sounds as DynamicsCompressorNode at %i Hz, %o", async (rate, settings) => {
    const [a, b] = [await render(rate, node(settings)), await render(rate, module(settings))];
    const peak = peakOf(a);
    expect(peak).toBeGreaterThan(0.1);
    let apart = 0;
    a.forEach((side, s) => side.forEach((v, i) => (apart = Math.max(apart, Math.abs(v - b[s]![i]!)))));
    // -80 dB. In the Chromium this was made against it is far less, but the node takes its logarithms from the system it runs on
    expect(apart / peak).toBeLessThan(1e-4);
  });

  it("does not click when a knob jumps, where the node does", async () => {
    // a steady tone, and the makeup gain of another threshold from one moment to the next
    const bend = async (kind: "node" | "module") => {
      const context = new OfflineAudioContext(1, 48000, 48000);
      const tone = new OscillatorNode(context, { frequency: 100 });
      const quiet = new GainNode(context, { gain: 0.05 });
      tone.connect(quiet);
      if (kind === "node") {
        const n = new DynamicsCompressorNode(context, { knee: 0, threshold: -10 });
        n.threshold.setValueAtTime(-40, 0.5);
        quiet.connect(n).connect(context.destination);
      } else {
        await DynamicsCompressorModule.load(context);
        const m = new DynamicsCompressorModule(context, { params: { knee: 0, threshold: -10 } });
        m.params.threshold.setValueAtTime(-10, 0);
        m.params.threshold.setValueAtTime(-40, 0.5);
        defineGraph(
          () => [
            [quiet, m.jacks.left],
            [m.jacks.outLeft, context.destination],
          ],
          { context },
        );
        await m.settled();
      }
      tone.start();
      const out = (await context.startRendering()).getChannelData(0);
      let most = 0;
      for (let i = 23000; i < 25500; i++) most = Math.max(most, Math.abs(out[i + 1]! - 2 * out[i]! + out[i - 1]!));
      return most;
    };
    const [was, now] = [await bend("node"), await bend("module")];
    expect(now).toBeLessThan(was / 20);
  });

  it("comes back from a sample that is no number", async () => {
    const context = new OfflineAudioContext(1, 12000, 48000);
    const buffer = new AudioBuffer({ length: 12000, sampleRate: 48000 });
    buffer.getChannelData(0).fill(0.5);
    buffer.getChannelData(0)[1000] = NaN;
    await DynamicsCompressorModule.load(context);
    const m = new DynamicsCompressorModule(context);
    const source = new AudioBufferSourceNode(context, { buffer });
    defineGraph(
      () => [
        [source, m.jacks.left],
        [m.jacks.outLeft, context.destination],
      ],
      { context },
    );
    source.start();
    const out = (await context.startRendering()).getChannelData(0);
    expect(out.slice(3000).every((x) => Number.isFinite(x) && x > 0.1)).toBe(true);
  });

  it.each([[[0]], [[1]], [[0, 1]]])("lets a sample that is no number on side %o leave the gain alone, as the node does", async (sides) => {
    const run = async (connect: (context: OfflineAudioContext, source: AudioNode) => Promise<void>) => {
      const context = new OfflineAudioContext(2, 12000, 48000);
      const buffer = new AudioBuffer({ numberOfChannels: 2, length: 12000, sampleRate: 48000 });
      for (const side of [0, 1]) buffer.getChannelData(side).fill(0.4 + side / 10);
      // the last frame of 32: what the detector says there sets the gain of the next ones
      for (const side of sides) buffer.getChannelData(side)[5023] = NaN;
      const source = new AudioBufferSourceNode(context, { buffer });
      await connect(context, source);
      source.start();
      const out = await context.startRendering();
      return [out.getChannelData(0), out.getChannelData(1)];
    };
    const settings = { release: 0.02 };
    const [a, b] = [await run(node(settings)), await run(module(settings))];
    a.forEach((side, s) =>
      side.forEach((v, i) => Number.isNaN(v) || (Math.abs(v - b[s]![i]!) < 1e-4 ? 0 : expect.fail(`side ${s}, frame ${i}: ${v} and ${b[s]![i]}`))),
    );
  });
});
