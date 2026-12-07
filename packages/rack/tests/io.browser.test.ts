import { describe, expect, it } from "vitest";
import { cell, createCatalog } from "@audiorective/core";
import { AudioIn, AudioOut, createRack, type Patch } from "../src";
import { Amp, Src } from "./fixtures";

const RATE = 48000;
const catalog = createCatalog([AudioIn, AudioOut, Amp, Src]);
const patch: Patch = {
  version: 1,
  modules: [
    { id: "in", type: "audio-in", params: { level: 0.5 } },
    { id: "out", type: "audio-out" },
  ],
  cables: [{ from: "in.out", to: "out.in" }],
};

/** Renders a constant host signal of 1 (stereo 1 and 0.5) through a hosted rack made with `input` and `output`. */
async function render(options: { input?: boolean }) {
  const context = new OfflineAudioContext(2, 4096, RATE);
  await catalog.load(context);
  const source = new ConstantSourceNode(context, { offset: 1 });
  const trackInput = new GainNode(context);
  source.connect(trackInput);
  source.start();
  const rack = createRack({
    host: { context, destination: context.destination, input: trackInput },
    catalog,
    patch: cell(patch),
    apply: () => {},
    input: options.input ? AudioIn.type : undefined,
    output: AudioOut.type,
    fade: 0,
  });
  expect(rack.input).toEqual(options.input ? ["audio-in"] : []);
  const buffer = await context.startRendering();
  rack.dispose();
  return buffer;
}

describe("host input", () => {
  it("feeds the host's signal into every Audio In and out of every Audio Out, in stereo", async () => {
    const buffer = await render({ input: true });
    for (const channel of [0, 1]) expect(buffer.getChannelData(channel)[4000]).toBeCloseTo(0.5, 5);
  });

  it("is silent when the rack names no input type", async () => {
    const buffer = await render({});
    expect(Math.max(...buffer.getChannelData(0).map(Math.abs))).toBe(0);
  });
});

describe("Audio Out voices", () => {
  it("sums the voices of a polyphonic cable", async () => {
    const context = new OfflineAudioContext(2, 4096, RATE);
    await catalog.load(context);
    const voiced: Patch = {
      version: 1,
      modules: [
        { id: "src", type: "src", params: { level: 0.5 } },
        { id: "amp", type: "amp" },
        { id: "out", type: "audio-out" },
      ],
      cables: [
        { from: "src.out", to: "amp.vin" },
        { from: "amp.vout", to: "out.voices" },
      ],
    };
    const rack = createRack({
      host: { context, destination: context.destination },
      catalog,
      patch: cell(voiced),
      apply: () => {},
      output: "audio-out",
      voices: 2,
      fade: 0,
    });
    expect(rack.problems.value).toEqual([]);
    const buffer = await context.startRendering();
    rack.dispose();
    // two voices of 0.5 each, summed
    for (const channel of [0, 1]) expect(buffer.getChannelData(channel)[4000]).toBeCloseTo(1, 5);
  });
});
