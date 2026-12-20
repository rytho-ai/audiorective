import { Cell, effect } from "@audiorective/core";
import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import { releaseSelection, selectionFor, selectionsOf } from "../src/selection";

function song() {
  const project = new Project({ bpm: 120 });
  const audio = project.addTrack("Vocals", "audio");
  const midi = project.addTrack("Keys", "midi");
  const vocal = project.addAudioClip(audio.id, { sampleRate: 100, channels: [new Float32Array(100)] }, 0);
  const keys = project.addMidiClip(
    midi.id,
    {
      duration: 4,
      notes: [
        { id: "n1", pitch: 60, velocity: 0.5, start: 0, duration: 1 },
        { id: "n2", pitch: 62, velocity: 0.5, start: 1, duration: 1 },
      ],
    },
    0,
  );
  return { project, audio, midi, vocal, keys, selection: selectionFor(project) };
}

describe("ProjectSelection", () => {
  it("is one shared object per Project", () => {
    const { project, selection, vocal } = song();
    expect(selectionFor(project)).toBe(selection);
    selection.selectClips([vocal.id]);
    expect(selectionFor(project).state.value.clipIds).toEqual([vocal.id]);
    expect(selectionFor(new Project()).state.value.clipIds).toEqual([]);
  });

  it("selects clips with their track, toggles, and is JSON-serializable", () => {
    const { selection, audio, vocal, keys } = song();
    selection.selectClips([vocal.id]);
    selection.toggleClip(keys.id);
    expect(JSON.parse(JSON.stringify(selection.state.value))).toEqual({
      trackId: audio.id,
      clipIds: [vocal.id, keys.id],
      openClipId: null,
      noteIds: [],
      notes: [],
      range: null,
      pointer: null,
    });
    selection.toggleClip(vocal.id);
    expect(selection.state.value.clipIds).toEqual([keys.id]);
  });

  it("does not change the Project version, undo history or saved content", () => {
    const { project, selection, vocal } = song();
    const version = project.cells.version.value;
    selection.selectClips([vocal.id]);
    selection.selectRange({ startBeat: 0, endBeat: 4 });
    expect(project.cells.version.value).toBe(version);
    expect(project.cells.history.value).toEqual({});
  });

  it("drops deleted content for good, even when undo restores the content", () => {
    const { project, selection, vocal, keys, midi } = song();
    selection.selectClips([vocal.id, keys.id]);
    selection.selectTrack(midi.id);
    selection.openClip(keys.id);
    selection.selectNotes(["n1", "n2"]);
    keys.midi.edit((notes) => void notes.splice(1, 1));
    expect(selection.state.value.noteIds).toEqual(["n1"]);
    project.edit("Delete", () => project.removeClip(keys.id));
    expect(selection.state.value).toMatchObject({ clipIds: [vocal.id], openClipId: null, noteIds: [] });
    project.undo();
    expect(selection.state.value).toMatchObject({ clipIds: [vocal.id], openClipId: null, noteIds: [] });
    project.removeTrack(midi.id);
    expect(selection.state.value.trackId).toBeNull();
  });

  it("keeps a note removed by undo out of the selection after redo", () => {
    const { project, selection, keys } = song();
    selection.openClip(keys.id);
    project.edit("Add", () => keys.midi.edit((notes) => void notes.push({ id: "n3", pitch: 64, velocity: 0.5, start: 2, duration: 1, channel: 0 })));
    selection.selectNotes(["n3"]);
    project.undo();
    expect(selection.state.value.noteIds).toEqual([]);
    project.redo();
    expect(selection.state.value.noteIds).toEqual([]);
  });

  it("keeps a clip selected through split, which keeps its ID", () => {
    const { project, selection, keys } = song();
    selection.selectClips([keys.id]);
    const [left] = project.splitClip(keys.id, 2);
    expect(selection.state.value.clipIds).toEqual([left.id]);
  });

  it("clears notes when another clip opens, and clears everything", () => {
    const { selection, keys, vocal } = song();
    selection.openClip(keys.id);
    selection.selectNotes(["n1"]);
    selection.openClip(vocal.id);
    expect(selection.state.value).toMatchObject({ openClipId: vocal.id, noteIds: [] });
    selection.clear();
    expect(selection.state.value).toEqual({ trackId: null, clipIds: [], openClipId: null, noteIds: [], notes: [], range: null, pointer: null });
  });

  it("rejects content that does not exist", () => {
    const { selection, keys } = song();
    expect(() => selection.selectClips(["nope"])).toThrow(/existing clips/);
    expect(() => selection.toggleClip("nope")).toThrow(/existing clips/);
    expect(() => selection.selectTrack("nope")).toThrow(/existing track/);
    expect(() => selection.openClip("nope")).toThrow(/existing clip/);
    expect(() => selection.selectNotes(["n1"])).toThrow(/open MIDI clip/);
    selection.openClip(keys.id);
    expect(() => selection.selectNotes(["nope"])).toThrow(/existing notes/);
    expect(() => selection.selectRange({ startBeat: 2, endBeat: 1 })).toThrow(/startBeat/);
  });

  it("notifies once per real change and not for unrelated edits", () => {
    const { project, selection, vocal, audio } = song();
    const seen: unknown[] = [];
    const stop = effect(() => void seen.push(selection.state.value));
    seen.length = 0;
    selection.selectClips([vocal.id]);
    expect(seen).toHaveLength(1);
    selection.selectClips([vocal.id]);
    project.setTrackVolume(audio.id, 0.5);
    expect(seen).toHaveLength(seen.length);
    const count = seen.length;
    project.setTrackVolume(audio.id, 0.25);
    expect(seen).toHaveLength(count);
    project.removeClip(vocal.id);
    expect(seen).toHaveLength(count + 1);
    stop();
  });
});

describe("ProjectSelection created inside an effect", () => {
  it("keeps pruning after that effect re-runs", () => {
    const { project, vocal } = song();
    const fresh = new Project();
    const track = fresh.addTrack("A", "audio");
    const clip = fresh.addAudioClip(track.id, { sampleRate: 100, channels: [new Float32Array(10)] }, 0);
    const tick = new Cell(0);
    const stop = effect(() => {
      void tick.value;
      selectionFor(fresh);
    });
    selectionFor(fresh).selectClips([clip.id]);
    tick.value = 1;
    fresh.removeClip(clip.id);
    expect(selectionFor(fresh).state.value.clipIds).toEqual([]);
    stop();
    expect(project.tracks[0].clips[0]).toBe(vocal);
  });
});

describe("ProjectSelection notes across clips", () => {
  function twoClips() {
    const base = song();
    const second = base.project.addMidiClip(base.midi.id, { duration: 4, notes: [{ id: "m1", pitch: 64, velocity: 0.5, start: 0, duration: 1 }] }, 8);
    return { ...base, second };
  }

  it("selects notes in two clips, in order, without touching the open clip", () => {
    const { selection, keys, second } = twoClips();
    selection.selectClipNotes([
      { clipId: keys.id, noteId: "n2" },
      { clipId: second.id, noteId: "m1" },
      { clipId: keys.id, noteId: "n2" },
    ]);
    expect(selection.state.value.notes).toEqual([
      { clipId: keys.id, noteId: "n2" },
      { clipId: second.id, noteId: "m1" },
    ]);
    expect(selection.state.value).toMatchObject({ openClipId: null, noteIds: [] });
    expect(JSON.parse(JSON.stringify(selection.state.value)).notes).toHaveLength(2);
    selection.toggleClipNote({ clipId: keys.id, noteId: "n1" });
    selection.toggleClipNote({ clipId: keys.id, noteId: "n2" });
    expect(selection.state.value.notes).toEqual([
      { clipId: second.id, noteId: "m1" },
      { clipId: keys.id, noteId: "n1" },
    ]);
  });

  it("states one rule: noteIds is the notes of the open clip", () => {
    const { selection, keys, second } = twoClips();
    selection.selectClipNotes([
      { clipId: second.id, noteId: "m1" },
      { clipId: keys.id, noteId: "n1" },
    ]);
    selection.openClip(keys.id);
    expect(selection.state.value.noteIds).toEqual([]);
    selection.openClip(null);
    selection.selectClipNotes([
      { clipId: second.id, noteId: "m1" },
      { clipId: keys.id, noteId: "n1" },
    ]);
    selection.openClip(keys.id);
    // opening another clip clears every selected note
    expect(selection.state.value).toMatchObject({ openClipId: keys.id, noteIds: [], notes: [] });
    selection.selectClipNotes([
      { clipId: second.id, noteId: "m1" },
      { clipId: keys.id, noteId: "n1" },
    ]);
    expect(selection.state.value.noteIds).toEqual(["n1"]);
    // selectNotes replaces only the open clip's entries
    selection.selectNotes(["n2"]);
    expect(selection.state.value.notes).toEqual([
      { clipId: second.id, noteId: "m1" },
      { clipId: keys.id, noteId: "n2" },
    ]);
    selection.selectNotes([]);
    expect(selection.state.value.notes).toEqual([{ clipId: second.id, noteId: "m1" }]);
  });

  it("keeps the single-clip API state exactly as before, plus notes as pairs", () => {
    const { selection, keys, audio, midi } = song();
    selection.openClip(keys.id);
    selection.selectNotes(["n1", "n2"]);
    expect(selection.state.value).toEqual({
      trackId: null,
      clipIds: [],
      openClipId: keys.id,
      noteIds: ["n1", "n2"],
      notes: [
        { clipId: keys.id, noteId: "n1" },
        { clipId: keys.id, noteId: "n2" },
      ],
      range: null,
      pointer: null,
    });
    expect(audio.id).not.toBe(midi.id);
    expect(() => selection.selectNotes(["nope"])).toThrow(/existing notes of the open clip/);
    selection.openClip(null);
    expect(selection.state.value).toMatchObject({ openClipId: null, noteIds: [], notes: [] });
  });

  it("rejects a missing clip, an audio clip and a missing note, changing nothing", () => {
    const { selection, keys, vocal } = twoClips();
    selection.selectClipNotes([{ clipId: keys.id, noteId: "n1" }]);
    expect(() => selection.selectClipNotes([{ clipId: "nope", noteId: "n1" }])).toThrow(/existing clips/);
    expect(() => selection.selectClipNotes([{ clipId: vocal.id, noteId: "n1" }])).toThrow(/MIDI clips/);
    expect(() => selection.selectClipNotes([{ clipId: keys.id, noteId: "zzz" }])).toThrow(/existing notes/);
    expect(() => selection.toggleClipNote({ clipId: keys.id, noteId: "m1" })).toThrow(/existing notes/);
    expect(() =>
      selection.selectClipNotes([
        { clipId: keys.id, noteId: "n2" },
        { clipId: keys.id, noteId: "zzz" },
      ]),
    ).toThrow();
    expect(selection.state.value.notes).toEqual([{ clipId: keys.id, noteId: "n1" }]);
  });

  it("is per writer and listed in selectionsOf", () => {
    const { project, selection, keys, second } = twoClips();
    const bot = selectionFor(project, "bot");
    bot.selectClipNotes([
      { clipId: keys.id, noteId: "n1" },
      { clipId: second.id, noteId: "m1" },
    ]);
    expect(selection.state.value.notes).toEqual([]);
    expect(selectionFor(project, "other").state.value.notes).toEqual([]);
    expect(selectionsOf(project).value.bot.notes).toHaveLength(2);
    expect(releaseSelection(project, "bot")).toBe(true);
  });

  it("drops entries whose note or clip is deleted, and stays out of undo and the version", () => {
    const { project, selection, keys, second } = twoClips();
    const version = project.cells.version.value;
    const history = project.cells.history.value;
    selection.selectClipNotes([
      { clipId: keys.id, noteId: "n1" },
      { clipId: keys.id, noteId: "n2" },
      { clipId: second.id, noteId: "m1" },
    ]);
    expect(project.cells.version.value).toBe(version);
    expect(project.cells.history.value).toEqual(history);
    keys.midi.edit((notes) => void notes.splice(1, 1));
    expect(selection.state.value.notes.map((ref) => ref.noteId)).toEqual(["n1", "m1"]);
    project.edit("Delete", () => project.removeClip(second.id));
    expect(selection.state.value.notes).toEqual([{ clipId: keys.id, noteId: "n1" }]);
    project.undo();
    expect(selection.state.value.notes).toEqual([{ clipId: keys.id, noteId: "n1" }]);
    selection.clear();
    expect(selection.state.value.notes).toEqual([]);
  });
});
