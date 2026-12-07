import { describe, expect, it } from "vitest";
import { cell } from "@audiorective/core";
import { createRack, emptyPatch, layoutPatch, rackEdits, validatePatch, type Patch } from "../src";
import { Amp, catalog, Src } from "./fixtures";

const patch: Patch = {
  version: 1,
  modules: [
    { id: "src", type: "src" },
    { id: "amp", type: "amp" },
    { id: "amp2", type: "amp" },
  ],
  cables: [
    { from: "src.out", to: "amp.in" },
    { from: "amp.out", to: "amp2.in" },
  ],
};

describe("patch layout", () => {
  it("is optional, validated, and drops places of modules the patch lacks", () => {
    expect(validatePatch(patch)).toEqual({ ok: true, patch });
    const ok = validatePatch({ ...patch, layout: { src: { x: 4, y: 8 }, ghost: { x: 1, y: 1 } } });
    expect(ok).toEqual({ ok: true, patch: { ...patch, layout: { src: { x: 4, y: 8 } } } });
    const bad = validatePatch({ ...patch, layout: { src: { x: "4", y: 8 }, amp: [1, 2] } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems.map((p) => p.module)).toEqual(["src", "amp"]);
    expect(validatePatch({ ...patch, layout: 3 }).ok).toBe(false);
  });

  it("moves a module as an edit, puts an added one where it is told, and forgets a removed one's place", () => {
    const edits = rackEdits(catalog);
    const moved = edits.move(patch, "amp", 300, 40);
    expect(moved).toMatchObject({ ok: true, edit: { op: "move", id: "amp", x: 300, y: 40 }, patch: { layout: { amp: { x: 300, y: 40 } } } });
    expect(edits.move(patch, "nope", 1, 1)).toMatchObject({ ok: false, reason: "unknown-module" });
    expect(edits.move(patch, "amp", NaN, 1)).toMatchObject({ ok: false, reason: "range" });
    const added = edits.add(emptyPatch(), "src", { x: 10, y: 20 });
    expect(added).toMatchObject({ ok: true, patch: { layout: { src1: { x: 10, y: 20 } } } });
    const withPlace = moved as Extract<typeof moved, { ok: true }>;
    const removed = edits.remove(withPlace.patch, "amp");
    expect(removed).toMatchObject({ ok: true, patch: { layout: {} } });
  });

  it("a hosted rack hands a move to its host, and a move changes no module", async () => {
    const context = new OfflineAudioContext(1, 128, 48000);
    await catalog.load(context);
    const seen: unknown[] = [];
    const host = cell<Patch>(patch);
    const rack = createRack({
      host: { context, destination: context.destination },
      catalog,
      patch: host,
      apply: (edit, next) => {
        seen.push(edit);
        host.value = next;
      },
    });
    const before = rack.module("amp", Amp);
    expect(rack.move("amp", 5, 6)).toEqual({ ok: true });
    expect(seen).toEqual([{ op: "move", id: "amp", x: 5, y: 6 }]);
    expect(rack.module("amp", Amp)).toBe(before);
    expect(rack.module("src", Src)).toBeDefined();
    rack.dispose();
  });

  it("layoutPatch keeps stated places and puts the others in columns by signal flow, the same way every time", () => {
    const placed = layoutPatch({ ...patch, layout: { amp: { x: 500, y: 7 } } }, catalog);
    expect(placed.amp).toEqual({ x: 500, y: 7 });
    expect(placed.src.x).toBeLessThan(placed.amp2.x);
    expect(placed.src).toEqual({ x: 12, y: 12 });
    expect(layoutPatch(patch, catalog)).toEqual(layoutPatch(patch, catalog));
    const auto = layoutPatch(patch, catalog);
    expect(auto.src.x).toBeLessThan(auto.amp.x);
    expect(auto.amp.x).toBeLessThan(auto.amp2.x);
  });
});
