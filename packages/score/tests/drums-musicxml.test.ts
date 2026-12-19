/** Drum parts in MusicXML: read as unpitched notes through MIDI keys, with nothing lost silently. */
import { describe, expect, it } from "vitest";
import { layoutDrumStaff, drumTokens } from "../src/drums";
import { exportMusicXml, exportMusicXmlReport, importMusicXml } from "../src/musicxml";
import { measureMapOf } from "../src/musicxml/audit";
import { fixtureText } from "./musicxml-export-helpers";

const fixture = fixtureText("drums");
const drumPart = (d: ReturnType<typeof importMusicXml>["doc"]) => d.parts.find((p) => p.instrument === "drums")!;
const hits = (d: ReturnType<typeof importMusicXml>["doc"]) =>
  drumPart(d)
    .notes.map((n) => `${n.pitch}@${Math.round(n.start * 1e6) / 1e6}`)
    .sort();
const tokens = (d: ReturnType<typeof importMusicXml>["doc"]) =>
  layoutDrumStaff(
    drumPart(d).notes.map((n) => ({ id: n.key, pitch: n.pitch, start: n.start, duration: n.duration })),
    measureMapOf(d),
  ).measures.map((m) => [drumTokens(m.up, { ids: false }), drumTokens(m.down, { ids: false })]);

describe("importing unpitched percussion", () => {
  const { doc, dropped } = importMusicXml(fixture);

  it("makes a drum part and maps each hit to its MIDI key through the part list, or by its place on the staff", () => {
    expect(doc.parts.map((p) => [p.id, p.instrument])).toEqual([["P1", "drums"]]);
    // 42 and 46 hi-hats, a chord of hi-hat and snare, the bass drum in the second voice, then the high-mid tom with no instrument.
    expect(hits(doc)).toEqual(["36@0", "36@2", "38@1", "42@0", "42@1", "46@0.5", "48@4"]);
    expect(tokens(doc)).toEqual([
      ["hh e | hho e | hh+sd q | r h", "bd q | r q | bd q | r q"],
      ["hmt q | r q | r h", ""],
    ]);
  });

  it("keeps the accent and the loudness a file gives", () => {
    const sd = drumPart(doc).notes.find((n) => n.pitch === 38)!;
    expect(doc.marks.notes[sd.key]).toEqual({ accent: {} });
    expect(drumPart(doc).notes.find((n) => n.pitch === 48)!.velocity).toBeCloseTo(0.7087, 3);
    expect(doc.tempo).toBe(100);
  });

  it("says what it could not hold: the hit of a piece the map does not have, and nothing about heads and stems", () => {
    expect(dropped).toEqual([{ what: "unpitched note not in the drum map", where: "part P1", count: 1 }]);
  });
});

describe("exporting a drum part to a doc", () => {
  it("round trips a fill, a triplet, an accent and a dynamic", () => {
    const d = importMusicXml(fixture).doc;
    const sd = drumPart(d).notes.find((n) => n.pitch === 38)!;
    const back = importMusicXml(exportMusicXml(d));
    expect(back.dropped).toEqual([]);
    expect(hits(back.doc)).toEqual(hits(d));
    expect(back.doc.marks.notes[drumPart(back.doc).notes.find((n) => n.pitch === 38)!.key]).toEqual(d.marks.notes[sd.key]);
    expect(tokens(back.doc)).toEqual(tokens(d));
  });

  it("counts what a drum part cannot carry instead of dropping it silently", () => {
    const base = importMusicXml(fixture).doc;
    const [first, second] = drumPart(base).notes;
    const d = {
      ...base,
      marks: {
        ...base.marks,
        notes: { ...base.marks.notes, [first.key]: { staccato: {} } },
        ranges: [{ mark: "slur", from: first.key, to: second.key, data: {} }],
      },
    };
    expect(exportMusicXmlReport(d).skipped).toEqual([
      { what: "mark staccato on a drum hit", where: "part P1", count: 1 },
      { what: "range mark slur on a drum part", where: "part P1", count: 1 },
    ]);
  });
});
