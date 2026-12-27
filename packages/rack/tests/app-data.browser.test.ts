import { afterEach, describe, expect, it } from "vitest";
import { AudioEngine, cell, type Cell } from "@audiorective/core";
import { checkPatch, createRack, rackEdits, validatePatch, type Patch, type RackEdit } from "../src";
import { rackTools } from "../src/mcp";
import { catalog } from "./fixtures";

// every context is closed before the page goes: Chromium can stall for good when a page is removed while its audio still runs
const open: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (open.length) await open.pop()!();
});

// the data an editor keeps with a patch: a title, a colour per cable, a nickname per module
const written: Patch = {
  version: 1,
  app: { title: "Bass line", view: { zoom: 1.5, scroll: [0, 120] }, tags: ["demo"], note: null },
  modules: [
    { id: "src1", type: "src", params: { level: 0.5 }, app: { nickname: "Osc", hue: 30 } },
    { id: "amp1", type: "amp", app: { nickname: "Out" } },
  ],
  cables: [{ from: "src1.out", to: "amp1.in", depth: 0.5, app: { color: "#e8a33d" } }],
};

async function standalone(initial: Patch) {
  const context = new AudioContext();
  await catalog.load(context);
  const engine = new AudioEngine(context);
  const patch = cell<Patch>(initial);
  const rack = createRack({ engine, catalog, patch, fade: 0.01 });
  open.push(() => {
    rack.dispose();
    engine.dispose();
    return context.close();
  });
  return { rack, patch, engine };
}

describe("app data on a patch", () => {
  it("validatePatch keeps it, as a copy, at the patch, each module and each cable", () => {
    const r = validatePatch(written);
    if (!r.ok) throw new Error(r.problems[0]!.message);
    expect(r.patch).toEqual(written);
    expect(r.patch.app).not.toBe(written.app);
    expect(r.patch.modules[0]!.app).not.toBe(written.modules[0]!.app);
    expect(r.patch.cables[0]!.app).not.toBe(written.cables[0]!.app);
    // it survives JSON, which is what a file or a DAW song does with it
    expect(validatePatch(JSON.parse(JSON.stringify(r.patch)))).toEqual({ ok: true, patch: written });
    expect(checkPatch(written, catalog)).toEqual([]);
  });

  it("keeps a key called __proto__ as data", () => {
    const raw = JSON.parse('{"version":1,"modules":[],"cables":[],"app":{"__proto__":{"x":1},"y":2}}');
    const r = validatePatch(raw);
    if (!r.ok) throw new Error(r.problems[0]!.message);
    expect(Object.keys(r.patch.app!)).toEqual(["__proto__", "y"]);
    expect(({} as { x?: number }).x).toBeUndefined();
  });

  it("refuses what is not plain JSON, naming where", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const bad = (app: unknown, where: "patch" | "module" | "cable" = "patch") => {
      const raw = {
        version: 1,
        ...(where === "patch" ? { app } : {}),
        modules: [{ id: "a", type: "amp", ...(where === "module" ? { app } : {}) }],
        cables: where === "cable" ? [{ from: "a.out", to: "a.in", app }] : [],
      };
      const r = validatePatch(raw);
      return r.ok ? "ok" : r.problems.map((p) => p.message).join(" | ");
    };
    expect(bad({ f: () => 1 })).toBe("app.f is a function; app data is plain JSON.");
    expect(bad({ u: undefined })).toBe("app.u is undefined; app data is plain JSON.");
    expect(bad({ n: NaN })).toBe("app.n is NaN, which JSON cannot hold.");
    expect(bad({ d: new Date() })).toBe("app.d is not a plain object; app data is plain JSON.");
    expect(bad({ list: [1, { ok: true }, Infinity] })).toBe("app.list[2] is Infinity, which JSON cannot hold.");
    expect(bad(cycle)).toContain("nested more than 32 levels deep (or loops back on itself)");
    expect(bad([1, 2])).toBe('app must be a plain JSON object such as { color: "#e8a33d" }; found an array.');
    expect(bad("red", "module")).toBe('Module "a": modules[0].app must be a plain JSON object such as { color: "#e8a33d" }; found string.');
    expect(bad({ c: 1n }, "cable")).toBe("cables[0].app.c is a bigint; app data is plain JSON.");
  });

  it("stays in the patch of a standalone rack through every verb and a knob moved on a module", async () => {
    const { rack, patch } = await standalone(written);
    expect(rack.problems.value).toEqual([]);
    expect(patch.value).toEqual(written);
    rack.module("src1")!.params.level.value = 0.25; // a knob: written back into the patch
    expect(patch.value.modules[0]!.params!.level).toBe(0.25);
    expect(rack.setParam("amp1.gain", 2)).toEqual({ ok: true });
    expect(rack.move("amp1", 10, 20)).toEqual({ ok: true });
    expect(rack.add("amp", { id: "amp2", app: { nickname: "Aux" } })).toEqual({ ok: true, id: "amp2" });
    expect(rack.connect({ from: "src1.out", to: "amp2.in", app: { color: "#4d8fcf" } })).toEqual({ ok: true });
    expect(rack.disconnect({ from: "src1.out", to: "amp1.in" })).toEqual({ ok: true });
    rack.rebuild();
    const now = patch.value;
    expect(now.app).toEqual(written.app);
    expect(now.modules.map((m) => [m.id, m.app])).toEqual([
      ["src1", { nickname: "Osc", hue: 30 }],
      ["amp1", { nickname: "Out" }],
      ["amp2", { nickname: "Aux" }],
    ]);
    expect(now.cables).toEqual([{ from: "src1.out", to: "amp2.in", app: { color: "#4d8fcf" } }]);
    expect(rack.remove("amp1")).toEqual({ ok: true });
    expect(patch.value.app).toEqual(written.app);
    expect(patch.value.modules.map((m) => m.app)).toEqual([{ nickname: "Osc", hue: 30 }, { nickname: "Aux" }]);
  });

  it("is set, replaced and removed with setApp, and a refused edit leaves the patch alone", async () => {
    const { rack, patch } = await standalone(written);
    expect(rack.setApp({ cable: { from: "src1.out", to: "amp1.in" } }, { color: "#ffffff" })).toEqual({ ok: true });
    expect(patch.value.cables[0]).toEqual({ from: "src1.out", to: "amp1.in", depth: 0.5, app: { color: "#ffffff" } });
    expect(rack.setApp({ module: "amp1" }, undefined)).toEqual({ ok: true });
    expect("app" in patch.value.modules[1]!).toBe(false);
    expect(rack.setApp({ patch: true }, { title: "New" })).toEqual({ ok: true });
    expect(patch.value.app).toEqual({ title: "New" });
    const before = patch.value;
    expect(rack.setApp({ module: "nope" }, {})).toMatchObject({ ok: false, reason: "unknown-module" });
    expect(rack.setApp({ cable: { from: "src1.out", to: "amp1.out" } }, {})).toMatchObject({ ok: false, reason: "unknown-cable" });
    expect(rack.setApp({ patch: true }, { f: () => 1 } as never)).toMatchObject({ ok: false, reason: "range" });
    expect(patch.value).toBe(before);
  });

  it("goes through rackEdits as pure functions and through the edit a hosted rack hands its host", async () => {
    const edits = rackEdits(catalog);
    const added = edits.add(written, "amp", { id: "amp2", app: { nickname: "Aux" } });
    if (!added.ok) throw new Error(added.message);
    expect(added.edit).toEqual({ op: "add", id: "amp2", type: "amp", params: { gain: 1, mode: "linear", on: true }, app: { nickname: "Aux" } });
    const connected = edits.connect(added.patch, { from: "src1.out", to: "amp2.in", app: { color: "red" } });
    if (!connected.ok) throw new Error(connected.message);
    expect(connected.patch.cables.at(-1)).toEqual({ from: "src1.out", to: "amp2.in", app: { color: "red" } });
    const moved = edits.move(connected.patch, "amp2", 5, 6);
    const param = edits.setParam(connected.patch, "src1.level", 0.1);
    if (!moved.ok || !param.ok) throw new Error("edit refused");
    expect(moved.patch.cables).toEqual(connected.patch.cables);
    expect(param.patch.modules[0]!.app).toEqual({ nickname: "Osc", hue: 30 });
    expect(edits.disconnect(connected.patch, { from: "src1.out", to: "amp1.in" })).toMatchObject({ ok: true });
    expect(edits.setApp(written, { module: "src1" }, { nickname: "Renamed" })).toMatchObject({
      ok: true,
      edit: { op: "setApp", target: { module: "src1" }, app: { nickname: "Renamed" } },
    });

    // a hosted rack hands the edit and the patch it would make to the host, which owns it
    const context = new OfflineAudioContext(1, 128, 48000);
    await catalog.load(context);
    const hosted = cell<Patch>(written);
    const seen: Array<{ edit: RackEdit; next: Patch }> = [];
    const rack = createRack({
      catalog,
      host: { context, destination: context.destination },
      patch: hosted,
      apply: (edit, next) => {
        seen.push({ edit, next });
        hosted.value = next;
      },
    });
    open.push(() => rack.dispose());
    rack.setApp({ patch: true }, { title: "Host" });
    rack.connect({ from: "src1.out", to: "amp1.vin", app: { color: "blue" } });
    expect(seen.map((s) => s.edit.op)).toEqual(["setApp", "connect"]);
    expect(hosted.value.app).toEqual({ title: "Host" });
    expect(hosted.value.cables.at(-1)!.app).toEqual({ color: "blue" });
    expect(hosted.value.modules).toEqual(written.modules);
  });

  it("is passed through read_patch, uninterpreted, at the patch, its modules and its cables", async () => {
    const context = new AudioContext();
    await catalog.load(context);
    const engine = new AudioEngine(context);
    const patch: Cell<Patch> = cell(written);
    const rack = createRack({ engine, catalog, patch });
    open.push(() => {
      rack.dispose();
      engine.dispose();
      return context.close();
    });
    const read = rackTools(rack).find((t) => t.name === "read_patch")!;
    const view = (await read.call({})).data as { app?: unknown; modules: Array<{ id: string; app?: unknown }>; cables: Array<{ app?: unknown }> };
    expect(view.app).toEqual(written.app);
    expect(view.modules.map((m) => m.app)).toEqual([{ nickname: "Osc", hue: 30 }, { nickname: "Out" }]);
    expect(view.cables.map((c) => c.app)).toEqual([{ color: "#e8a33d" }]);
    const added = rackTools(rack).find((t) => t.name === "add_module")!;
    await added.call({ type: "amp" });
    expect(patch.value.app).toEqual(written.app); // an agent's edit keeps what the app wrote
  });
});
