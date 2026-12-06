import { describe, expect, it } from "vitest";
import { checkCable, checkPatch, emptyPatch, rackEdits, validatePatch, type Patch } from "../src";
import { catalog } from "./fixtures";

const base = (): Patch => ({
  version: 1,
  modules: [
    { id: "s1", type: "src" },
    { id: "a1", type: "amp" },
    { id: "a2", type: "amp" },
    { id: "d1", type: "dly" },
  ],
  cables: [],
});

describe("validatePatch", () => {
  it("returns a clean copy of a well-formed patch", () => {
    const r = validatePatch({
      version: 1,
      modules: [{ id: "s1", type: "src", params: { level: 0.2 } }],
      cables: [{ from: "s1.out", to: "a1.in", depth: -0.5 }],
    });
    expect(r.ok && r.patch.cables[0]).toEqual({ from: "s1.out", to: "a1.in", depth: -0.5 });
  });

  it("names every shape problem and where it is", () => {
    const r = validatePatch({
      version: 2,
      modules: [{ id: "a.b", type: "amp" }, { id: "x" }, { id: "y", type: "amp", params: { gain: NaN } }, { id: "y", type: "amp" }],
      cables: [
        { from: "nodot", to: "a1.in" },
        { from: "s1.out", to: "a1.in", depth: "loud" },
      ],
    });
    expect(r.ok).toBe(false);
    const text = !r.ok ? r.problems.map((p) => p.message).join("\n") : "";
    expect(text).toContain("version 2, newer");
    expect(text).toContain("modules[0].id");
    expect(text).toContain('Module "x" needs a `type`');
    expect(text).toContain('param "gain" must be a finite number');
    expect(text).toContain('Two modules have the id "y"');
    expect(text).toContain("cables[0].from");
    expect(text).toContain("cables[1].depth");
  });

  it("refuses what is not an object", () => {
    expect(validatePatch(null).ok).toBe(false);
    expect(validatePatch({ version: 1, modules: {}, cables: 3 }).ok).toBe(false);
  });
});

describe("checkCable", () => {
  it("refuses a missing module, a missing jack and the wrong direction, each with the way out", () => {
    const p = base();
    expect(checkCable(p, catalog, { from: "zz.out", to: "a1.in" })).toMatchObject({ ok: false, reason: "unknown-module" });
    expect(checkCable(p, catalog, { from: "s1.nope", to: "a1.in" })).toMatchObject({ ok: false, reason: "unknown-jack" });
    const wrong = checkCable(p, catalog, { from: "a1.in", to: "a2.in" });
    expect(wrong).toMatchObject({ ok: false, reason: "direction" });
    expect(!wrong.ok && wrong.message).toContain("Outputs of a1: out (out), vout (out)");
    expect(checkCable(p, catalog, { from: "s1.out", to: "a1.out" })).toMatchObject({ ok: false, reason: "direction" });
  });

  it("refuses a duplicate cable and a voices output into a single-signal input", () => {
    const p = { ...base(), cables: [{ from: "s1.out" as const, to: "a1.in" as const }] };
    expect(checkCable(p, catalog, { from: "s1.out", to: "a1.in" })).toMatchObject({ ok: false, reason: "duplicate" });
    expect(checkCable(p, catalog, { from: "a1.vout", to: "a2.in" })).toMatchObject({ ok: false, reason: "voices" });
    expect(checkCable(p, catalog, { from: "a1.vout", to: "a2.vin" }).ok).toBe(true);
  });

  it("refuses a delay-free loop and names the modules in order, but lets a loop through a delaying module path be", () => {
    const p: Patch = { ...base(), cables: [{ from: "a1.out", to: "a2.in" }] };
    const loop = checkCable(p, catalog, { from: "a2.out", to: "a1.in" });
    expect(loop).toMatchObject({ ok: false, reason: "delay-free-loop", modules: ["a2", "a1"] });
    expect(!loop.ok && loop.message).toContain("a2 > a1 > a2");
    const withDelay: Patch = {
      ...base(),
      cables: [
        { from: "a1.out", to: "d1.in" },
        { from: "d1.out", to: "a2.in" },
      ],
    };
    expect(checkCable(withDelay, catalog, { from: "a2.out", to: "a1.in" }).ok).toBe(true);
  });

  it("leaves out the cable being moved", () => {
    const p: Patch = {
      ...base(),
      cables: [
        { from: "a1.out", to: "a2.in" },
        { from: "a2.out", to: "a1.cv" },
      ].slice(0, 1),
    };
    expect(checkCable(p, catalog, { from: "a1.out", to: "a2.in" }, { from: "a1.out", to: "a2.in" }).ok).toBe(true);
  });
});

describe("checkPatch", () => {
  it("is empty for a patch that can be built", () => {
    const p: Patch = {
      ...base(),
      cables: [{ from: "s1.out", to: "a1.in", depth: 0.5 }],
      modules: base().modules.map((m) => (m.id === "a1" ? { ...m, params: { gain: 2, mode: "soft", on: false } } : m)),
    };
    expect(checkPatch(p, catalog)).toEqual([]);
    expect(checkPatch(emptyPatch(), catalog)).toEqual([]);
  });

  it("names unknown types, unknown params, values out of range and the cable that closes a loop", () => {
    const p: Patch = {
      version: 1,
      modules: [
        { id: "a1", type: "amp", params: { gain: 9, mode: "hard", nope: 1 } },
        { id: "a2", type: "amp" },
        { id: "q", type: "ghost" },
      ],
      cables: [
        { from: "a1.out", to: "a2.in" },
        { from: "a2.out", to: "a1.in" },
        { from: "a1.out", to: "q.in" },
      ],
    };
    const problems = checkPatch(p, catalog);
    expect(problems.map((x) => `${x.reason}:${x.module ?? ""}${x.param ? "." + x.param : ""}`)).toEqual([
      "range:a1.gain",
      "range:a1.mode",
      "unknown-param:a1.nope",
      "unknown-type:q",
      "delay-free-loop:",
      "unknown-type:",
    ]);
    expect(problems.find((x) => x.reason === "delay-free-loop")?.cable).toEqual({ from: "a2.out", to: "a1.in" });
  });
});

describe("rackEdits", () => {
  const edits = rackEdits(catalog);

  it("adds a module under a free id with its params stated in full, and changes nothing in the patch it was given", () => {
    const p = base();
    const r = edits.add(p, "amp", { params: { gain: 2 } });
    expect(r).toMatchObject({ ok: true, id: "amp1" });
    expect(r.ok && r.patch.modules.find((m) => m.id === "amp1")?.params).toEqual({ gain: 2, mode: "linear", on: true });
    expect(p.modules).toHaveLength(4);
    expect(edits.add(p, "amp", { id: "a1" })).toMatchObject({ ok: false, reason: "duplicate" });
    expect(edits.add(p, "amp", { id: "a.1" })).toMatchObject({ ok: false, reason: "id" });
    expect(edits.add(p, "ghost")).toMatchObject({ ok: false, reason: "unknown-type" });
    expect(edits.add(p, "amp", { params: { gain: 99 } })).toMatchObject({ ok: false, reason: "range" });
    expect(edits.add(p, "amp", { params: { nope: 1 } })).toMatchObject({ ok: false, reason: "unknown-param" });
  });

  it("names a module added without an id by the caller's own scheme", () => {
    const named = rackEdits(catalog, { newId: (_, patch) => `m${patch.modules.length + 1}` });
    const r = named.add(base(), "amp");
    expect(r).toMatchObject({ ok: true, id: "m5" });
    expect(named.add(base(), "amp", { id: "mine" })).toMatchObject({ ok: true, id: "mine" });
  });

  it("removes a module with its cables, and says which", () => {
    const p: Patch = {
      ...base(),
      cables: [
        { from: "s1.out", to: "a1.in" },
        { from: "a1.out", to: "a2.in" },
      ],
    };
    const r = edits.remove(p, "a1");
    expect(r.ok && r.patch.cables).toEqual([]);
    expect(r.ok && r.edit).toMatchObject({ op: "remove", id: "a1", cables: p.cables });
    expect(edits.remove(p, "zz")).toMatchObject({ ok: false, reason: "unknown-module" });
  });

  it("connects with a depth, disconnects by from and to, and sets params inside their range", () => {
    const c = edits.connect(base(), { from: "s1.out", to: "a1.cv", depth: -0.25 });
    expect(c.ok && c.patch.cables).toEqual([{ from: "s1.out", to: "a1.cv", depth: -0.25 }]);
    const gone = c.ok ? edits.disconnect(c.patch, { from: "s1.out", to: "a1.cv" }) : c;
    expect(gone.ok && gone.patch.cables).toEqual([]);
    expect(edits.disconnect(base(), { from: "s1.out", to: "a1.cv" })).toMatchObject({ ok: false, reason: "unknown-cable" });
    const s = edits.setParam(base(), "a1.gain", 3);
    expect(s.ok && s.patch.modules.find((m) => m.id === "a1")?.params).toEqual({ gain: 3 });
    expect(edits.setParam(base(), "a1.gain", 5)).toMatchObject({ ok: false, reason: "range" });
    expect(edits.setParam(base(), "a1.mode", "hard")).toMatchObject({ ok: false, reason: "range" });
    expect(edits.setParam(base(), "a1.nope", 1)).toMatchObject({ ok: false, reason: "unknown-param" });
    expect(edits.setParam(base(), "zz.gain", 1)).toMatchObject({ ok: false, reason: "unknown-module" });
  });
});
