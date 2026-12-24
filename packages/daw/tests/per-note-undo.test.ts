import { describe, expect, test } from "vitest";
import { Project, defineExtension, type MidiClip, type ProjectEditReceipt } from "../src";

const applied = (receipt: ProjectEditReceipt) => {
  expect(receipt.status).toBe("applied");
  return receipt as Extract<ProjectEditReceipt, { status: "applied" }>;
};
const note = (id: string, start: number, pitch = 60) => ({ id, pitch, velocity: 0.5, start, duration: 1 });

/** One MIDI clip with four notes, which several authors then edit. */
function song() {
  const project = new Project({ bpm: 120 });
  const keys = project.addTrack("Keys", "midi");
  const clip = project.addMidiClip(keys.id, { duration: 16, notes: [note("a", 0), note("b", 1), note("c", 2), note("d", 3)] }, 0);
  const pitches = (target: MidiClip = clip) => Object.fromEntries(target.midi.notes.value.map((item) => [item.id, item.pitch]));
  const edit = (author: string, label: string, recipe: (draft: Parameters<Parameters<MidiClip["midi"]["edit"]>[0]>[0]) => void) =>
    project.edit(label, () => clip.midi.edit(recipe), { author });
  return { project, keys, clip, pitches, edit };
}

describe("per-note undo", () => {
  test("two authors edit different notes of one clip: each undoes out of order and the other's edit survives", () => {
    const { project, clip, pitches, edit } = song();
    edit("A", "A retunes a", (draft) => void (draft.find((item) => item.id === "a")!.pitch = 70));
    edit("B", "B retunes c", (draft) => void (draft.find((item) => item.id === "c")!.pitch = 72));
    applied(project.undo({ author: "A" }));
    expect(pitches()).toEqual({ a: 60, b: 60, c: 72, d: 60 });
    applied(project.undo({ author: "B" }));
    expect(pitches()).toEqual({ a: 60, b: 60, c: 60, d: 60 });
    applied(project.redo({ author: "A" }));
    expect(pitches()).toEqual({ a: 70, b: 60, c: 60, d: 60 });
    applied(project.redo({ author: "B" }));
    expect(pitches()).toEqual({ a: 70, b: 60, c: 72, d: 60 });
    expect(clip.midi.notes.value.map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
  });

  test("both edit the same note: the earlier undo is a conflict and nothing changes", () => {
    const { project, pitches, edit } = song();
    edit("A", "A retunes b", (draft) => void (draft.find((item) => item.id === "b")!.pitch = 70));
    edit("B", "B retunes b", (draft) => void (draft.find((item) => item.id === "b")!.pitch = 75));
    const version = project.cells.version.value;
    const history = project.cells.historyEntries.value;
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict", version });
    expect(pitches().b).toBe(75);
    expect(project.cells.historyEntries.value).toEqual(history);
    applied(project.undo({ author: "B" }));
    applied(project.undo({ author: "A" }));
    expect(pitches().b).toBe(60);
  });

  test("a later edit that removed the note an entry changed is a conflict", () => {
    const { project, pitches, edit } = song();
    edit("A", "A retunes b", (draft) => void (draft.find((item) => item.id === "b")!.pitch = 70));
    edit("B", "B deletes b", (draft) => void draft.splice(1, 1));
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict" });
    expect(pitches()).toEqual({ a: 60, c: 60, d: 60 });
  });

  test("an entry that added notes and one that removed notes undo out of order around another author's edit", () => {
    const { project, clip, pitches, edit } = song();
    edit("A", "A adds e and f", (draft) => void draft.push(note("e", 4, 64) as never, note("f", 5, 65) as never));
    edit("B", "B retunes a", (draft) => void (draft.find((item) => item.id === "a")!.pitch = 71));
    edit("C", "C removes d", (draft) => void draft.splice(3, 1));
    applied(project.undo({ author: "A" }));
    expect(pitches()).toEqual({ a: 71, b: 60, c: 60 });
    applied(project.undo({ author: "C" }));
    expect(pitches()).toEqual({ a: 71, b: 60, c: 60, d: 60 });
    expect(clip.midi.notes.value.map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
    applied(project.redo({ author: "A" }));
    expect(pitches()).toEqual({ a: 71, b: 60, c: 60, d: 60, e: 64, f: 65 });
    applied(project.redo({ author: "C" }));
    expect(pitches()).toEqual({ a: 71, b: 60, c: 60, e: 64, f: 65 });
    applied(project.undo({ author: "B" }));
    expect(pitches()).toEqual({ a: 60, b: 60, c: 60, e: 64, f: 65 });
  });

  test("undoing an add conflicts when a later edit changed the added note", () => {
    const { project, pitches, edit } = song();
    edit("A", "A adds e", (draft) => void draft.push(note("e", 4, 64) as never));
    edit("B", "B retunes e", (draft) => void (draft.find((item) => item.id === "e")!.pitch = 66));
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict" });
    expect(pitches().e).toBe(66);
  });

  test("a removed note comes back with its id and the notes around it stay as they are now", () => {
    const { project, clip, pitches, edit } = song();
    edit("A", "A removes b", (draft) => void draft.splice(1, 1));
    edit("B", "B moves c", (draft) => void (draft.find((item) => item.id === "c")!.start = 2.5));
    applied(project.undo({ author: "A" }));
    expect(clip.midi.notes.value.map((item) => [item.id, item.start])).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 2.5],
      ["d", 3],
    ]);
    expect(pitches().b).toBe(60);
  });

  test("a note put back by hand is not doubled when the removal is undone", () => {
    const { project, clip, edit } = song();
    const list = () => clip.midi.notes.value.map((item) => `${item.id}:${item.pitch}@${item.start}`);
    edit("A", "A removes b", (draft) => void draft.splice(1, 1));
    edit("B", "B puts one back", (draft) => void draft.push(note("new", 1) as never));
    const now = list();
    const history = project.cells.historyEntries.value;
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict" });
    expect(list()).toEqual(now);
    expect(project.cells.historyEntries.value).toEqual(history);
    // Once B's note is gone, A's step applies again.
    applied(project.undo({ author: "B" }));
    applied(project.undo({ author: "A" }));
    expect(list()).toEqual(["a:60@0", "b:60@1", "c:60@2", "d:60@3"]);
  });

  test("a step that moves a note back, or adds it again on redo, conflicts when the place was taken", () => {
    const { project, clip, edit } = song();
    const at = (start: number, pitch = 60) => clip.midi.notes.value.filter((item) => item.start === start && item.pitch === pitch).length;
    edit("A", "A moves b", (draft) => void (draft.find((item) => item.id === "b")!.start = 8));
    edit("B", "B fills the gap", (draft) => void draft.push(note("new", 1) as never));
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict" });
    expect([at(1), at(8)]).toEqual([1, 1]);

    edit("A", "A adds e", (draft) => void draft.push(note("e", 12) as never));
    applied(project.undo({ author: "A" }));
    clip.midi.edit((draft) => void draft.push(note("late", 12) as never));
    expect(project.redo({ author: "A" })).toMatchObject({ status: "conflict" });
    expect(at(12)).toBe(1);
  });

  test("notes nearby, and notes that were already doubled, do not block a step", () => {
    const { project, clip, edit } = song();
    const list = () => clip.midi.notes.value.map((item) => item.id);
    clip.midi.edit((draft) => void draft.push(note("twin", 1) as never));
    edit("A", "A removes b", (draft) => void draft.splice(1, 1));
    edit(
      "B",
      "B adds others",
      (draft) => void draft.push(note("up", 1, 61) as never, note("after", 1.5) as never, { ...note("ch", 1), channel: 5 } as never),
    );
    applied(project.undo({ author: "A" }));
    expect([...list()].sort()).toEqual(["a", "after", "b", "c", "ch", "d", "twin", "up"]);
  });

  test("a linked clip shares the list: out-of-order undo patches both clips once", () => {
    const { project, keys, clip, pitches, edit } = song();
    const copy = project.duplicateClip(clip.id, 16, { trackId: keys.id, linked: true }) as MidiClip;
    edit("A", "A retunes a", (draft) => void (draft.find((item) => item.id === "a")!.pitch = 70));
    project.edit("B retunes d", () => copy.midi.edit((draft) => void (draft.find((item) => item.id === "d")!.pitch = 74)), { author: "B" });
    applied(project.undo({ author: "A" }));
    expect(pitches()).toEqual({ a: 60, b: 60, c: 60, d: 74 });
    expect(pitches(copy)).toEqual({ a: 60, b: 60, c: 60, d: 74 });
    expect(copy.midi).toBe(clip.midi);
    applied(project.redo({ author: "A" }));
    expect(pitches(copy)).toEqual({ a: 70, b: 60, c: 60, d: 74 });
    project.edit("B retunes a", () => copy.midi.edit((draft) => void (draft.find((item) => item.id === "a")!.pitch = 80)), { author: "B" });
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict" });
  });

  test("an entry that changed a note and moved the clip conflicts when the clip moved again", () => {
    const { project, keys, clip, pitches } = song();
    project.edit(
      "A moves and retunes",
      () => {
        project.moveClip(clip.id, keys.id, 20);
        clip.midi.edit((draft) => void (draft[0].pitch = 70));
      },
      { author: "A" },
    );
    project.edit("B moves", () => project.moveClip(clip.id, keys.id, 40), { author: "B" });
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict" });
    expect(clip.time).toBe(40);
    expect(pitches().a).toBe(70);
    // Without the later move, the same entry still undoes with a note edit by someone else in between.
    applied(project.undo({ author: "B" }));
    project.edit("C retunes d", () => clip.midi.edit((draft) => void (draft.find((item) => item.id === "d")!.pitch = 74)), { author: "C" });
    applied(project.undo({ author: "A" }));
    expect(clip.time).toBe(0);
    expect(pitches()).toEqual({ a: 60, b: 60, c: 60, d: 74 });
  });

  test("the plain undo() with no author still steps the newest entry and expectedVersion still guards", () => {
    const { project, pitches, edit } = song();
    edit("A", "A retunes a", (draft) => void (draft.find((item) => item.id === "a")!.pitch = 70));
    const stale = project.cells.version.value;
    edit("B", "B retunes c", (draft) => void (draft.find((item) => item.id === "c")!.pitch = 72));
    expect(project.undo({ author: "A", expectedVersion: stale })).toMatchObject({ status: "conflict" });
    applied(project.undo());
    expect(pitches()).toEqual({ a: 70, b: 60, c: 60, d: 60 });
  });
});

describe("per-key extension undo", () => {
  const settings = defineExtension({ id: "test.settings", defaultValue: (): Record<string, number> => ({}) });
  const list = defineExtension({ id: "test.list", defaultValue: (): number[] => [] });

  test("different keys: each author's undo applies and the other's key survives", () => {
    const project = new Project({ bpm: 120 });
    const handle = project.extension(settings);
    project.edit("seed", () => handle.set({ x: 1, y: 1 }));
    project.edit("A sets x", () => handle.update((draft) => void (draft.x = 2)), { author: "A" });
    project.edit("B sets y", () => handle.update((draft) => void (draft.y = 3)), { author: "B" });
    applied(project.undo({ author: "A" }));
    expect(handle.value).toEqual({ x: 1, y: 3 });
    applied(project.redo({ author: "A" }));
    expect(handle.value).toEqual({ x: 2, y: 3 });
    applied(project.undo({ author: "B" }));
    expect(handle.value).toEqual({ x: 2, y: 1 });
  });

  test("the edit that first created the record undoes after later edits were undone key by key", () => {
    const project = new Project({ bpm: 120 });
    const handle = project.extension(settings);
    // No record exists before this edit, so it is compared whole; the later undos rebuild the record object.
    project.edit("create", () => handle.set({ x: 1, w: 1 }), { author: "A" });
    project.edit("add y", () => handle.update((draft) => void (draft.y = 2)), { author: "A" });
    // Removing and restoring a key moves it to the end, so the restored record has another key order.
    project.edit("drop x", () => handle.update((draft) => void delete draft.x), { author: "A" });
    applied(project.undo({ author: "A" }));
    applied(project.undo({ author: "A" }));
    expect(handle.value).toEqual({ x: 1, w: 1 });
    expect(Object.keys(handle.value)).toEqual(["w", "x"]);
    applied(project.undo({ author: "A" }));
    expect(handle.value).toEqual({});
    applied(project.redo({ author: "A" }));
    expect(handle.value).toEqual({ x: 1, w: 1 });
  });

  test("an added key is removed on undo and a removed key comes back", () => {
    const project = new Project({ bpm: 120 });
    const handle = project.extension(settings);
    project.edit("seed", () => handle.set({ x: 1, y: 1 }));
    project.edit("A adds z", () => handle.update((draft) => void (draft.z = 9)), { author: "A" });
    project.edit("B removes y", () => handle.update((draft) => void delete draft.y), { author: "B" });
    applied(project.undo({ author: "A" }));
    expect(handle.value).toEqual({ x: 1 });
    applied(project.undo({ author: "B" }));
    expect(handle.value).toEqual({ x: 1, y: 1 });
  });

  test("the same key: the earlier undo is a conflict and nothing changes", () => {
    const project = new Project({ bpm: 120 });
    const handle = project.extension(settings);
    project.edit("seed", () => handle.set({ x: 1, y: 1 }));
    project.edit("A sets x", () => handle.update((draft) => void (draft.x = 2)), { author: "A" });
    project.edit("B sets x", () => handle.update((draft) => void (draft.x = 5)), { author: "B" });
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict" });
    expect(handle.value).toEqual({ x: 5, y: 1 });
  });

  test("non-object data keeps the whole-record check", () => {
    const project = new Project({ bpm: 120 });
    const handle = project.extension(list);
    project.edit("A pushes", () => handle.set([1]), { author: "A" });
    project.edit("B pushes", () => handle.set([1, 2]), { author: "B" });
    expect(project.undo({ author: "A" })).toMatchObject({ status: "conflict" });
    expect(handle.value).toEqual([1, 2]);
    applied(project.undo({ author: "B" }));
    applied(project.undo({ author: "A" }));
    expect(handle.value).toEqual([]);
  });
});
