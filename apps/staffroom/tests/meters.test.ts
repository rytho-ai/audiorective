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
} from "../src/binding";
import { builtinRegistry } from "../src/score/builtin";
import { buildMeasureMap, measureSpan, uniformMap, type Signature } from "../src/score/meter";
import { layoutStaff, type SourceNote } from "../src/score/notation";
import { createScore } from "../src/templates";

let next = 0;
const note = (pitch: number, start: number, duration: number): SourceNote => ({ id: `n${next++}`, pitch, start, duration });
/** One string per measure: "key:value[.][~]" per event, "r" for rests. Durations are the VexFlow codes. */
const show = (notes: SourceNote[], sig: Signature, measures = 1) =>
  layoutStaff(notes, uniformMap(sig, measures), {}).map((m) =>
    m.map((e) => (e.rest ? "r" : e.keys.map((k) => k.key).join("+")) + ":" + e.duration + (e.dots ? "." : "") + (e.tieNext ? "~" : "")).join(" "),
  );
const A = 69;

describe("layout rules by meter", () => {
  it("writes a completely empty measure as one whole-measure rest in every meter", () => {
    for (const sig of [
      [2, 4],
      [3, 4],
      [4, 4],
      [2, 2],
      [6, 8],
      [9, 8],
      [12, 8],
      [5, 4],
    ] as const)
      expect(show([], sig, 2)).toEqual(["r:w", "r:w"]);
  });

  describe("3/4: no value hides beat 2 or 3 unless it starts the bar and fills it", () => {
    it("splits rests into quarter rests", () => {
      expect(show([note(A, 0, 1)], [3, 4])).toEqual(["a/4:q r:q r:q"]);
      expect(show([note(A, 2, 1)], [3, 4])).toEqual(["r:q r:q a/4:q"]);
    });
    it("writes two beats as two tied quarters, wherever they start", () => {
      expect(show([note(A, 0, 2)], [3, 4])).toEqual(["a/4:q~ a/4:q r:q"]);
      expect(show([note(A, 1, 2)], [3, 4])).toEqual(["r:q a/4:q~ a/4:q"]);
    });
    it("keeps a dotted half on beat 1, the one value allowed to fill the bar", () => {
      expect(show([note(A, 0, 3)], [3, 4])).toEqual(["a/4:h."]);
    });
    it("does not let a dotted quarter cross beat 2", () => {
      expect(show([note(A, 0, 1.5), note(A, 1.5, 0.5)], [3, 4])).toEqual(["a/4:q~ a/4:8 a/4:8 r:q"]);
    });
    it("splits a note at the bar line and ties it", () => {
      const [m1, m2] = layoutStaff([note(A, 2, 2)], uniformMap([3, 4], 2), {});
      expect(m1.at(-1)).toMatchObject({ duration: "q", tieNext: true, start: 96, measure: 0 });
      expect(m2[0]).toMatchObject({ duration: "q", tiedFrom: true, start: 144, measure: 1 });
    });
    it("keeps subdivisions of a beat", () => {
      expect(show([note(A, 0, 0.75), note(A, 0.75, 0.25), note(A, 1, 0.5), note(A, 1.5, 0.5)], [3, 4])).toEqual(["a/4:8. a/4:16 a/4:8 a/4:8 r:q"]);
    });
  });

  describe("2/4 and 2/2", () => {
    it("2/4: the half note is the whole bar; otherwise quarters", () => {
      expect(show([note(A, 0, 2)], [2, 4])).toEqual(["a/4:h"]);
      expect(show([note(A, 0, 1)], [2, 4])).toEqual(["a/4:q r:q"]);
      expect(show([note(A, 0, 1.5)], [2, 4])).toEqual(["a/4:q~ a/4:8 r:8"]);
    });
    it("2/2: halves sit on the beats, only the whole note starts the bar", () => {
      expect(show([note(A, 0, 4)], [2, 2])).toEqual(["a/4:w"]);
      expect(show([note(A, 0, 2)], [2, 2])).toEqual(["a/4:h r:h"]);
      expect(show([note(A, 2, 2)], [2, 2])).toEqual(["r:h a/4:h"]);
      expect(show([note(A, 1, 2)], [2, 2])).toEqual(["r:q a/4:q~ a/4:q r:q"]);
      expect(show([note(A, 0, 3)], [2, 2])).toEqual(["a/4:h~ a/4:q r:q"]);
    });
  });

  describe("compound meters: the dotted quarter is the beat", () => {
    it("allows a dotted-quarter rest and a dotted half that fills 6/8", () => {
      expect(show([note(A, 0, 1.5)], [6, 8])).toEqual(["a/4:q. r:q."]);
      expect(show([note(A, 1.5, 1.5)], [6, 8])).toEqual(["r:q. a/4:q."]);
      expect(show([note(A, 0, 3)], [6, 8])).toEqual(["a/4:h."]);
    });
    it("splits a rest inside a beat into eighths and groups beats", () => {
      expect(show([note(A, 0, 0.5)], [6, 8])).toEqual(["a/4:8 r:8 r:8 r:q."]);
      expect(show([note(A, 0, 1), note(A, 1, 0.5)], [6, 8])).toEqual(["a/4:q a/4:8 r:q."]);
    });
    it("writes the quarter-eighth jig figure, and a quarter may start on the second eighth of a beat", () => {
      expect(show([note(A, 0, 1), note(A, 1, 0.5), note(A, 1.5, 1), note(A, 2.5, 0.5)], [6, 8])).toEqual(["a/4:q a/4:8 a/4:q a/4:8"]);
      expect(show([note(A, 0.5, 1)], [6, 8])).toEqual(["r:8 a/4:q r:q."]);
    });
    it("ties a note that would cross a beat onset instead of letting a value hide it", () => {
      expect(show([note(A, 1, 1)], [6, 8])).toEqual(["r:q a/4:8~ a/4:8 r:8 r:8"]);
    });
    it("writes two beats as a dotted quarter tied to an eighth, not a half note", () => {
      expect(show([note(A, 0, 2)], [6, 8])).toEqual(["a/4:q.~ a/4:8 r:8 r:8"]);
    });
    it("9/8 has no two-beat value; 12/8 allows a dotted half on a half-bar boundary and a dotted whole for the bar", () => {
      expect(show([note(A, 0, 4.5)], [9, 8])).toEqual(["a/4:q.~ a/4:q.~ a/4:q."]);
      expect(show([note(A, 0, 6)], [12, 8])).toEqual(["a/4:w."]);
      expect(show([note(A, 0, 3)], [12, 8])).toEqual(["a/4:h. r:q. r:q."]);
      expect(show([note(A, 3, 3)], [12, 8])).toEqual(["r:q. r:q. a/4:h."]);
      expect(show([note(A, 1.5, 3)], [12, 8])).toEqual(["r:q. a/4:q.~ a/4:q. r:q."]);
    });
  });

  describe("across a meter change", () => {
    const map = buildMeasureMap([4, 4], [{ beat: 8, numerator: 6, denominator: 8 }], 4); // 4/4, 4/4, 6/8, 6/8
    it("starts each measure's events at the right tick and lays each by its own meter", () => {
      const out = layoutStaff([note(A, 0, 1), note(A, 8, 1.5), note(A, 11, 0.5)], map, {});
      const view = out.map((m) => m.map((e) => [e.start, e.length, e.duration + (e.dots ? "." : ""), e.rest ? "r" : "n"]));
      expect(view).toEqual([
        [
          [0, 48, "q", "n"],
          [48, 48, "q", "r"],
          [96, 96, "h", "r"],
        ],
        [[192, 192, "w", "r"]],
        [
          [384, 72, "q.", "n"],
          [456, 72, "q.", "r"],
        ],
        [
          [528, 24, "8", "n"],
          [552, 24, "8", "r"],
          [576, 24, "8", "r"],
          [600, 72, "q.", "r"],
        ],
      ]);
    });
    it("ties a note across the change and re-splits it by the new meter", () => {
      // beats 7 to 10: one beat in 4/4 and two in 6/8
      const out = layoutStaff([note(A, 7, 3)], map, {});
      expect(out[1].at(-1)).toMatchObject({ duration: "q", tieNext: true, measure: 1 });
      expect(out[2][0]).toMatchObject({ start: 384, duration: "q", dots: 1, tiedFrom: true, tieNext: true });
      expect(out[2][1]).toMatchObject({ start: 456, duration: "8", tiedFrom: true, tieNext: false });
    });
  });

  it("quantizes to the 64th-note grid", () => {
    // 0.11 beat is 5.28 ticks: the nearest 64th point is tick 6, a 32nd after the beat
    expect(show([note(A, 0.11, 0.89)], [4, 4])).toEqual(["r:32 a/4:32~ a/4:16~ a/4:8 r:q r:h"]);
  });
});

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
