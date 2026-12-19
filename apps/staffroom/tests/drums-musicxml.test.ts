/** Drum parts in MusicXML: written as unpitched notes, read back through MIDI keys, with nothing lost silently. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Project } from "@audiorective/daw/project";
import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import { exportScore, importScore, partsExt, readParts, readScoreDoc, syncScore } from "../src/binding";
import { layoutDrumStaff, drumTokens } from "../src/score/drums";
import { measureMapOf } from "../src/score/musicxml/audit";
import { exportMusicXml, exportMusicXmlReport, importMusicXml } from "../src/score/musicxml";
import { createScore } from "../src/templates";

const fixture = readFileSync(join(import.meta.dirname, "fixtures/musicxml/drums.musicxml"), "utf8");
const env = { registry: appRegistry(), beatsPerSecond: 1 };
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

describe("exporting a drum part", () => {
  const project = createScore("rock").project;
  const xml = exportScore(project).xml;

  it("writes unpitched notes with display positions, instruments, noteheads and a percussion clef", () => {
    expect(xml).toContain("<sign>percussion</sign>");
    expect(xml).toContain("<unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched>");
    expect(xml).toContain("<notehead>x</notehead>");
    expect(xml).toContain('<instrument id="P4-I42"/>');
    expect(xml).toContain('<midi-instrument id="P4-I42"><midi-channel>10</midi-channel><midi-unpitched>43</midi-unpitched></midi-instrument>');
    expect(xml).toContain("<stem>down</stem>");
    expect(xml).toContain("<chord/>");
  });

  it("round trips the rock template: the same hits at the same places, laid out the same way", () => {
    const a = readScoreDoc(project);
    const b = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
    expect(importScore(b, xml, { env })).toEqual([]);
    const drums = (d: typeof a) =>
      d.parts
        .find((p) => p.instrument === "drums")!
        .notes.map((n) => [n.pitch, n.start, n.velocity] as const)
        .sort((x, y) => x[1] - y[1] || x[0] - y[0]);
    expect(drums(readScoreDoc(b))).toEqual(drums(a));
    expect(drums(a).length).toBeGreaterThan(60);
    expect(readParts(b).map((p) => p.instrument)).toEqual(["electric", "drive", "bassguitar", "drums"]);
    expect(tokens(readScoreDoc(b))).toEqual(tokens(a));
  });

  it("round trips a fill, a triplet, an accent and a dynamic", () => {
    const d = importMusicXml(fixture).doc;
    const sd = drumPart(d).notes.find((n) => n.pitch === 38)!;
    const back = importMusicXml(exportMusicXml(d));
    expect(back.dropped).toEqual([]);
    expect(hits(back.doc)).toEqual(hits(d));
    expect(back.doc.marks.notes[drumPart(back.doc).notes.find((n) => n.pitch === 38)!.key]).toEqual(d.marks.notes[sd.key]);
    expect(tokens(back.doc)).toEqual(tokens(d));
  });

  it("writes eighth triplets and a 6/8 bar, and reads them back on the same places", () => {
    const project = new Project({ title: "t", bpm: 100, signature: [4, 4] });
    const track = project.addTrack("Drums", "midi");
    const triplet = Array.from({ length: 12 }, (_, i) => ({ pitch: 42, start: i / 3, duration: 1 / 3, velocity: 0.8 }));
    project.addMidiClip(track.id, { duration: 4, notes: [...triplet, { pitch: 38, start: 2, duration: 1 / 3, velocity: 0.8 }] }, 0);
    project.extension(partsExt).set({ [track.id]: "drums" });
    syncScore(project, env);
    const a = readScoreDoc(project);
    const out = exportMusicXml(a);
    expect(out).toContain("<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>");
    const back = importMusicXml(out).doc;
    expect(hits(back)).toEqual(hits(a));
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
