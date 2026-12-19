import { Project } from "@audiorective/daw/project";
import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import {
  applyScoreDoc,
  exportMusicXmlOperation,
  exportScore,
  fretsExt,
  importScore,
  instrumentsOf,
  keyExt,
  marksExt,
  partsExt,
  readParts,
  readScoreDoc,
  spellingExt,
  syncScore,
} from "@audiorective/daw/score";
import { syncRoom } from "../src/room";
import { exportMusicXml, importMusicXml, MusicXmlError } from "@audiorective/score/musicxml";
import { TEMPLATES, createScore } from "../src/templates";
import { canonical, doc, note, part } from "../../../packages/score/tests/musicxml-export-helpers";
import { instrumentName } from "../src/names";

const env = { registry: appRegistry(), beatsPerSecond: 1, instrumentName };
/** How the app applies a doc: its own Undo label, and the shared room put back after the import removed every track. */
const options = { env, label: "匯入 MusicXML", restore: syncRoom, author: "you" };
/** What the app does when it boots a template: derive the note sound from the marks. */
const booted = (id: string) => {
  const { project } = createScore(id);
  syncScore(project, { ...env, beatsPerSecond: project.tempoMap.initialBpm / 60 });
  project.clearHistory();
  return project;
};
/** What a person can read off a song: the notes of each part, the key, meters, tempo and every kind of score data. */
const snapshot = (project: Project) => {
  const d = readScoreDoc(project);
  return { doc: canonical(d), meters: [project.meterMap.initial, project.meterMap.changes], tempo: project.tempoMap.initialBpm };
};

describe("the Project as a ScoreDoc", () => {
  it("reads parts, instruments, notes, key, meters, tempo and the score data of a template", () => {
    const project = booted("guitar");
    const d = readScoreDoc(project);
    expect(d.parts.map((p) => p.instrument)).toEqual(readParts(project).map((p) => p.instrument));
    expect(d.parts.reduce((n, p) => n + p.notes.length, 0)).toBeGreaterThan(0);
    expect(d.tempo).toBe(project.tempoMap.initialBpm);
    expect(d.timeSignatures[0]).toEqual({ measure: 0, numerator: 4, denominator: 4 });
    expect(Object.keys(d.frets).length).toBeGreaterThan(0);
  });
  it("reads a change of time signature at its measure", () => {
    const d = readScoreDoc(booted("waltz"));
    expect(d.timeSignatures[0]).toMatchObject({ measure: 0, numerator: 3, denominator: 4 });
  });
});

describe("round trip of every template through the app path", () => {
  for (const t of TEMPLATES) {
    it(`${t.id}: Project, ScoreDoc, XML, ScoreDoc, Project gives the same score`, () => {
      const a = booted(t.id);
      const xml = exportScore(a, { fingering: "explicit" }).xml;
      const b = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
      const dropped = importScore(b, xml, options);
      expect(dropped).toEqual([]);
      expect(snapshot(b)).toEqual(snapshot(a));
      // The pieces of the Project itself, not only the doc read back from it.
      expect(b.title).toBe(a.title);
      expect(b.extension(keyExt).value).toEqual(a.extension(keyExt).value);
      expect(Object.keys(b.extension(marksExt).value.notes).length).toBe(Object.keys(a.extension(marksExt).value.notes).length);
      expect(Object.keys(b.extension(spellingExt).value).length).toBe(Object.keys(a.extension(spellingExt).value).length);
      expect(Object.keys(b.extension(fretsExt).value).length).toBe(Object.keys(a.extension(fretsExt).value).length);
      expect(readParts(b).map((p) => p.instrument)).toEqual(readParts(a).map((p) => p.instrument));
      const notes = (p: Project) =>
        readParts(p).map((x) => {
          const kit = x.instrument === "drums";
          const clip = p.tracks.flatMap((tr) => tr.clips).find((c) => c.id === x.clipId)!;
          return clip.kind === "midi"
            ? [...clip.midi.notes.value]
                .map((n) => [n.start, n.pitch, kit ? 0 : n.duration, Math.round(n.velocity * 1e4) / 1e4])
                .sort((m, n) => m[0] - n[0] || m[1] - n[1])
            : [];
        });
      expect(notes(b)).toEqual(notes(a));
    });
  }
});

describe("applying a ScoreDoc", () => {
  const d = doc({ title: "Two bars", measureCount: 2, parts: [part("P1", "Flute", "flute", [note("a", 72, 0, 1), note("b", 74, 5, 2)])] });

  it("replaces the parts and their clips, and undoes in one step", () => {
    const project = booted("satb");
    const before = snapshot(project);
    const parts = (p: Project) => p.tracks.filter((t) => t.kind === "midi");
    const tracks = project.tracks.length;
    expect(parts(project)).toHaveLength(4);
    applyScoreDoc(project, d, options);
    expect(parts(project).map((t) => t.name)).toEqual(["長笛"]);
    // the import replaced every track; the shared room is back, with a send from the new part
    expect(project.tracks.find((t) => t.id === "room")?.kind).toBe("bus");
    expect(parts(project)[0].routing.sends.map((s) => s.busId)).toEqual(["room"]);
    expect(project.title).toBe("Two bars");
    expect(readScoreDoc(project).parts[0].notes.map((n) => n.start)).toEqual([0, 5]);
    expect(Object.keys(project.extension(partsExt).value)).toEqual([project.tracks[0].id]);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks).toHaveLength(tracks);
    expect(snapshot(project)).toEqual(before);
    expect(project.redo().status).toBe("applied");
    expect(parts(project)).toHaveLength(1);
  });

  it("records the edit as the person's, with a label", () => {
    const project = booted("demo");
    applyScoreDoc(project, d, options);
    expect(project.cells.historyEntries.value[0]).toMatchObject({ label: "匯入 MusicXML", author: "you", side: "undo" });
  });

  it("drops later tempo changes and resets layers, spelling and frets of the old notes", () => {
    const project = booted("guitar");
    project.setTempoChanges([
      { beat: 0, bpm: 100 },
      { beat: 8, bpm: 140 },
    ]);
    applyScoreDoc(project, { ...d, tempo: 90 }, options);
    expect(project.tempoMap.initialBpm).toBe(90);
    expect(project.tempoMap.changes).toEqual([]);
    expect(project.extension(fretsExt).value).toEqual({});
    expect(project.extension(spellingExt).value).toEqual({});
  });

  it("changes nothing when the doc cannot be held", () => {
    const project = booted("satb");
    const before = snapshot(project);
    expect(() => applyScoreDoc(project, doc({ parts: [] }), options)).toThrow(RangeError);
    expect(() => applyScoreDoc(project, { ...d, timeSignatures: [{ measure: 0, numerator: 4, denominator: 3 }] }, options)).toThrow(RangeError);
    expect(() => applyScoreDoc(project, { ...d, tempo: 5000 }, options)).toThrow(RangeError);
    expect(snapshot(project)).toEqual(before);
    expect(project.tracks.filter((t) => t.kind === "midi")).toHaveLength(4);
  });

  it("throws a MusicXmlError for text that is not MusicXML, and changes nothing", () => {
    const project = booted("satb");
    const before = snapshot(project);
    expect(() => importScore(project, "hello", options)).toThrow(MusicXmlError);
    expect(snapshot(project)).toEqual(before);
  });

  it("lists the instruments the samplers must be loaded for", () => {
    expect(instrumentsOf(importMusicXml(exportMusicXml(readScoreDoc(booted("quartet")))).doc).sort()).toEqual(["cello", "viola", "violin"]);
  });

  it("gives each instrument's sampler zones to the tracks that play it", () => {
    const project = booted("demo");
    const zones = new Map([["flute" as const, [{ audio: { sampleRate: 48000, channels: [new Float32Array(8)] }, rootNote: 72 }]]]);
    applyScoreDoc(project, d, { ...options, zones });
    expect(project.tracks[0].sampler).toBeDefined();
  });
});

describe("score.exportMusicXml", () => {
  it("is a read-only operation that returns the XML text of the score", () => {
    const project = booted("satb");
    const op = exportMusicXmlOperation();
    expect(op.readOnly).toBe(true);
    project.operations.register(op);
    const before = project.cells.version.value;
    const text = project.operations.call("score.exportMusicXml", {}) as string;
    expect(text.startsWith("<?xml")).toBe(true);
    expect(text).toBe(exportScore(project).xml);
    expect(project.cells.version.value).toEqual(before);
  });
});
