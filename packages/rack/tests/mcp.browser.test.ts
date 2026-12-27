import { afterEach, describe, expect, it } from "vitest";
import { AudioEngine, cell } from "@audiorective/core";
import { createRack, emptyPatch, type Patch } from "../src";
import { rackTools } from "../src/mcp";
import { catalog } from "./fixtures";

// every context is closed before the page goes: Chromium can stall for good when a page is removed while its audio still runs
const open: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (open.length) await open.pop()!();
});

async function setup(options: Parameters<typeof rackTools>[1] = {}, initial: Patch = emptyPatch()) {
  const context = new AudioContext();
  await catalog.load(context);
  const engine = new AudioEngine(context);
  const patch = cell<Patch>(initial);
  const rack = createRack({ engine, catalog, patch, output: "amp" });
  open.push(() => {
    rack.dispose();
    engine.dispose();
    return context.close();
  });
  const tools = rackTools(rack, options);
  const call = async (name: string, args?: unknown) => tools.find((t) => t.name === name)!.call(args);
  return { rack, patch, tools, call };
}

describe("rackTools", () => {
  it("lists seven tools, and only the two readers when read-only", async () => {
    const { tools } = await setup();
    expect(tools.map((t) => t.name)).toEqual([
      "list_module_types",
      "read_patch",
      "add_module",
      "remove_module",
      "connect",
      "disconnect",
      "set_param",
    ]);
    expect((await setup({ readOnly: true })).tools.map((t) => t.name)).toEqual(["list_module_types", "read_patch"]);
    expect((await setup({ prefix: "rack_" })).tools[0]!.name).toBe("rack_list_module_types");
  });

  it("describes every type from its description: params with range and unit, jacks with signal, voices and depth, delaying paths", async () => {
    const { call } = await setup({ notes: "Pitch is 1 per octave." });
    const r = await call("list_module_types");
    expect(r.content).toContain("Pitch is 1 per octave.");
    const types = r.data as Array<{
      type: string;
      params: Record<string, { max: number }>;
      jacks: Record<string, { voices?: boolean; moves?: string; depth?: unknown }>;
      paths: Array<{ delays: boolean }>;
    }>;
    const amp = types.find((t) => t.type === "amp")!;
    expect(amp.params.gain!.max).toBe(4);
    expect(amp.jacks.vin!.voices).toBe(true);
    expect(amp.jacks.cv).toMatchObject({ moves: "gain" });
    expect(types.find((t) => t.type === "dly")!.paths[0]!.delays).toBe(true);
  });

  it("builds a patch, reads it back with a hint for what is not heard, and edits params", async () => {
    const { call, patch } = await setup();
    expect((await call("add_module", { type: "src" })).content).toContain("Added src as src1");
    expect((await call("add_module", { type: "amp", id: "a1", params: { gain: 2 } })).isError).toBeUndefined();
    expect((await call("connect", { from: "src1.out", to: "a1.in", depth: 0.5 })).isError).toBeUndefined();
    expect(patch.value.cables).toEqual([{ from: "src1.out", to: "a1.in", depth: 0.5 }]);
    expect((await call("set_param", { param: "a1.gain", value: 3 })).isError).toBeUndefined();
    const read = (await call("read_patch")).data as { modules: Array<{ id: string; params: Record<string, unknown> }>; hints: string[] };
    expect(read.modules.find((m) => m.id === "a1")!.params.gain).toBe(3);
    expect(read.hints).toEqual([]);
    await call("remove_module", { id: "a1" });
    expect(((await call("read_patch")).data as { hints: string[] }).hints[0]).toContain("There is no amp module");
    expect(((await call("read_patch")).data as { hints: string[] }).hints.length).toBe(1);
  });

  it("refuses with the reason and the way out", async () => {
    const { call } = await setup();
    await call("add_module", { type: "amp", id: "a1" });
    await call("add_module", { type: "amp", id: "a2" });
    await call("connect", { from: "a1.out", to: "a2.in" });
    const loop = await call("connect", { from: "a2.out", to: "a1.in" });
    expect(loop.isError).toBe(true);
    expect(loop.content).toContain("a2 > a1 > a2");
    expect(loop.data).toMatchObject({ reason: "delay-free-loop", modules: ["a2", "a1"] });
    expect((await call("set_param", { param: "a1.gain", value: 99 })).content).toContain("from 0 to 4");
    expect((await call("add_module", { type: "ghost" })).content).toContain("src, amp, dly");
    expect((await call("connect", { from: "a1.out" })).content).toContain("`to` must be");
    expect((await call("disconnect", { from: "a1.out", to: "a2.cv" })).content).toContain("There is no cable");
    expect((await call("remove_module", { id: "zz" })).content).toContain("There is no module");
  });

  it("lets an app add to read_patch", async () => {
    const { call } = await setup({ decorate: () => ({ file: { saved: false }, hints: ["save it"] }) });
    const r = (await call("read_patch")).data as { file: unknown; hints: string[] };
    expect(r.file).toEqual({ saved: false });
    expect(r.hints).toContain("save it");
  });
});
