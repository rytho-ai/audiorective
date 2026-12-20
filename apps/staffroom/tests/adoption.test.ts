/** Staffroom on the daw's per-note undo and multi-clip selection. */
import { selectionFor, selectionsOf } from "@audiorective/daw/selection";
import { describe, expect, it } from "vitest";
import { midiClip, readParts, syncScore, writeRangeOperation } from "@audiorective/daw/score";
import { AGENT, YOU } from "../src/authors";
import { builtinRegistry } from "@audiorective/score";
import { createScore } from "../src/templates";

const ENV = { registry: builtinRegistry(), beatsPerSecond: 88 / 60 };

function demo() {
  const { project } = createScore("demo");
  syncScore(project, ENV); // the app does this once the sounds are loaded: long notes already carry their natural vibrato
  project.clearHistory();
  project.operations.register(writeRangeOperation(() => ENV));
  const flute = readParts(project).find((p) => p.instrument === "flute")!;
  return { project, flute, clip: () => midiClip(project, flute.clipId)! };
}

describe("per-note undo (daw)", () => {
  it("undoes the person's bar-1 edit after the agent rewrote bars 5-6 of the same part", () => {
    const { project, flute, clip } = demo();
    const first = clip().midi.notes.value.find((n) => n.start === 0)!;
    project.edit(
      "改音高",
      () =>
        clip().midi.edit((draft) => {
          draft.find((n) => n.id === first.id)!.pitch += 2;
        }),
      { author: YOU },
    );
    // bar 5 rewritten as sixteenth-note runs, the way an agent decorates a bar
    const step = {
      measure: 4,
      notes: [76, 77, 79, 81, 79, 84, 88].map((pitch, i) => ({ pitch, start: 16 + (i < 4 ? i * 0.25 : 1 + (i - 4)), duration: i < 4 ? 0.25 : 1 })),
    };
    const from = step.measure * 4;
    project.operations.call(
      "score.writeRange",
      { clipId: flute.clipId, from, to: from + 4, notes: step.notes.map((n) => ({ pitch: n.pitch, start: n.start, duration: n.duration })) },
      { author: AGENT },
    );
    const agentBar = clip().midi.notes.value.filter((n) => n.start >= from && n.start < from + 4);
    expect(agentBar.length).toBeGreaterThan(5);

    expect(project.undo({ author: YOU }).status).toBe("applied");
    expect(clip().midi.notes.value.find((n) => n.id === first.id)!.pitch).toBe(first.pitch);
    expect(clip().midi.notes.value.filter((n) => n.start >= from && n.start < from + 4)).toHaveLength(agentBar.length);
  });
});

describe("selection across clips (daw)", () => {
  it("keeps the person's selected notes in the Project and lets the agent see them", () => {
    const { project, flute, clip } = demo();
    const mine = selectionFor(project, YOU);
    const id = clip().midi.notes.value.find((n) => n.start === 16)!.id;
    mine.selectClipNotes([{ clipId: flute.clipId, noteId: id }]);
    expect(selectionsOf(project).value[YOU].notes).toEqual([{ clipId: flute.clipId, noteId: id }]);
    mine.selectClipNotes([]);
    expect(selectionsOf(project).value[YOU].notes).toEqual([]);
  });
});
