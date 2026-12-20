import { describe, expect, it } from "vitest";
import type { Project } from "@audiorective/daw/project";
import { appRegistry, CHORD_MARK } from "../src/app-marks";
import {
  layersExt,
  marksExt,
  midiClipsOf,
  readOperation,
  readParts,
  setMarkOperation,
  syncScore,
  type MidiProjectClip,
} from "@audiorective/daw/score";
import { createScore } from "../src/templates";
import { BPS, guitarProject } from "./helpers";

const ENV = { registry: appRegistry(), beatsPerSecond: BPS };

function register(project: Project) {
  project.operations.register(setMarkOperation(midiClipsOf, () => ENV));
  project.operations.register(readOperation(() => ENV));
}
const call = (project: Project, args: object, author = "agent") => project.operations.call("score.setMark", args as never, { author });

describe("score.setMark", () => {
  it("marks notes as one undo step by the caller, and undo takes the sound back too", () => {
    const { project, clip, ids } = guitarProject();
    register(project);
    expect(project.operations.list().map((o) => o.name)).toEqual(expect.arrayContaining(["score.setMark", "score.read"]));

    call(project, { mark: "guitar.vibrato", noteIds: [ids[2]] });
    expect(project.extension(marksExt).value.notes[ids[2]]).toEqual({ "guitar.vibrato": {} });
    expect(clip.midi.notes.value[2].expression?.pitch?.length).toBeGreaterThan(5);
    expect(project.cells.historyEntries.value.map((e) => [e.author, e.side])).toEqual([["agent", "undo"]]);

    expect(project.undo({ author: "agent" }).status).toBe("applied");
    expect(project.extension(marksExt).value.notes[ids[2]]).toBeUndefined();
    expect(clip.midi.notes.value[2].expression).toBeUndefined();
  });

  it("an accent scales the velocity in the same step, and undo restores it", () => {
    const { project, clip, ids } = guitarProject();
    register(project);
    call(project, { mark: "accent", noteIds: [ids[0]] });
    expect(clip.midi.notes.value[0].velocity).toBeCloseTo(0.96, 4);
    expect(project.cells.historyEntries.value).toHaveLength(1);
    project.undo({ author: "agent" });
    expect(clip.midi.notes.value[0].velocity).toBe(0.8);
    expect(project.extension(layersExt).value).toEqual({});
  });

  it("clears a note mark and a range mark", () => {
    const { project, ids } = guitarProject();
    register(project);
    call(project, { mark: "staccato", noteIds: ids });
    call(project, { mark: "slur", range: { from: ids[0], to: ids[2] } });
    expect(project.extension(marksExt).value.ranges).toHaveLength(1);
    call(project, { mark: "staccato", noteIds: [ids[1]], clear: true });
    call(project, { mark: "slur", range: { from: ids[0], to: ids[2] }, clear: true });
    expect(Object.keys(project.extension(marksExt).value.notes)).toEqual([ids[0], ids[2]]);
    expect(project.extension(marksExt).value.ranges).toEqual([]);
  });

  it("rejects what it cannot place, and changes nothing", () => {
    const { project, ids } = guitarProject();
    register(project);
    const version = project.overview().version;
    expect(() => call(project, { mark: "nope", noteIds: ids })).toThrow(/Unknown mark "nope"/);
    expect(() => call(project, { mark: "guitar.bend", noteIds: ids, data: { semitones: "a lot" } })).toThrow(/integer/);
    expect(() => call(project, { mark: "guitar.bend", noteIds: ids })).toThrow(/required/);
    expect(() => call(project, { mark: "guitar.bend", noteIds: ids, data: { semitones: 3 } })).toThrow(/at most 2/);
    expect(() => call(project, { mark: "staccato", noteIds: ["note-999"] })).toThrow(/No such note/);
    expect(() => call(project, { mark: "staccato" })).toThrow(/needs noteIds/);
    expect(() => call(project, { mark: "staccato", range: { from: ids[0], to: ids[1] } })).toThrow(/not a range/);
    expect(() => call(project, { mark: "slur", noteIds: ids })).toThrow(/attaches to a range/);
    expect(() => call(project, { mark: "slur" })).toThrow(/needs a range/);
    expect(() => call(project, { mark: "slur", range: { from: ids[0], to: "note-999" } })).toThrow(/No such note/);
    expect(() => call(project, { mark: "staccato", noteIds: ids, data: { surprise: 1 } })).toThrow(/unknown property/);
    expect(project.overview().version).toBe(version);
  });

  it("keeps a range inside one part", () => {
    const { project } = createScore("quartet");
    register(project);
    const [one, two] = midiClipsOf(project).map((c) => c.midi.notes.value[0].id);
    expect(() => call(project, { mark: "slur", range: { from: one, to: two } })).toThrow(/same clip/);
  });

  it("drops a range mark when either end note is deleted, once it syncs", () => {
    const { project, clip, ids } = guitarProject();
    register(project);
    call(project, { mark: "slur", range: { from: ids[0], to: ids[2] } });
    call(project, { mark: "staccato", noteIds: [ids[1]] });
    project.applyEdits({
      expectedVersion: project.overview().version,
      label: "delete",
      author: "agent",
      ops: [{ type: "removeNotes", clip: { clipId: clip.id }, noteIds: [ids[2]] }],
    });
    expect(project.extension(marksExt).value.ranges).toHaveLength(1); // the delete alone leaves it
    project.edit("sync", () => syncScore(project, ENV), { author: "you" });
    expect(project.extension(marksExt).value.ranges).toEqual([]);
    expect(Object.keys(project.extension(marksExt).value.notes)).toEqual([ids[1]]);
  });
});

describe("an app-defined mark: the chord symbol", () => {
  it("is defined outside score/, checked by its schema, and set by an agent through score.setMark", () => {
    const { project } = createScore("satb");
    register(project);
    const [soprano] = readParts(project);
    const first = (project.tracks[0].clips[0] as MidiProjectClip).midi.notes.value[0];
    call(project, { mark: CHORD_MARK, noteIds: [first.id], data: { symbol: "C" } });
    expect(project.extension(marksExt).value.notes[first.id][CHORD_MARK]).toEqual({ symbol: "C" });
    expect(() => call(project, { mark: CHORD_MARK, noteIds: [first.id], data: { symbol: "X".repeat(20) } })).toThrow(/at most 12/);
    expect(() => call(project, { mark: CHORD_MARK, noteIds: [first.id] })).toThrow(/required/);
    const text = project.operations.call("score.read", {}) as string;
    expect(text).toContain(`soprano m1: C5 h {lyric 1 "Morn-" 2 "Eve-", chord C} @${first.id}`);
    expect(soprano.instrument).toBe("soprano");
    expect(project.cells.historyEntries.value.at(-1)?.author).toBe("agent");
  });

  it("does nothing to the sound", () => {
    const { project, clip, ids } = guitarProject();
    register(project);
    call(project, { mark: CHORD_MARK, noteIds: [ids[0]], data: { symbol: "Am7" } });
    expect(clip.midi.notes.value[0].expression).toBeUndefined();
    expect(clip.midi.notes.value[0].velocity).toBe(0.8);
  });
});

describe("score.read", () => {
  const read = (template: string) => {
    const { project } = createScore(template);
    register(project);
    return { project, text: project.operations.call("score.read", {}) as string };
  };

  it("lists the SATB template one line per measure per part, with chords-free voices and rests", () => {
    const { text } = read("satb");
    const lines = text.split("\n").filter((l) => /^(soprano|alto|tenor|bass) m\d+:/.test(l));
    expect(lines).toHaveLength(4 * 8);
    expect(lines.find((l) => l.startsWith("soprano m1:"))).toMatch(
      /^soprano m1: C5 h \{lyric 1 "Morn-" 2 "Eve-"\} @note-\d+ \| B4 h \{lyric 1 "ing" 2 "ning"\} @note-\d+$/,
    );
    expect(lines.find((l) => l.startsWith("soprano m5:"))).toBe("soprano m5: r w");
    expect(lines.find((l) => l.startsWith("bass m3:"))).toMatch(/^bass m3: D3 h @note-\d+ \| G2 h @note-\d+$/);
  });

  it("lists the guitar template with short values, sharps and the technique marks", () => {
    const { text } = read("guitar");
    expect(text).toMatch(/guitar m1: E2 e @note-\d+ \| B3 e/);
    expect(text).toContain("F#4 e");
    expect(text).toMatch(/guitar m5: D4 q \{bend whole tone\} @note-\d+ \| C4 e \{hammer-on or pull-off to next note\} @note-\d+/);
    expect(text).toMatch(/E4 q \{slide to next note\}/);
    expect(text).toMatch(/G3 e \{palm mute\} @note-\d+ \| G3 e \{palm mute\}/);
    expect(text).toMatch(/D4 h \{vibrato\}/);
    expect(text).toMatch(/guitar m7: r w/);
  });

  it("writes chords with +, ties with ~, and the two ends of a range mark", () => {
    const { project } = guitarProject(
      [
        { pitch: 60, start: 0, duration: 1 },
        { pitch: 64, start: 0, duration: 1 },
        { pitch: 67, start: 0, duration: 1 },
        { pitch: 62, start: 3, duration: 2 }, // across the bar line: a tie
      ],
      "piano",
    );
    register(project);
    const noteIds = (project.tracks[0].clips[0] as MidiProjectClip).midi.notes.value.map((n) => n.id);
    call(project, { mark: "slur", range: { from: noteIds[0], to: noteIds[3] } });
    call(project, { mark: "staccato", noteIds: [noteIds[0]] });
    const text = project.operations.call("score.read", {}) as string;
    expect(text).toContain(
      `piano-right m1: C4+E4+G4 q {staccato, slur begins} @${noteIds.slice(0, 3).join(",")} | r q | r q | D4 q~ {slur ends} @${noteIds[3]}`,
    );
    expect(text).toContain("piano-right m2: D4 q | r q | r h"); // the tied piece carries no marks or ID
  });

  it("can read one part", () => {
    const { project } = createScore("quartet");
    register(project);
    const parts = readParts(project);
    const text = project.operations.call("score.read", { clipId: parts[1].clipId }) as string;
    expect(text.split("\n").filter((l) => l.startsWith("violin m"))).toHaveLength(8);
    expect(text).not.toContain("viola m1");
    expect(() => project.operations.call("score.read", { clipId: "nope" })).toThrow(RangeError);
  });

  it("is a query: no undo step, and it cannot change the song", () => {
    const { project } = read("guitar");
    expect(project.cells.historyEntries.value).toEqual([]);
    expect(project.operations.list().find((o) => o.name === "score.read")?.readOnly).toBe(true);
  });
});
