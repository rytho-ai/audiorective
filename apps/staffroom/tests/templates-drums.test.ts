/** The rock band template gains a drum part; every other template is as it was. */
import { describe, expect, it } from "vitest";
import { midiClip, readParts } from "../src/binding";
import { DRUM_PATTERNS, layoutDrumStaff, parseDrumPattern } from "@audiorective/score";
import { measureMapOf } from "../src/binding";
import { TEMPLATES, createScore } from "../src/templates";

const shape = (id: string) => {
  const { project } = createScore(id);
  return readParts(project).map((p) => [p.instrument, midiClip(project, p.clipId)!.midi.notes.value.length]);
};

describe("the rock band's drum part", () => {
  const { project } = createScore("rock");
  const parts = readParts(project);
  const drums = parts.find((p) => p.instrument === "drums")!;
  const hits = midiClip(project, drums.clipId)!.midi.notes.value;
  const kit = layoutDrumStaff(
    hits.map((n) => ({ id: n.id, pitch: n.pitch, start: n.start, duration: n.duration })),
    measureMapOf(project),
  );

  it("sits under the guitar and the bass, as the fourth part, on its own track", () => {
    expect(parts.map((p) => p.instrument)).toEqual(["electric", "drive", "bassguitar", "drums"]);
    expect(project.tracks.find((t) => t.id === drums.trackId)?.name).toBe("鼓組");
  });

  it("plays the rock groove in bars 2 to 7", () => {
    const groove = parseDrumPattern(DRUM_PATTERNS.rock)
      .notes.map((n) => [n.pitch, n.start])
      .sort();
    for (let bar = 1; bar <= 6; bar++) {
      const here = hits
        .filter((n) => n.start >= bar * 4 && n.start < bar * 4 + 4)
        .map((n) => [n.pitch, n.start - bar * 4])
        .sort();
      expect(here, `bar ${bar + 1}`).toEqual(groove);
    }
  });

  it("opens with a crash on the first downbeat instead of the hi-hat, and ends on a tom fill in bar 8", () => {
    const first = kit.measures[0];
    expect(first.up[0].keys.map((k) => k.pieceId)).toEqual(["cr"]);
    expect(first.down[0].keys.map((k) => k.pieceId)).toEqual(["bd"]);
    const last = kit.measures[7].up;
    expect(last.slice(-8).map((e) => e.keys.map((k) => k.pieceId).join("+"))).toEqual(["ht", "ht", "ht", "ht", "hft", "hft", "lft", "lft"]);
    expect(last.slice(-8).every((e) => e.duration === "16")).toBe(true);
    expect(kit.problems).toEqual([]);
  });

  it("has every hit on a key of the drum map", () => {
    expect(hits).toHaveLength(100);
    expect(hits.every((n) => [36, 38, 41, 42, 43, 49, 50].includes(n.pitch))).toBe(true);
  });
});

describe("the other templates", () => {
  it("have no drum part and the notes they had", () => {
    expect(shape("demo")).toEqual([
      ["flute", 27],
      ["violin", 0],
      ["cello", 0],
      ["piano", 0],
    ]);
    expect(shape("piano")).toEqual([["piano", 35]]);
    expect(shape("waltz")).toEqual([["piano", 59]]);
    expect(shape("dscoda")).toEqual([["piano", 35]]);
    expect(shape("jig")).toEqual([
      ["flute", 30],
      ["guitar", 32],
    ]);
    expect(shape("satb")).toEqual([
      ["soprano", 7],
      ["alto", 7],
      ["tenor", 7],
      ["bass", 7],
    ]);
    expect(shape("quartet")).toEqual([
      ["violin", 7],
      ["violin", 7],
      ["viola", 7],
      ["cello", 7],
    ]);
    expect(shape("winds")).toEqual([
      ["flute", 27],
      ["clarinet", 7],
      ["trumpet", 7],
    ]);
    expect(shape("guitar")).toEqual([["guitar", 42]]);
    for (const t of TEMPLATES.filter((x) => x.id !== "rock"))
      expect(
        shape(t.id).some(([i]) => i === "drums"),
        t.id,
      ).toBe(false);
  });

  it("keep the 6/8 jig without a hand drum: the kit has no hand drum, so it stays as it was", () => {
    expect(readParts(createScore("jig").project).map((p) => p.instrument)).toEqual(["flute", "guitar"]);
  });
});
