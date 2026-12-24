import { effect } from "@audiorective/core";
import { describe, expect, test } from "vitest";
import { Project, type ProjectEditReceipt } from "../src/project";
import { releaseSelection, selectionFor, selectionsOf } from "../src/selection";

const pcm = () => ({ sampleRate: 100, channels: [new Float32Array(100)] });

/** Three audio clips on one track, a MIDI clip and a mixer, so edits by different writers can touch different things. */
function song() {
  const project = new Project({ bpm: 120 });
  const audio = project.addTrack("Audio", "audio");
  const keys = project.addTrack("Keys", "midi");
  const c1 = project.addAudioClip(audio.id, pcm(), 0).id;
  const c2 = project.addAudioClip(audio.id, pcm(), 4).id;
  const c3 = project.addAudioClip(audio.id, pcm(), 8).id;
  const midi = project.addMidiClip(keys.id, { duration: 4, notes: [{ id: "n1", pitch: 60, velocity: 0.5, start: 0, duration: 1 }] }, 0);
  const at = (id: string) => project.tracks.find((track) => track.clips.some((clip) => clip.id === id))!.clips.find((clip) => clip.id === id)!.time;
  const move = (author: string, id: string, time: number) =>
    project.edit(`${author} moves ${id}`, () => project.moveClip(id, audio.id, time), { author });
  return { project, audio, keys, c1, c2, c3, midi, at, move };
}
const applied = (receipt: ProjectEditReceipt) => {
  expect(receipt.status).toBe("applied");
  return receipt as Extract<ProjectEditReceipt, { status: "applied" }>;
};

describe("authors on edits", () => {
  test("applyEdits and edit record the author; receipts carry id and author", () => {
    const { project, c1, midi } = song();
    const receipt = applied(
      project.applyEdits({
        expectedVersion: project.cells.version.value,
        label: "Nudge",
        author: " ann ",
        ops: [{ type: "moveClip", clip: { clipId: c1 }, position: { atBeat: 2 } }],
      }),
    );
    expect(receipt.author).toBe("ann");
    expect(receipt.id).toBeTypeOf("string");
    project.edit("Edit note", () => midi.midi.edit((draft) => void (draft[0].pitch = 62)), { author: "bob" });
    project.edit("Anonymous", () => project.setTitle("T"));
    const entries = project.cells.historyEntries.value;
    expect(entries.map(({ label, author, side }) => [label, author, side])).toEqual([
      ["Anonymous", undefined, "undo"],
      ["Edit note", "bob", "undo"],
      ["Nudge", "ann", "undo"],
    ]);
    expect(entries[2].id).toBe(receipt.id);
    expect(new Set(entries.map(({ id }) => id)).size).toBe(3);
    expect(JSON.parse(JSON.stringify(entries))).toEqual(entries);
    const undone = applied(project.undo({ author: "ann" }));
    expect(undone).toMatchObject({ id: receipt.id, author: "ann" });
    const after = project.cells.historyEntries.value;
    expect(after.map(({ label, side }) => `${label}:${side}`)).toEqual(["Anonymous:undo", "Edit note:undo", "Nudge:redo"]);
    expect(after[2].id).toBe(receipt.id);
    expect(project.cells.history.value).toEqual({ undo: "Anonymous", redo: "Nudge" });
  });

  test("historyEntries lists the next step of each side first", () => {
    const project = new Project();
    const list = () => project.cells.historyEntries.value.map(({ label, side }) => `${label}:${side}`);
    for (const [label, author] of [
      ["A", "ann"],
      ["B", "bob"],
      ["C", "ann"],
    ])
      project.edit(label, () => void project.addTrack(label, "audio"), { author });
    expect(list()).toEqual(["C:undo", "B:undo", "A:undo"]);
    applied(project.undo({ author: "ann" }));
    applied(project.undo({ author: "ann" }));
    expect(list()).toEqual(["B:undo", "A:redo", "C:redo"]);
    const next = project.cells.historyEntries.value.find(({ side, author }) => side === "redo" && author === "ann");
    expect(applied(project.redo({ author: "ann" })).id).toBe(next?.id);
    project.dispose();
  });

  test("historyEntries is tracked", () => {
    const { project, c1, audio } = song();
    const seen: number[] = [];
    const stop = effect(() => void seen.push(project.cells.historyEntries.value.length));
    project.edit("Move", () => project.moveClip(c1, audio.id, 1));
    project.undo();
    stop();
    expect(seen).toEqual([0, 1, 1]);
  });

  test("an invalid author is rejected and changes nothing", () => {
    const { project, c1 } = song();
    const version = project.cells.version.value;
    for (const author of ["", "   ", 5 as unknown as string]) {
      const receipt = project.applyEdits({
        expectedVersion: version,
        label: "Nudge",
        author,
        ops: [{ type: "moveClip", clip: { clipId: c1 }, position: { atBeat: 2 } }],
      });
      expect(receipt).toMatchObject({ status: "rejected", code: "invalid-request", version });
      expect(() => project.edit("Nudge", () => project.setTitle("x"), { author })).toThrow(RangeError);
    }
    expect(project.cells.version.value).toBe(version);
    expect(project.title).not.toBe("x");
    expect(project.cells.historyEntries.value).toEqual([]);
    expect(project.undo({ author: " " })).toMatchObject({ status: "rejected", code: "invalid-request" });
  });
});

describe("undo and redo per author", () => {
  test("undoes another author's edit in the middle and keeps the rest undoable in either order", () => {
    const { project, c1, c2, c3, at, move } = song();
    move("A", c1, 1);
    move("B", c2, 5);
    move("A", c3, 9);
    const undone = applied(project.undo({ author: "B" }));
    expect(undone.author).toBe("B");
    expect([at(c1), at(c2), at(c3)]).toEqual([1, 4, 9]);
    expect(project.cells.history.value).toEqual({ undo: "A moves " + c3, redo: "B moves " + c2 });
    // The unnamed undo still takes the top edit, which is A's.
    applied(project.undo());
    expect([at(c1), at(c2), at(c3)]).toEqual([1, 4, 8]);
    applied(project.undo());
    expect([at(c1), at(c2), at(c3)]).toEqual([0, 4, 8]);
    // Redo per author, then the rest.
    applied(project.redo({ author: "A" })); // A's newest undone edit is c1
    expect([at(c1), at(c2), at(c3)]).toEqual([1, 4, 8]);
    applied(project.redo({ author: "B" }));
    expect([at(c1), at(c2), at(c3)]).toEqual([1, 5, 8]);
    applied(project.redo());
    expect([at(c1), at(c2), at(c3)]).toEqual([1, 5, 9]);
    expect(project.cells.historyEntries.value.every(({ side }) => side === "undo")).toBe(true);
  });

  test("the newest edit of an author wins, and the other direction works too", () => {
    const { project, c1, c2, c3, at, move } = song();
    move("A", c1, 1);
    move("B", c2, 5);
    move("A", c3, 9);
    applied(project.undo()); // A's c3
    applied(project.undo()); // B's c2
    applied(project.undo()); // A's c1
    expect([at(c1), at(c2), at(c3)]).toEqual([0, 4, 8]);
    // Redo stack, newest undone first: A c1, B c2, A c3. B's edit is redone out of order, then A's newest redo (c1).
    applied(project.redo({ author: "B" }));
    expect([at(c1), at(c2), at(c3)]).toEqual([0, 5, 8]);
    applied(project.redo({ author: "A" }));
    expect([at(c1), at(c2), at(c3)]).toEqual([1, 5, 8]);
    // Undo the older entries, then B's, from the top.
    applied(project.undo({ author: "A" }));
    applied(project.undo({ author: "B" }));
    expect([at(c1), at(c2), at(c3)]).toEqual([0, 4, 8]);
  });

  test("a later edit of the same thing makes it a conflict that changes nothing", () => {
    const { project, c1, c2, at, move } = song();
    move("B", c2, 5);
    move("A", c2, 6);
    const version = project.cells.version.value;
    const history = project.cells.historyEntries.value;
    const receipt = project.undo({ author: "B" });
    expect(receipt).toMatchObject({ status: "conflict", version });
    expect(at(c2)).toBe(6);
    expect(project.cells.historyEntries.value).toEqual(history);
    expect(c1).toBeTruthy();
    applied(project.undo({ author: "A" }));
    applied(project.undo({ author: "B" }));
    expect(at(c2)).toBe(4);
  });

  test("with no edit by that author the existing codes are returned", () => {
    const { project, c1, move } = song();
    expect(project.undo({ author: "A" })).toMatchObject({ status: "rejected", code: "nothing-to-undo" });
    expect(project.redo({ author: "A" })).toMatchObject({ status: "rejected", code: "nothing-to-redo" });
    move("A", c1, 1);
    expect(project.undo({ author: "B" })).toMatchObject({ status: "rejected", code: "nothing-to-undo" });
    expect(project.cells.historyEntries.value).toHaveLength(1);
  });

  test("expectedVersion still guards a per-author undo", () => {
    const { project, c1, c2, move } = song();
    move("A", c1, 1);
    const stale = project.cells.version.value;
    move("B", c2, 5);
    expect(project.undo({ author: "A", expectedVersion: stale })).toMatchObject({ status: "conflict" });
  });

  test("mixed key types: mixer value, notes, a clip move and a new track", () => {
    const { project, audio, c1, midi, at, move } = song();
    const state = () => ({
      volume: project.tracks.find((track) => track.id === audio.id)!.volume,
      pitch: midi.midi.notes.value[0].pitch,
      tracks: project.tracks.length,
      c1: at(c1),
    });
    project.edit("A volume", () => project.setTrackVolume(audio.id, 0.25), { author: "A" });
    project.edit("B note", () => midi.midi.edit((draft) => void (draft[0].pitch = 67)), { author: "B" });
    move("C", c1, 3);
    project.edit("D track", () => project.addTrack("New", "audio"), { author: "D" });
    project.edit("E title", () => project.setTitle("Later"), { author: "E" });
    expect(state()).toEqual({ volume: 0.25, pitch: 67, tracks: 3, c1: 3 });
    applied(project.undo({ author: "A" }));
    expect(state()).toEqual({ volume: 1, pitch: 67, tracks: 3, c1: 3 });
    applied(project.undo({ author: "B" }));
    expect(state()).toEqual({ volume: 1, pitch: 60, tracks: 3, c1: 3 });
    applied(project.undo({ author: "C" }));
    expect(state()).toEqual({ volume: 1, pitch: 60, tracks: 3, c1: 0 });
    applied(project.undo({ author: "D" }));
    expect(state()).toEqual({ volume: 1, pitch: 60, tracks: 2, c1: 0 });
    expect(project.title).toBe("Later");
    // Back again, in another order, and the entries above stay undoable.
    applied(project.redo({ author: "D" }));
    applied(project.redo({ author: "A" }));
    expect(state()).toEqual({ volume: 0.25, pitch: 60, tracks: 3, c1: 0 });
    applied(project.undo({ author: "E" }));
    expect(project.title).not.toBe("Later");
  });

  test("an edit that touched a track conflicts when a later edit used that track", () => {
    const { project, audio, c1 } = song();
    let added = "";
    project.edit("A adds", () => (added = project.addTrack("New", "audio").id), { author: "A" });
    project.edit("B volume", () => project.setTrackVolume(added, 0.5), { author: "B" });
    const version = project.cells.version.value;
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict", version });
    expect(project.tracks.map(({ id }) => id)).toContain(added);
    // Nothing used the track after this one, so its add can be taken back out of order.
    project.edit("C adds", () => project.addTrack("Other", "audio"), { author: "C" });
    project.edit("D moves", () => project.moveClip(c1, audio.id, 2), { author: "D" });
    applied(project.undo({ author: "C" }));
    expect(project.tracks).toHaveLength(3);
    applied(project.undo({ author: "D" }));
    applied(project.undo({ author: "B" }));
    applied(project.undo({ author: "A" }));
    expect(project.tracks).toHaveLength(2);
  });

  test("without author, undo and redo behave as before and a new edit clears redo", () => {
    const { project, c1, c2, at, move } = song();
    move("A", c1, 1);
    move("B", c2, 5);
    applied(project.undo());
    expect(at(c2)).toBe(4);
    expect(project.cells.historyEntries.value.map(({ side }) => side)).toEqual(["undo", "redo"]);
    move("A", c1, 2);
    expect(project.cells.historyEntries.value.map(({ side }) => side)).toEqual(["undo", "undo"]);
    expect(project.redo()).toMatchObject({ status: "rejected", code: "nothing-to-redo" });
  });
});

describe("a selection per writer", () => {
  test("writers select independently and the shared selection is unaffected", () => {
    const { project, c1, c2 } = song();
    const shared = selectionFor(project);
    expect(shared.writer).toBeNull();
    const ann = selectionFor(project, "ann");
    const bob = selectionFor(project, "bob");
    expect(selectionFor(project, "ann")).toBe(ann);
    expect(ann).not.toBe(shared);
    expect(ann.writer).toBe("ann");
    ann.selectClips([c1]);
    bob.selectClips([c2]);
    expect(ann.state.value.clipIds).toEqual([c1]);
    expect(bob.state.value.clipIds).toEqual([c2]);
    expect(shared.state.value.clipIds).toEqual([]);
    shared.selectClips([c2]);
    expect(ann.state.value.clipIds).toEqual([c1]);
    expect(() => selectionFor(project, " ")).toThrow(RangeError);
  });

  test("deleting a clip prunes it from every writer", () => {
    const { project, c1, c2 } = song();
    const shared = selectionFor(project);
    const ann = selectionFor(project, "ann");
    const bob = selectionFor(project, "bob");
    for (const selection of [shared, ann, bob]) selection.selectClips([c1, c2]);
    project.removeClip(c1);
    for (const selection of [shared, ann, bob]) expect(selection.state.value.clipIds).toEqual([c2]);
  });

  test("selectionsOf tracks named writers only, until releaseSelection", () => {
    const { project, c1, c2 } = song();
    const view = selectionsOf(project);
    expect(selectionsOf(project)).toBe(view);
    expect(view.value).toEqual({});
    const seen: string[][] = [];
    const stop = effect(() => void seen.push(Object.keys(view.value)));
    selectionFor(project).selectClips([c1]);
    const ann = selectionFor(project, "ann");
    ann.selectClips([c2]);
    expect(view.value.ann.clipIds).toEqual([c2]);
    expect(Object.keys(view.value)).toEqual(["ann"]);
    ann.clear();
    // Cleared, but still listed until released.
    expect(view.value.ann.clipIds).toEqual([]);
    expect(JSON.parse(JSON.stringify(view.value))).toEqual(view.value);
    expect(releaseSelection(project, "ann")).toBe(true);
    expect(view.value).toEqual({});
    expect(releaseSelection(project, "ann")).toBe(false);
    stop();
    expect(seen.at(0)).toEqual([]);
    expect(seen.at(-1)).toEqual([]);
    expect(seen.some((keys) => keys.includes("ann"))).toBe(true);
    // A released writer starts fresh.
    expect(selectionFor(project, "ann").state.value.clipIds).toEqual([]);
  });
});

describe("a live pointer per writer", () => {
  test("point sets and clears the pointer, notifying once per real change", () => {
    const { project, audio, c1 } = song();
    const ann = selectionFor(project, "ann");
    expect(ann.state.value.pointer).toBeNull();
    const seen: unknown[] = [];
    const stop = effect(() => void seen.push(ann.state.value.pointer));
    ann.selectClips([c1]);
    const afterSelect = seen.length;
    ann.point({ trackId: audio.id, beat: 2 });
    ann.point({ trackId: audio.id, beat: 2 });
    ann.point({ trackId: null, beat: 2 });
    ann.point({ trackId: null, beat: 2.5 });
    ann.point(null);
    ann.point(null);
    stop();
    expect(seen.slice(afterSelect)).toEqual([{ trackId: audio.id, beat: 2 }, { trackId: null, beat: 2 }, { trackId: null, beat: 2.5 }, null]);
    expect(seen.length - afterSelect).toBe(4);
    ann.point({ trackId: audio.id, beat: 0 });
    expect(Object.isFrozen(ann.state.value.pointer)).toBe(true);
    expect(ann.state.value.clipIds).toEqual([c1]);
    expect(JSON.parse(JSON.stringify(ann.state.value)).pointer).toEqual({ trackId: audio.id, beat: 0 });
  });

  test("an invalid pointer throws and changes nothing", () => {
    const { project, audio } = song();
    const ann = selectionFor(project, "ann");
    ann.point({ trackId: audio.id, beat: 1 });
    expect(() => ann.point({ trackId: "nope", beat: 1 })).toThrow(new RangeError("ProjectSelection pointer needs an existing track."));
    for (const beat of [-1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => ann.point({ trackId: null, beat })).toThrow(new RangeError("ProjectSelection pointer needs a finite beat >= 0."));
    expect(ann.state.value.pointer).toEqual({ trackId: audio.id, beat: 1 });
  });

  test("removing the pointer's track nulls it, and the ruler pointer stays", () => {
    const { project, audio, keys } = song();
    const ann = selectionFor(project, "ann");
    const bob = selectionFor(project, "bob");
    ann.point({ trackId: keys.id, beat: 3 });
    bob.point({ trackId: audio.id, beat: 3 });
    const ruler = selectionFor(project, "cy");
    ruler.point({ trackId: null, beat: 3 });
    project.removeTrack(keys.id);
    expect(ann.state.value.pointer).toBeNull();
    expect(bob.state.value.pointer).toEqual({ trackId: audio.id, beat: 3 });
    expect(ruler.state.value.pointer).toEqual({ trackId: null, beat: 3 });
  });

  test("the pointer is per writer, shows in selectionsOf, and clear() clears it", () => {
    const { project, audio, c1 } = song();
    const shared = selectionFor(project);
    const ann = selectionFor(project, "ann");
    const bob = selectionFor(project, "bob");
    ann.selectClips([c1]);
    ann.point({ trackId: audio.id, beat: 4 });
    expect(shared.state.value.pointer).toBeNull();
    expect(bob.state.value.pointer).toBeNull();
    expect(selectionsOf(project).value.ann.pointer).toEqual({ trackId: audio.id, beat: 4 });
    const seen: unknown[] = [];
    const stop = effect(() => void seen.push(selectionsOf(project).value.ann.pointer));
    ann.point({ trackId: audio.id, beat: 5 });
    ann.clear();
    stop();
    expect(seen).toEqual([{ trackId: audio.id, beat: 4 }, { trackId: audio.id, beat: 5 }, null]);
    expect(ann.state.value).toMatchObject({ clipIds: [], pointer: null });
  });
});
