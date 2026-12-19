/** Staffroom on the daw's per-note undo and multi-clip selection. */
import { selectionFor, selectionsOf } from "@audiorective/daw/selection";
import { describe, expect, it } from "vitest";
import { ScriptedAgent, TASKS } from "../src/agent";
import { midiClip, readParts, syncScore, writeRangeOperation } from "@audiorective/daw/score";
import { AGENT, YOU } from "../src/authors";
import { ProposalStore } from "../src/proposals";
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
    const step = TASKS.find((t) => t.id === "flute")!.steps[0];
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

  it("makes the scripted agent skip a bar the person has a note selected in", async () => {
    const { project, flute, clip } = demo();
    const said: string[] = [];
    const agent = new ScriptedAgent({
      project,
      parts: () => readParts(project),
      measures: () => 8,
      span: (m) => [m * 4, m * 4 + 4],
      mode: () => "live",
      say: (text) => said.push(text),
      changed: () => {},
      proposals: new ProposalStore({ project, span: (m) => [m * 4, m * 4 + 4], changed: () => {} }),
    });
    const id = clip().midi.notes.value.find((n) => n.start === 16)!.id;
    selectionFor(project, YOU).selectClipNotes([{ clipId: flute.clipId, noteId: id }]);
    const task = { ...TASKS.find((t) => t.id === "flute")!, pace: 0 };
    await agent.run(task);
    expect(said.at(-1)).toContain("第 5 小節你正在用，我跳過了");
    expect(clip().midi.notes.value.some((n) => n.start >= 17 && n.start < 20)).toBe(true);
    const untouched = clip().midi.notes.value.find((n) => n.id === id);
    expect(untouched).toBeDefined();
  });
});
