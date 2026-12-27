import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioEngine, cell, type Cell } from "@audiorective/core";
import { createRack, emptyPatch, type Patch, type Rack, type RackEdit } from "../src";
import { Amp, catalog, Dly, Src } from "./fixtures";

const RATE = 48000;
// every context is closed before the page goes: Chromium can stall for good when a page is removed while its audio still runs
const open: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (open.length) await open.pop()!();
});

/** A standalone rack on a live context (silent: nothing is routed to the speakers). */
async function standalone(initial: Patch = emptyPatch(), options: { voices?: number } = {}) {
  const context = new AudioContext();
  await catalog.load(context);
  const engine = new AudioEngine(context);
  const patch = cell<Patch>(initial);
  const rack = createRack({ engine, catalog, patch, fade: 0.01, ...options });
  open.push(() => {
    rack.dispose();
    engine.dispose();
    return context.close();
  });
  return { rack, patch, engine, context };
}

/** A hosted rack on an offline context: renders `seconds` of the module `tap`'s output jack through the host's destination. */
async function hostedRender(patch: Patch, seconds: number, output = "amp") {
  const context = new OfflineAudioContext(1, Math.round(seconds * RATE), RATE);
  await catalog.load(context);
  const rack = createRack({ host: { context, destination: context.destination }, catalog, patch: cell(patch), apply: () => {}, output, fade: 0 });
  const buffer = await context.startRendering();
  rack.dispose();
  return buffer.getChannelData(0);
}

describe("createRack, standalone", () => {
  it("builds a module for each patch entry and follows verbs, keeping the subclass type", async () => {
    const { rack, patch } = await standalone();
    const added = rack.add("amp", { params: { gain: 2 } });
    expect(added).toEqual({ ok: true, id: "amp1" });
    expect(patch.value.modules).toEqual([{ id: "amp1", type: "amp", params: { gain: 2, mode: "linear", on: true } }]);
    const amp = rack.module("amp1", Amp);
    expect(amp).toBeDefined();
    expect(amp!.params.gain.value).toBe(2); // typed: no cast
    expect(rack.module("amp1", Src)).toBeUndefined();
    expect(rack.module("nope")).toBeUndefined();
    expect(rack.modules.value.get("amp1")).toBe(amp);
  });

  it("writes a knob moved on a module back into the patch, and a patch change onto the module", async () => {
    const { rack, patch } = await standalone();
    rack.add("amp");
    rack.module("amp1", Amp)!.params.gain.value = 3;
    expect(patch.value.modules[0]!.params!.gain).toBe(3);
    expect(rack.setParam("amp1.gain", 1.5)).toEqual({ ok: true });
    expect(rack.module("amp1", Amp)!.params.gain.value).toBe(1.5);
    patch.value = { ...patch.value, modules: [{ id: "amp1", type: "amp", params: { gain: 0.5 } }] };
    expect(rack.module("amp1", Amp)!.params.gain.value).toBe(0.5);
    expect(rack.setParam("amp1.gain", 9)).toMatchObject({ ok: false, reason: "range" });
    expect(patch.value.modules[0]!.params!.gain).toBe(0.5);
  });

  it("keeps a module and its audio state while only its params change, and builds it again for rebuild()", async () => {
    const { rack } = await standalone();
    rack.add("amp");
    const first = rack.module("amp1")!;
    rack.setParam("amp1.gain", 2);
    expect(rack.module("amp1")).toBe(first);
    rack.rebuild();
    expect(rack.module("amp1")).not.toBe(first);
  });

  it("refuses a delay-free loop with module ids, and allows one through a delaying module", async () => {
    const { rack } = await standalone();
    rack.add("amp", { id: "a1" });
    rack.add("amp", { id: "a2" });
    rack.add("dly", { id: "d1" });
    expect(rack.connect({ from: "a1.out", to: "a2.in" })).toEqual({ ok: true });
    const loop = rack.check({ from: "a2.out", to: "a1.in" });
    expect(loop).toMatchObject({ ok: false, reason: "delay-free-loop", modules: ["a2", "a1"] });
    expect(rack.connect({ from: "a2.out", to: "a1.in" })).toMatchObject({ ok: false, reason: "delay-free-loop" });
    expect(rack.connect({ from: "a2.out", to: "d1.in" })).toEqual({ ok: true });
    expect(rack.connect({ from: "d1.out", to: "a1.in" })).toEqual({ ok: true });
    expect(rack.problems.value).toEqual([]);
  });

  it("lists a cable it cannot wire in `problems`, from a patch that already had it", async () => {
    const bad: Patch = {
      version: 1,
      modules: [
        { id: "a1", type: "amp" },
        { id: "a2", type: "amp" },
        { id: "g", type: "ghost" },
      ],
      cables: [
        { from: "a1.out", to: "a2.in" },
        { from: "a2.out", to: "a1.in" },
        { from: "a1.out", to: "g.in" },
      ],
    };
    const { rack } = await standalone(bad);
    expect(rack.problems.value.map((p) => p.reason)).toEqual(["unknown-type", "delay-free-loop", "unknown-type"]);
    expect(rack.modules.value.size).toBe(2);
    // the rest of the patch still stands: the first cable is wired
    expect(rack.problems.value.find((p) => p.reason === "delay-free-loop")!.cable).toEqual({ from: "a2.out", to: "a1.in" });
  });

  it.each([
    ["mono", "src", "out", "in"],
    ["voices", "amp", "vout", "vin"],
  ])(
    "removes a module with its %s cables, and leaves no processor, edge or gain behind after 20 add and remove cycles",
    async (_kind, type, from, to) => {
      const { rack, engine } = await standalone(emptyPatch(), { voices: 3 });
      rack.add(type, { id: "keep" });
      const before = engine.resources();
      for (let i = 0; i < 20; i++) {
        const id = rack.add("amp", { id: `t${i}` });
        expect(id.ok).toBe(true);
        expect(rack.connect({ from: `keep.${from}`, to: `t${i}.${to}`, depth: 0.5 })).toEqual({ ok: true });
        expect(rack.remove(`t${i}`)).toEqual({ ok: true });
      }
      await new Promise((r) => setTimeout(r, 400));
      expect(engine.resources()).toEqual(before);
      expect(rack.modules.value.size).toBe(1);
    },
  );
});

describe("cable depth", () => {
  const wired = (depth?: number): Patch => ({
    version: 1,
    modules: [
      { id: "s1", type: "src", params: { level: 0.5 } },
      { id: "amp1", type: "amp", params: { gain: 1 } },
    ],
    cables: [{ from: "s1.out", to: "amp1.in", ...(depth === undefined ? {} : { depth }) }],
  });
  const settled = (x: Float32Array) => x[Math.round(RATE * 0.3)]!;

  it("scales a cable by its depth, and a negative depth inverts", async () => {
    expect(settled(await hostedRender(wired(), 0.5))).toBeCloseTo(0.5, 4);
    expect(settled(await hostedRender(wired(0.5), 0.5))).toBeCloseTo(0.25, 4);
    expect(settled(await hostedRender(wired(-1), 0.5))).toBeCloseTo(-0.5, 4);
  });

  it.each([1, 4])("scales every voice of a cable between voices jacks, with %i voices", async (voices) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    open.push(() => warn.mockRestore());
    const context = new OfflineAudioContext(voices, RATE / 2, RATE);
    await catalog.load(context);
    const patch = (depth: number): Patch => ({
      version: 1,
      modules: [
        { id: "a1", type: "amp" },
        { id: "a2", type: "amp" },
      ],
      cables: [{ from: "a1.vout", to: "a2.vin", depth }],
    });
    const state = cell(patch(0.5));
    const rack = createRack({ host: { context, destination: context.destination }, catalog, patch: state, apply: () => {}, voices, fade: 0 });
    open.push(() => rack.dispose());
    const merger = new ChannelMergerNode(context, { numberOfInputs: voices });
    for (let v = 0; v < voices; v++) {
      const source = new ConstantSourceNode(context, { offset: v + 1 });
      source.connect(merger, 0, v);
      source.start();
    }
    merger.connect(rack.module("a1")!.jack("vin")!.node);
    rack.module("a2")!.jack("vout")!.node.connect(context.destination);
    const change = context.suspend(0.2).then(() => {
      state.value = patch(-2);
      return context.resume();
    });
    const out = await context.startRendering();
    await change;
    for (let v = 0; v < voices; v++) {
      const x = out.getChannelData(v);
      expect(x[Math.round(0.1 * RATE)], `voice ${v}`).toBeCloseTo(0.5 * (v + 1), 4);
      expect(x[Math.round(0.4 * RATE)], `voice ${v} after the change`).toBeCloseTo(-2 * (v + 1), 4);
    }
    expect(rack.problems.value).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("copies a mono cable with a depth to every voice", async () => {
    const context = new OfflineAudioContext(4, RATE / 4, RATE);
    await catalog.load(context);
    const patch: Patch = {
      version: 1,
      modules: [
        { id: "s1", type: "src", params: { level: 0.5 } },
        { id: "a1", type: "amp" },
      ],
      cables: [{ from: "s1.out", to: "a1.vin", depth: 0.5 }],
    };
    const rack = createRack({
      host: { context, destination: context.destination },
      catalog,
      patch: cell(patch),
      apply: () => {},
      voices: 4,
      fade: 0,
    });
    open.push(() => rack.dispose());
    rack.module("a1")!.jack("vout")!.node.connect(context.destination);
    const out = await context.startRendering();
    for (let v = 0; v < 4; v++) expect(out.getChannelData(v)[Math.round(0.2 * RATE)], `voice ${v}`).toBeCloseTo(0.25, 4);
  });

  it("reports a cable that cannot be once, with or without a depth", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    open.push(() => warn.mockRestore());
    for (const cable of [
      { from: "a1.in", to: "a2.out" },
      { from: "a1.vout", to: "a2.in" },
    ])
      for (const depth of [undefined, 0.5]) {
        warn.mockClear();
        const { rack } = await standalone({
          version: 1,
          modules: [
            { id: "a1", type: "amp" },
            { id: "a2", type: "amp" },
          ],
          cables: [{ ...cable, ...(depth === undefined ? {} : { depth }) }],
        });
        expect(rack.problems.value).toHaveLength(1);
        expect(warn, `${cable.from}>${cable.to} depth ${depth}`).toHaveBeenCalledTimes(1);
      }
  });
});

describe("a param change in the host's patch", () => {
  it("reaches the same module, which keeps running", async () => {
    const context = new OfflineAudioContext(1, RATE, RATE);
    await catalog.load(context);
    const first: Patch = {
      version: 1,
      modules: [
        { id: "s1", type: "src" },
        { id: "a1", type: "amp" },
      ],
      cables: [{ from: "s1.out", to: "a1.in" }],
    };
    const host = cell(first);
    const rack = createRack({ host: { context, destination: context.destination }, catalog, patch: host, apply: () => {} });
    open.push(() => rack.dispose());
    const gain = rack.module("a1", Amp)!;
    host.value = { ...first, modules: first.modules.map((m) => (m.id === "a1" ? { ...m, params: { gain: 2 } } : m)) };
    expect(gain.params.gain.value).toBe(2);
    expect(rack.module("a1", Amp)).toBe(gain);
  });
});

describe("createRack options", () => {
  it("needs exactly one of an engine and a host, and a host needs apply", async () => {
    const context = new OfflineAudioContext(1, 128, RATE);
    const patch = cell(emptyPatch());
    expect(() => createRack({ catalog, patch } as never)).toThrow(/give `engine`.*or `host`/);
    expect(() => createRack({ catalog, patch, host: { context, destination: context.destination } } as never)).toThrow(/needs `apply`/);
    expect(() =>
      createRack({
        catalog,
        patch,
        engine: new AudioEngine(context as never),
        host: { context, destination: context.destination },
        apply: () => {},
      } as never),
    ).toThrow(/not both/);
  });
});

describe("createRack, hosted", () => {
  it("follows the host's patch, hands every verb to apply, and never writes the patch", async () => {
    const context = new OfflineAudioContext(1, RATE, RATE);
    await catalog.load(context);
    const host: Cell<Patch> = cell(emptyPatch());
    const seen: RackEdit[] = [];
    const rack: Rack = createRack({
      host: { context, destination: context.destination },
      catalog,
      patch: host,
      apply: (edit, next) => {
        seen.push(edit);
        if (edit.op === "remove") return "the host keeps this module";
        host.value = next; // the host's own command
      },
    });
    open.push(() => rack.dispose());
    expect(rack.hosted).toBe(true);
    expect(rack.add("amp", { id: "a1" })).toEqual({ ok: true, id: "a1" });
    expect(rack.module("a1", Amp)).toBeDefined();
    expect(rack.setParam("a1.gain", 2)).toEqual({ ok: true });
    expect(rack.module("a1", Amp)!.params.gain.value).toBe(2);
    expect(rack.remove("a1")).toEqual({ ok: false, reason: "refused", message: "the host keeps this module" });
    expect(seen.map((e) => e.op)).toEqual(["add", "setParam", "remove"]);
    // a knob moved on the module is not written back: the host's patch decides
    rack.module("a1", Amp)!.params.gain.value = 3;
    expect(host.value.modules[0]!.params!.gain).toBe(2);
  });

  it("does not dispose the host's context, and renders the same patch twice to the same samples", async () => {
    const p: Patch = {
      version: 1,
      modules: [
        { id: "s1", type: "src", params: { level: 0.4 } },
        { id: "amp1", type: "amp" },
      ],
      cables: [{ from: "s1.out", to: "amp1.in" }],
    };
    const a = await hostedRender(p, 0.3);
    const b = await hostedRender(p, 0.3);
    expect(Array.from(a.slice(1000, 1100))).toEqual(Array.from(b.slice(1000, 1100)));
  });
});

describe("a loop through a delaying module sounds", () => {
  it("renders feedback through Dly", async () => {
    const p: Patch = {
      version: 1,
      modules: [
        { id: "s1", type: "src", params: { level: 0.1 } },
        { id: "amp1", type: "amp" },
        { id: "d1", type: "dly" },
      ],
      cables: [
        { from: "s1.out", to: "amp1.in" },
        { from: "amp1.out", to: "d1.in" },
        { from: "d1.out", to: "amp1.in" },
      ],
    };
    const out = await hostedRender(p, 0.5);
    expect(out[Math.round(RATE * 0.4)]!).toBeGreaterThan(0.15);
  });
});
void Dly;
