/** The `@audiorective/daw/score` entry as an app wires it: operations, labels, MusicXML in and out, and the meter map. */
import { buildMeasureMap, builtinRegistry, measureAtBeat } from "@audiorective/score";
import { describe, expect, it } from "vitest";
import { MeterMap, Project } from "../src/project";
import {
  applyScoreDoc,
  exportScore,
  importScore,
  instrumentsOf,
  keyExt,
  measureMapOf,
  partsExt,
  readOperation,
  readParts,
  readScoreDoc,
  setKeyOperation,
  setMarkOperation,
  setRepeatOperation,
  setTempoOperation,
  setTimeSignatureOperation,
  midiClipsOf,
  writeRangeOperation,
  type ScoreEnv,
} from "../src/score";

const env = (): ScoreEnv => ({ registry: builtinRegistry(), beatsPerSecond: 2 });

/** A piece with one piano part of four quarter notes in 4/4. */
function pianoProject() {
  const project = new Project({ title: "Piece", bpm: 120, signature: [4, 4] });
  const track = project.addTrack("Piano", "midi");
  project.addMidiClip(
    track.id,
    {
      duration: 8,
      notes: [60, 62, 64, 65].map((pitch, i) => ({ pitch, velocity: 0.8, start: i, duration: 1 })),
    },
    0,
  );
  project.extension(partsExt).set({ [track.id]: "piano" });
  project.clearHistory();
  return project;
}

describe("the score meter and the daw MeterMap", () => {
  it("agree on bar starts, for several changes", () => {
    const changes = [
      { beat: 8, numerator: 3, denominator: 4 },
      { beat: 17, numerator: 6, denominator: 8 },
      { beat: 26, numerator: 2, denominator: 2 },
    ];
    const daw = new MeterMap([4, 4], changes);
    const map = buildMeasureMap([4, 4], changes, 14);
    map.measures.forEach((m) => {
      expect(daw.barToBeat(m.index + 1)).toBeCloseTo(m.startBeat, 9);
      expect(daw.signatureAtBeat(m.startBeat)).toEqual([m.numerator, m.denominator]);
    });
    for (const beat of [0, 3.9, 8, 10.5, 16.9, 17, 19.9, 26, 30]) {
      const bar = daw.beatToBar(beat).bar;
      expect(measureAtBeat(map, beat)!.index + 1).toBe(bar);
    }
  });

  it("is what measureMapOf lays over the first part's clip", () => {
    const project = pianoProject();
    project.setTimeSignatureChanges([
      { beat: 0, numerator: 4, denominator: 4 },
      { beat: 4, numerator: 3, denominator: 4 },
    ]);
    expect(measureMapOf(project).measures.map((m) => [m.startBeat, m.beats])).toEqual([
      [0, 4],
      [4, 3],
      [7, 3],
    ]);
  });
});

describe("operation labels", () => {
  const labelOf = (project: Project) => project.cells.historyEntries.value[0]?.label;

  it("default to English names, and an app passes its own", () => {
    const project = pianoProject();
    project.operations.register(setTempoOperation(env));
    project.operations.register(setKeyOperation());
    project.operations.register(setTimeSignatureOperation({ label: "拍號" }));
    project.operations.register(setRepeatOperation());
    project.operations.register(writeRangeOperation(env));
    project.operations.register(setMarkOperation(midiClipsOf, env));
    project.operations.call("score.setTempo", { bpm: 90 }, { author: "agent" });
    expect(labelOf(project)).toBe("Tempo");
    project.operations.call("score.setKey", { fifths: 2 }, { author: "agent" });
    expect(labelOf(project)).toBe("Key");
    project.operations.call("score.setTimeSignature", { numerator: 3, denominator: 4 }, { author: "agent" });
    expect(labelOf(project)).toBe("拍號");
    project.operations.call("score.setRepeat", { measure: 1, marks: { startRepeat: true } }, { author: "agent" });
    expect(labelOf(project)).toBe("Repeat marks");
    const clipId = readParts(project)[0].clipId;
    project.operations.call("score.writeRange", { clipId, from: 0, to: 2, notes: [{ pitch: 72, start: 0, duration: 2 }] }, { author: "agent" });
    expect(labelOf(project)).toBe("Rewrite measures");
    const id = midiClipsOf(project)[0].midi.notes.value[0].id;
    project.operations.call("score.setMark", { mark: "staccato", noteIds: [id] }, { author: "agent" });
    expect(labelOf(project)).toBe("Mark");
    expect(project.extension(keyExt).value.fifths).toBe(2);
  });
});

describe("score.read names the instruments", () => {
  const read = (names?: ScoreEnv["instrumentName"]) => {
    const project = pianoProject();
    project.operations.register(readOperation(() => ({ ...env(), ...(names ? { instrumentName: names } : {}) })));
    return project.operations.call("score.read", {}) as string;
  };

  it("in English by default and in the app's words when it supplies them", () => {
    expect(read()).toContain("Part Piano (piano)");
    expect(read(() => "鋼琴")).toContain("Part 鋼琴 (piano)");
  });
});

describe("MusicXML into and out of a Project", () => {
  const xml = () => exportScore(pianoProject()).xml;

  it("round trips a part, naming new tracks by the English instrument unless the app names them", () => {
    const project = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
    expect(importScore(project, xml(), { env: env() })).toEqual([]);
    expect(project.tracks.map((t) => t.name)).toEqual(["Piano"]);
    expect(readScoreDoc(project).parts[0].notes.map((n) => [n.pitch, n.start])).toEqual([
      [60, 0],
      [62, 1],
      [64, 2],
      [65, 3],
    ]);
    const named = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
    importScore(named, xml(), { env: { ...env(), instrumentName: () => "鋼琴" } });
    expect(named.tracks.map((t) => t.name)).toEqual(["鋼琴"]);
  });

  it("is one Undo step with the default label, an author only when given, and restores what the app keeps beside the score", () => {
    const project = pianoProject();
    const doc = readScoreDoc(pianoProject());
    expect(instrumentsOf(doc)).toEqual(["piano"]);
    let seen = -1;
    applyScoreDoc(project, doc, {
      env: env(),
      author: "you",
      restore: (p) => {
        seen = p.tracks.length;
        p.addTrack("Room", "bus", { id: "room", busRole: "effect" });
      },
    });
    expect(seen).toBe(1); // the part was already written; the bus was not yet
    expect(project.tracks.map((t) => t.id)).toContain("room");
    expect(project.cells.historyEntries.value[0]).toMatchObject({ label: "Import MusicXML", author: "you", side: "undo" });
    expect(project.undo({ author: "you" }).status).toBe("applied");
    expect(project.tracks.some((t) => t.id === "room")).toBe(false);
    const anonymous = pianoProject();
    applyScoreDoc(anonymous, doc, { env: env(), label: "Open file" });
    expect(anonymous.cells.historyEntries.value[0]).toMatchObject({ label: "Open file" });
    expect(anonymous.cells.historyEntries.value[0]).not.toHaveProperty("author");
  });
});
