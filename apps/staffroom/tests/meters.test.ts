import { openDawProject, saveDawProject } from "@audiorective/daw/dawproject";
import { Project } from "@audiorective/daw/project";
import { describe, expect, it } from "vitest";
import {
  readMeter,
  measureCount,
  measureMapOf,
  midiClip,
  readOperation,
  readParts,
  setTimeSignature,
  setTimeSignatureOperation,
  writeRangeOperation,
} from "@audiorective/daw/score";
import { builtinRegistry, measureSpan } from "@audiorective/score";
import { createScore } from "../src/templates";

describe("the Project's meter", () => {
  const setup = (id = "quartet") => {
    const { project } = createScore(id);
    project.operations.register(setTimeSignatureOperation());
    project.operations.register(writeRangeOperation(() => ({ registry: builtinRegistry(), beatsPerSecond: 1.2 })));
    return project;
  };
  const durations = (project: Project) => readParts(project).map((p) => midiClip(project, p.clipId)!.duration);
  const notesOf = (project: Project) =>
    readParts(project).map((p) => midiClip(project, p.clipId)!.midi.notes.value.map((n) => [n.pitch, n.start, n.duration]));

  it("opens the waltz and the jig in their meters, 8 bars each", () => {
    for (const [id, sig, beats] of [
      ["waltz", [3, 4], 24],
      ["jig", [6, 8], 24],
    ] as const) {
      const { project } = createScore(id);
      expect(project.signature).toEqual(sig);
      expect(measureCount(project)).toBe(8);
      expect(durations(project).every((d) => d === beats)).toBe(true);
    }
  });

  it("changes the whole piece in one undo step and keeps the notes where they are", () => {
    const project = setup();
    const before = notesOf(project);
    const result = project.operations.call("score.setTimeSignature", { numerator: 6, denominator: 8 }, { author: "agent" }) as {
      measures: number;
      endBeat: number;
    };
    expect(project.signature).toEqual([6, 8]);
    expect(project.meterMap.changes).toEqual([]);
    expect(durations(project)).toEqual([33, 33, 33, 33]); // 32 beats need 11 bars of 3 beats
    expect(result).toMatchObject({ measures: 11, endBeat: 33 });
    expect(measureMapOf(project).measures).toHaveLength(11);
    expect(notesOf(project)).toEqual(before);
    expect(project.cells.historyEntries.value.filter((e) => e.side === "undo")).toHaveLength(1);

    expect(project.undo({ author: "agent" }).status).toBe("applied");
    expect(project.signature).toEqual([4, 4]);
    expect(durations(project)).toEqual([32, 32, 32, 32]);
    expect(notesOf(project)).toEqual(before);
  });

  it("changes from a measure on, replacing later changes, and merges a change equal to what is already in force", () => {
    const project = setup();
    project.edit("x", () => void setTimeSignature(project, { numerator: 3, denominator: 4, fromMeasure: 5 }));
    expect(project.meterMap.changes).toEqual([{ beat: 16, numerator: 3, denominator: 4 }]);
    expect(
      measureMapOf(project)
        .measures.map((m) => m.startBeat)
        .slice(3, 8),
    ).toEqual([12, 16, 19, 22, 25]);
    expect(readMeter(project)).toMatchObject({ initial: [4, 4], text: "4/4, 3/4 from bar 5" });
    // 16 beats from beat 16 need 6 bars of 3: the piece grows to 34 beats
    expect(durations(project)[0]).toBe(34);

    project.edit("y", () => void setTimeSignature(project, { numerator: 2, denominator: 4, fromMeasure: 3 }));
    expect(project.meterMap.changes).toEqual([{ beat: 8, numerator: 2, denominator: 4 }]);

    project.edit("z", () => void setTimeSignature(project, { numerator: 4, denominator: 4, fromMeasure: 3 }));
    expect(project.meterMap.changes).toEqual([]);
    expect(measureMapOf(project).measures.every((m) => m.numerator === 4)).toBe(true);
  });

  it("rejects what the score cannot lay out and changes nothing", () => {
    const project = setup();
    expect(() => project.edit("bad", () => void setTimeSignature(project, { numerator: 4, denominator: 32 }))).toThrow(RangeError);
    expect(() => project.edit("bad", () => void setTimeSignature(project, { numerator: 3, denominator: 4, fromMeasure: 9 }))).toThrow(
      /measures 1 to 8/,
    );
    expect(project.signature).toEqual([4, 4]);
    expect(project.cells.historyEntries.value).toEqual([]);
  });

  it("is listed for agents with its arguments", () => {
    const project = setup();
    const tool = project.operations.list().find((o) => o.name === "score.setTimeSignature");
    expect(tool?.description).toContain("time signature");
  });

  it("lets the agent read the meter in score.read and rewrite a measure by the meter map", () => {
    const project = setup("waltz");
    project.operations.register(readOperation(() => ({ registry: builtinRegistry(), beatsPerSecond: 2 })));
    const text = project.operations.call("score.read", {}) as string;
    expect(text).toContain("Score: 8 measures in 3/4.");
    expect(text).toContain("piano-right m1: E5 q");
    const part = readParts(project)[0];
    const [from, to] = measureSpan(measureMapOf(project), 3);
    expect([from, to]).toEqual([9, 12]);
    const result = project.operations.call(
      "score.writeRange",
      { clipId: part.clipId, from, to, notes: [{ pitch: 72, start: 9, duration: 3 }] },
      { author: "agent" },
    ) as {
      kept: number;
      added: number;
      removed: number;
    };
    expect(result.removed + result.kept).toBeGreaterThan(0);
    const bar4 = midiClip(project, part.clipId)!.midi.notes.value.filter((n) => n.start >= 9 && n.start < 12);
    expect(bar4.map((n) => [n.pitch, n.start, n.duration])).toEqual([[72, 9, 3]]);
  });

  it("keeps the meter changes and the notes through save and reopen", () => {
    const project = setup("demo");
    project.edit("meter", () => void setTimeSignature(project, { numerator: 3, denominator: 4, fromMeasure: 3 }));
    project.edit("meter", () => void setTimeSignature(project, { numerator: 6, denominator: 8, fromMeasure: 6 }));
    const reopened = openDawProject(saveDawProject(project)).project;
    expect(reopened.signature).toEqual([4, 4]);
    expect(reopened.meterMap.changes).toEqual(project.meterMap.changes);
    expect(reopened.meterMap.changes.length).toBe(2);
    expect(notesOf(reopened).flat()).toEqual(notesOf(project).flat());
    expect(durations(reopened)).toEqual(durations(project));
    const text = (p: Project) => readMeter(p).text;
    expect(text(reopened)).toBe(text(project));
    expect(measureCount(reopened, readParts(reopened))).toBe(measureCount(project));
  });
});
