import { openDawProject, saveDawProject } from "@audiorective/daw/dawproject";
import { describe, expect, it } from "vitest";
import {
  keyExt,
  measureMapOf,
  midiClip,
  readKey,
  readOperation,
  readParts,
  setKey,
  setKeyOperation,
  setTimeSignature,
} from "@audiorective/daw/score";
import { builtinRegistry } from "@audiorective/score";
import { createScore } from "../src/templates";

describe("the key in the Project", () => {
  const setup = () => {
    const { project } = createScore("winds");
    project.operations.register(setKeyOperation());
    return project;
  };

  it("starts in C major, or in the template's key", () => {
    expect(readKey(setup())).toEqual({ fifths: 0 });
    expect(readKey(createScore("jig").project)).toEqual({ fifths: 1 });
  });

  it("sets the key in one undo step by an operation and undoes it", () => {
    const project = setup();
    const result = project.operations.call("score.setKey", { fifths: -5, mode: "major" }, { author: "agent" }) as { key: string };
    expect(result.key).toBe("Db major");
    expect(readKey(project)).toEqual({ fifths: -5, mode: "major" });
    expect(project.cells.historyEntries.value.filter((e) => e.side === "undo")).toHaveLength(1);
    expect(project.undo({ author: "agent" }).status).toBe("applied");
    expect(readKey(project)).toEqual({ fifths: 0 });
    expect(project.redo({ author: "agent" }).status).toBe("applied");
    expect(readKey(project).fifths).toBe(-5);
  });

  it("rejects a signature outside -7 to 7 and an unknown mode, changing nothing", () => {
    const project = setup();
    for (const args of [{ fifths: 8 }, { fifths: -8 }, { fifths: 1.5 }, { fifths: 2, mode: "dorian" as never }])
      expect(() => project.edit("bad", () => void setKey(project, args))).toThrow(RangeError);
    expect(readKey(project)).toEqual({ fifths: 0 });
    expect(project.cells.historyEntries.value).toEqual([]);
  });

  it("does not change what the piece sounds like: only the score extension moves", () => {
    const project = setup();
    const before = JSON.stringify(project.tracks.map((t) => t.clips.map((c) => (c.kind === "midi" ? c.midi.notes.value : null))));
    project.edit("key", () => void setKey(project, { fifths: 3 }));
    expect(JSON.stringify(project.tracks.map((t) => t.clips.map((c) => (c.kind === "midi" ? c.midi.notes.value : null))))).toBe(before);
  });

  it("tells an agent the key in score.read, and spells the pitches in it", () => {
    const { project } = createScore("jig");
    project.operations.register(readOperation(() => ({ registry: builtinRegistry(), beatsPerSecond: 2 })));
    const text = project.operations.call("score.read", {}) as string;
    expect(text).toContain("Key G major (1 sharps)");
    expect(text).toContain("F#5 e");
    project.edit("key", () => void setKey(project, { fifths: -2 }));
    expect(project.operations.call("score.read", {}) as string).toContain("Key Bb major (2 flats)");
  });

  it("keeps the meter changes, the key and the notes through save and reopen", () => {
    const { project } = createScore("demo");
    project.edit("meter", () => void setTimeSignature(project, { numerator: 3, denominator: 4, fromMeasure: 4 }));
    project.edit("meter", () => void setTimeSignature(project, { numerator: 6, denominator: 8, fromMeasure: 7 }));
    project.edit("key", () => void setKey(project, { fifths: -3, mode: "minor" }));
    const reopened = openDawProject(saveDawProject(project)).project;
    expect(reopened.meterMap.changes).toEqual(project.meterMap.changes);
    expect(reopened.meterMap.changes).toHaveLength(2);
    expect(reopened.extension(keyExt).value).toEqual({ fifths: -3, mode: "minor" });
    const notes = (p: typeof project) =>
      readParts(p).map((part) => midiClip(p, part.clipId)!.midi.notes.value.map((n) => [n.pitch, n.start, n.duration]));
    expect(notes(reopened)).toEqual(notes(project));
    expect(measureMapOf(reopened).measures.map((m) => [m.startBeat, m.numerator, m.denominator])).toEqual(
      measureMapOf(project).measures.map((m) => [m.startBeat, m.numerator, m.denominator]),
    );
  });
});
