/** The guitar techniques are data for parts with a tab staff: every way to write one elsewhere is refused, and a stray one has no effect. */
import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import {
  effectiveMarks,
  exportScore,
  marksExt,
  partsExt,
  readOperation,
  setMark,
  setMarkOperation,
  syncScore,
  writeRangeOperation,
  type MidiProjectClip,
} from "../src/score";
import { builtinRegistry, type InstrumentId } from "@audiorective/score";

const env = { registry: builtinRegistry(), beatsPerSecond: 1.4 };

/** A piano part "Keys", and a guitar part "Lead" when `withGuitar`, of three notes each. */
function song(withGuitar = true) {
  const project = new Project({ title: "t", bpm: 84, signature: [4, 4] });
  const instruments: Record<string, InstrumentId> = {};
  const clips: MidiProjectClip[] = [];
  for (const [name, instrument] of [["Keys", "piano"], ...(withGuitar ? [["Lead", "guitar"]] : [])] as const) {
    const track = project.addTrack(name, "midi");
    project.addMidiClip(
      track.id,
      {
        duration: 8,
        notes: [
          { pitch: 60, velocity: 0.8, start: 0, duration: 1 },
          { pitch: 62, velocity: 0.8, start: 1, duration: 1 },
          { pitch: 64, velocity: 0.8, start: 2, duration: 2 },
        ],
      },
      0,
    );
    instruments[track.id] = instrument;
    clips.push(project.tracks.at(-1)!.clips[0] as MidiProjectClip);
  }
  project.extension(partsExt).set(instruments);
  project.clearHistory();
  const ids = (clip: MidiProjectClip) => clip.midi.notes.value.map((n) => n.id);
  return { project, keys: clips[0], lead: clips[1], ids, trackOf: (clip: MidiProjectClip) => project.tracks.find((t) => t.clips.includes(clip))!.id };
}

describe("setMark (the score.setMark operation, the person's commands and any app code)", () => {
  it.each(["guitar.slide", "guitar.legato", "guitar.pm", "guitar.vibrato"])("refuses %s on a piano and says why and where it goes", (mark) => {
    const s = song();
    const run = () => project_edit(s.project, () => void setMark(s.project, [s.keys, s.lead], env, { mark, noteIds: [s.ids(s.keys)[0]] }));
    expect(run).toThrow(RangeError);
    expect(run).toThrow(/only parts with a tab staff/);
    expect(run).toThrow(/"Keys" \(Piano\) has no tab staff/);
    expect(run).toThrow(/Parts that accept it: "Lead" \(clip \S+, Classical guitar\)/);
    expect(s.project.extension(marksExt).value.notes).toEqual({});
  });
  it("refuses guitar.bend with its data on a piano too, and names every refused part once", () => {
    const s = song();
    expect(() =>
      project_edit(
        s.project,
        () => void setMark(s.project, [s.keys, s.lead], env, { mark: "guitar.bend", noteIds: s.ids(s.keys), data: { semitones: 1 } }),
      ),
    ).toThrow(/"Keys" \(Piano\) has no tab staff/);
  });
  it("accepts the same marks on the guitar part", () => {
    const s = song();
    project_edit(s.project, () => void setMark(s.project, [s.keys, s.lead], env, { mark: "guitar.slide", noteIds: [s.ids(s.lead)[0]] }));
    expect(s.project.extension(marksExt).value.notes[s.ids(s.lead)[0]]).toEqual({ "guitar.slide": {} });
  });
  it("says so when no part of the score has a tab staff", () => {
    const s = song(false);
    expect(() => project_edit(s.project, () => void setMark(s.project, [s.keys], env, { mark: "guitar.pm", noteIds: [s.ids(s.keys)[0]] }))).toThrow(
      /No part of this score has a tab staff, so none accepts it/,
    );
  });
  it("still lets a stray mark be cleared", () => {
    const s = song();
    s.project.extension(marksExt).set({ notes: { [s.ids(s.keys)[0]]: { "guitar.pm": {} } }, ranges: [], settings: {} });
    project_edit(s.project, () => void setMark(s.project, [s.keys, s.lead], env, { mark: "guitar.pm", noteIds: [s.ids(s.keys)[0]], clear: true }));
    expect(s.project.extension(marksExt).value.notes).toEqual({});
  });
  it("does not touch other marks on a piano", () => {
    const s = song();
    project_edit(s.project, () => void setMark(s.project, [s.keys, s.lead], env, { mark: "staccato", noteIds: [s.ids(s.keys)[0]] }));
    expect(s.project.extension(marksExt).value.notes[s.ids(s.keys)[0]]).toEqual({ staccato: {} });
  });
  it("is the error an agent gets through run_operation, with no undo step left behind", () => {
    const s = song();
    s.project.operations.register(
      setMarkOperation(
        () => [s.keys, s.lead],
        () => env,
      ),
    );
    expect(() =>
      s.project.operations.call("score.setMark", { mark: "guitar.slide", noteIds: [s.ids(s.keys)[0]] } as never, { author: "agent" }),
    ).toThrow(/tab staff/);
    expect(s.project.cells.historyEntries.value).toHaveLength(0);
    expect(s.project.extension(marksExt).value.notes).toEqual({});
  });
});

describe("the other ways into the marks", () => {
  it("score.writeRange (and so propose_measures) carries no marks: an extra marks field changes nothing", () => {
    const s = song();
    s.project.operations.register(writeRangeOperation(() => env));
    try {
      s.project.operations.call(
        "score.writeRange",
        { clipId: s.keys.id, from: 0, to: 4, notes: [{ pitch: 60, start: 0, duration: 1, marks: { "guitar.slide": {} } }] } as never,
        { author: "agent" },
      );
    } catch {
      // an unknown field may be refused outright: either way nothing was written
    }
    expect(s.project.extension(marksExt).value.notes).toEqual({});
  });
});

describe("a part that stops being a guitar", () => {
  function marked() {
    const s = song();
    const [a, b, c] = s.ids(s.lead);
    project_edit(s.project, () => {
      setMark(s.project, [s.keys, s.lead], env, { mark: "guitar.bend", noteIds: [a], data: { semitones: 2 } });
      setMark(s.project, [s.keys, s.lead], env, { mark: "guitar.slide", noteIds: [b] });
      setMark(s.project, [s.keys, s.lead], env, { mark: "staccato", noteIds: [a] });
    });
    const switchTo = (instrument: InstrumentId) =>
      project_edit(s.project, () => {
        s.project.extension(partsExt).update((d) => {
          d[s.trackOf(s.lead)] = instrument;
        });
        syncScore(s.project, env);
      });
    return { ...s, a, b, c, switchTo };
  }
  const note = (clip: MidiProjectClip, i: number) => clip.midi.notes.value[i];

  it("keeps the marks in the data but neither sounds nor reports them; switching back restores them", () => {
    const s = marked();
    expect(note(s.lead, 0).expression?.pitch?.at(-1)?.value).toBe(200);
    s.switchTo("piano");
    expect(s.project.extension(marksExt).value.notes[s.a]).toEqual({ "guitar.bend": { semitones: 2 }, staccato: {} }); // still there
    expect(note(s.lead, 0).expression?.pitch).toBeUndefined(); // no longer sounds
    expect(effectiveMarks(s.project).notes[s.a]).toEqual({ staccato: {} });
    expect(effectiveMarks(s.project).notes[s.b]).toBeUndefined();
    s.switchTo("guitar");
    expect(note(s.lead, 0).expression?.pitch?.at(-1)?.value).toBe(200); // back
    expect(effectiveMarks(s.project).notes[s.b]).toEqual({ "guitar.slide": {} });
  });
  it("does not show them to an agent reading the score, and leaves them out of an export", () => {
    const s = marked();
    s.project.operations.register(readOperation(() => env));
    const read = () => s.project.operations.call("score.read", {}) as string;
    expect(read()).toMatch(/guitar m1: C4 q \{bend whole tone/);
    s.switchTo("piano");
    expect(read()).not.toMatch(/bend whole tone|slide to next note/);
    expect(exportScore(s.project).xml).not.toMatch(/<bend>|<slide/);
    s.switchTo("guitar");
    expect(exportScore(s.project).xml).toMatch(/<bend>/);
  });
  it("is defensive about a project saved with the marks already on a piano", () => {
    const s = song();
    const id = s.ids(s.keys)[0];
    s.project.extension(marksExt).set({ notes: { [id]: { "guitar.vibrato": {} } }, ranges: [], settings: {} });
    syncScore(s.project, env);
    expect(s.keys.midi.notes.value[0].expression).toBeUndefined(); // nothing sounds
    expect(effectiveMarks(s.project).notes[id]).toBeUndefined();
    expect(s.project.extension(marksExt).value.notes[id]).toEqual({ "guitar.vibrato": {} }); // nothing lost
  });
});

function project_edit(project: Project, fn: () => void) {
  project.edit("test", fn, { author: "you" });
}
