import { afterEach, describe, expect, it } from "vitest";
import { AudioEngine, cell, createCatalog, defineModule, jack, param, type Cell } from "@audiorective/core";
import { createRack, type Patch, type Rack } from "../src";

// The patch is the file: what the user or the file wrote stays exactly as written. A module's number param lives in a 32-bit AudioParam, which
// reads back 1234.5678 as 1234.5677490234375 and 3.73 as 3.7300000190734863; that must never reach the patch.

const Tone = defineModule({
  type: "tone",
  title: "Tone",
  params: {
    rate: param.number({ default: 3.73, min: 0, max: 10 }),
    cutoff: param.number({ default: 1000, min: 60, max: 12000, unit: "Hz", scale: "log" }),
    fine: param.number({ default: 0.1, min: -1, max: 1 }),
    mode: param.choice({ default: "a", choices: ["a", "b"] }),
  },
  jacks: { out: jack.audioOut() },
  build: ({ context, signals, jacks }) => {
    const g = new GainNode(context, { gain: 0 });
    signals.rate.connect(g.gain);
    signals.cutoff.connect(g.gain);
    g.connect(jacks.out);
  },
});
const catalog = createCatalog([Tone]);

const open: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (open.length) await open.pop()!();
});

/** Long enough for the param read-back (a rAF loop every 100 ms per context) to run several times. */
const settle = () => new Promise((r) => setTimeout(r, 700));

const written: Patch = {
  modules: [
    { id: "a", type: "tone", params: { cutoff: 1234.5678, fine: 0.123456789 } },
    { id: "b", type: "tone", params: {} },
    { id: "c", type: "tone" },
  ],
  cables: [],
};

async function standalone(initial: Patch, output?: string) {
  const context = new AudioContext();
  await catalog.load(context);
  const engine = new AudioEngine(context);
  const patch = cell<Patch>(structuredClone(initial));
  const rack = createRack({ engine, catalog, patch, fade: 0.01, output });
  open.push(() => {
    rack.dispose();
    engine.dispose();
    return context.state === "closed" ? undefined : context.close();
  });
  return { rack, patch, context };
}

describe("a standalone rack keeps the patch as written", () => {
  it("does not write defaults or 32-bit values into the patch after createRack", async () => {
    const { patch } = await standalone(written);
    await settle();
    expect(patch.value).toEqual(written);
  });

  it("keeps it after a whole patch is loaded into the cell, and after rebuild()", async () => {
    const { patch, rack } = await standalone({ modules: [], cables: [] });
    patch.value = structuredClone(written);
    await settle();
    expect(patch.value).toEqual(written);
    rack.rebuild();
    await settle();
    expect(patch.value).toEqual(written);
  });

  it("still writes a knob moved on a module, as the number that was set", async () => {
    const { patch, rack } = await standalone(written);
    rack.module("b", Tone)!.params.cutoff.value = 2345.6789;
    await settle();
    expect(patch.value.modules[1]!.params).toEqual({ cutoff: 2345.6789 });
    expect(rack.module("a", Tone)!.params.cutoff.value).toBe(1234.5678);
  });

  it("writes a value the audio thread moved (a ramp) as the number the audio thread holds", async () => {
    // the module is wired to the destination: a signal nothing pulls on is never rendered, so its AudioParam would not move
    const { patch, rack, context } = await standalone(written, "tone");
    const rate = rack.module("b", Tone)!.params.rate;
    rate.linearRampToValueAtTime(8, context.currentTime + 0.1);
    await settle();
    expect(patch.value.modules[1]!.params!.rate).toBe(8);
  });

  it("an explicit verb still fills the defaults of a module it adds", async () => {
    const { patch, rack } = await standalone({ modules: [], cables: [] });
    rack.add("tone");
    await settle();
    expect(patch.value.modules[0]!.params).toEqual({ rate: 3.73, cutoff: 1000, fine: 0.1, mode: "a" });
  });
});

describe("a hosted rack leaves the host's patch alone", () => {
  it("never calls apply, and the module's param still reads the patch's number", async () => {
    const context = new AudioContext();
    await catalog.load(context);
    const patch: Cell<Patch> = cell(structuredClone(written));
    const calls: unknown[] = [];
    const rack: Rack = createRack({ host: { context, destination: context.destination }, catalog, patch, apply: (e) => void calls.push(e) });
    open.push(() => {
      rack.dispose();
      return context.close();
    });
    await settle();
    expect(calls).toEqual([]);
    expect(patch.value).toEqual(written);
    expect(rack.module("a", Tone)!.params.cutoff.value).toBe(1234.5678);
    expect(rack.module("b", Tone)!.params.rate.value).toBe(3.73);
  });
});
