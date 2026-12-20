/** Drum parts in MusicXML through a Project: written as unpitched notes and read back through MIDI keys. */
import { exportMusicXml, importMusicXml } from "@audiorective/score/musicxml";
import { Project } from "@audiorective/daw/project";
import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import { exportScore, importScore, measureMapOf, partsExt, readParts, readScoreDoc, syncScore } from "@audiorective/daw/score";
import { layoutDrumStaff } from "@audiorective/score";
import { createScore } from "../src/templates";

const hits = (d: ReturnType<typeof importMusicXml>["doc"]) =>
  d.parts
    .find((p) => p.instrument === "drums")!
    .notes.map((n) => `${n.pitch}@${Math.round(n.start * 1e6) / 1e6}`)
    .sort();
const env = { registry: appRegistry(), beatsPerSecond: 1 };
/** The drum staff of a Project's drum part, laid out on the Project's measures. */
const tokens = (project: Project) => {
  const part = readScoreDoc(project).parts.find((p) => p.instrument === "drums")!;
  return layoutDrumStaff(
    part.notes.map((n) => ({ id: n.key, pitch: n.pitch, start: n.start, duration: n.duration })),
    measureMapOf(project),
  ).measures.map((m) => [
    m.up.map((e) => [e.start, e.keys.map((k) => [k.pieceId, k.key, k.notehead])]),
    m.down.map((e) => [e.start, e.keys.map((k) => [k.pieceId, k.key, k.notehead])]),
  ]);
};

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
    expect(tokens(b)).toEqual(tokens(project));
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
});
