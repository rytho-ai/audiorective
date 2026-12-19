import { Cell, batch, effect, readonlyCell, untracked, type ReadonlyCell } from "@audiorective/core";
import type { Project, ProjectClip } from "./model";
import type { BeatRange } from "./project-edits";

/** A place on the timeline a writer is pointing at: a track lane (or the ruler, with `trackId: null`) at a project beat. */
export type ProjectPointer = Readonly<{
  /** Opaque track ID of the lane pointed at, or null for the ruler or no lane. */
  trackId: string | null;
  /** Finite project beat >= 0. */
  beat: number;
}>;

/** One selected note: a note ID together with the arrangement clip that holds it. */
export type ProjectNoteRef = Readonly<{
  /** Opaque ID of the arrangement MIDI clip holding the note. */
  clipId: string;
  /** Opaque ID of the note in that clip. */
  noteId: string;
}>;

/** What a person or agent has selected. JSON-serializable, never saved, and not part of undo or the Project version. */
export type ProjectSelectionState = Readonly<{
  /** Opaque selected track ID, or null when no track is selected. */
  trackId: string | null;
  /** Opaque IDs of selected arrangement clips; empty when none are selected and excludes Session slot clips. */
  clipIds: readonly string[];
  /** Opaque arrangement clip ID open in an editor, or null when no clip is open. */
  openClipId: string | null;
  /** Opaque selected note IDs in the open MIDI clip; empty without selected notes. Always the entries of `notes` whose clip is `openClipId`, in the same order. */
  noteIds: readonly string[];
  /** Selected notes across any MIDI clips, in selection order; empty without selected notes. The single source of truth for selected notes: `noteIds` is its view of the open clip. */
  notes: readonly ProjectNoteRef[];
  /** Half-open project-beat range selected on the ruler, or null when no range is selected. */
  range: BeatRange | null;
  /** Where the writer is pointing on the timeline, or null. A live position, not a selection of content; `clear()` clears it too. */
  pointer: ProjectPointer | null;
}>;

/** The part of the state that follows the Project's content; the pointer is kept apart so moving it never rescans clips. */
type Content = Omit<ProjectSelectionState, "pointer">;

const emptySelection: Content = Object.freeze({
  trackId: null,
  clipIds: Object.freeze([]),
  openClipId: null,
  noteIds: Object.freeze([]),
  notes: Object.freeze([]),
  range: null,
});
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);
const sameNotes = (a: readonly ProjectNoteRef[], b: readonly ProjectNoteRef[]) =>
  a.length === b.length && a.every((ref, index) => ref.clipId === b[index].clipId && ref.noteId === b[index].noteId);
const inClip = (notes: readonly ProjectNoteRef[], clipId: string | null) => notes.filter((ref) => ref.clipId === clipId).map((ref) => ref.noteId);
const samePointer = (a: ProjectPointer | null, b: ProjectPointer | null) =>
  a?.trackId === b?.trackId && a?.beat === b?.beat && (a === null) === (b === null);
const sameSelection = (a: Content, b: Content) =>
  a.trackId === b.trackId &&
  a.openClipId === b.openClipId &&
  sameIds(a.clipIds, b.clipIds) &&
  sameIds(a.noteIds, b.noteIds) &&
  sameNotes(a.notes, b.notes) &&
  a.range?.startBeat === b.range?.startBeat &&
  a.range?.endBeat === b.range?.endBeat;

const selections = new WeakMap<Project, ProjectSelection>();
type Writers = {
  readonly byName: Map<string, ProjectSelection>;
  readonly list: Cell<readonly ProjectSelection[]>;
  readonly view: ReadonlyCell<Readonly<Record<string, ProjectSelectionState>>>;
};
const writersOf = new WeakMap<Project, Writers>();
let createSelection: (project: Project, writer: string | null) => ProjectSelection;
let stopSelection: (selection: ProjectSelection) => void;

/**
 * A selection of one Project: the shared one, or one named writer's own. It always names content that exists: a deleted clip, track or note
 * leaves it for good, even if an undo later restores the content. The state is plain JSON, and it is outside the file, undo and `project.cells.version`.
 * Zoom, scroll and tools stay in the app, and the playhead stays on `Workspace`. `selection.writer` is the writer's name (`null` on the shared one).
 */
export class ProjectSelection {
  /** Tracked. Notifies only when the selection really changes. */
  readonly state: ReadonlyCell<ProjectSelectionState>;
  private readonly store = new Cell<Content>(emptySelection);
  private readonly pointerStore = new Cell<ProjectPointer | null>(null);

  static {
    createSelection = (project, writer) => new ProjectSelection(project, writer);
    stopSelection = (selection) => selection.stop();
  }

  private stop: () => void = () => undefined;

  private constructor(
    /** The Project this selection follows; it drops anything that leaves it. */
    readonly project: Project,
    /** The writer this selection belongs to, or null for the one shared by everything working on the Project. */
    readonly writer: string | null,
  ) {
    this.state = readonlyCell(() => Object.freeze({ ...this.store.value, pointer: this.pointerStore.value }));
    // Detached: the selection lives as long as its Project, even if first requested inside an effect that later re-runs.
    this.stop = untracked(() =>
      effect(() => {
        const current = this.store.value;
        const next = this.resolve(current);
        if (!sameSelection(current, next)) untracked(() => (this.store.value = next));
      }),
    );
    const stopPointer = untracked(() =>
      effect(() => {
        const pointer = this.pointerStore.value;
        if (pointer?.trackId != null && !this.project.tracks.some(({ id }) => id === pointer.trackId))
          untracked(() => (this.pointerStore.value = null));
      }),
    );
    const stopContent = this.stop;
    this.stop = () => {
      stopContent();
      stopPointer();
    };
  }

  private resolve(wanted: Content): Content {
    const tracks = this.project.tracks;
    const clips = new Map<string, ProjectClip>(tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip] as const)));
    const open = wanted.openClipId === null ? undefined : clips.get(wanted.openClipId);
    const known = new Map<string, Set<string>>();
    const noteSet = (clipId: string) => {
      const clip = clips.get(clipId);
      if (clip?.kind !== "midi") return undefined;
      let ids = known.get(clipId);
      if (!ids) known.set(clipId, (ids = new Set(clip.midi.notes.value.map(({ id }) => id))));
      return ids;
    };
    const notes = Object.freeze(wanted.notes.filter((ref) => noteSet(ref.clipId)?.has(ref.noteId)));
    const openClipId = open ? wanted.openClipId : null;
    return Object.freeze({
      trackId: wanted.trackId !== null && tracks.some(({ id }) => id === wanted.trackId) ? wanted.trackId : null,
      clipIds: Object.freeze(wanted.clipIds.filter((id) => clips.has(id))),
      openClipId,
      noteIds: Object.freeze(inClip(notes, openClipId)),
      notes,
      range: wanted.range,
    });
  }

  private owner(clipId: string) {
    return this.project.tracks.find((track) => track.clips.some((clip) => clip.id === clipId));
  }

  private write(patch: Partial<Content>): void {
    const next = { ...untracked(() => this.store.value), ...patch };
    this.store.value = Object.freeze({ ...next, noteIds: Object.freeze(inClip(next.notes, next.openClipId)) });
  }

  /** Replace the selected clips; also selects the first clip's track. */
  selectClips(clipIds: readonly string[]): void {
    untracked(() => {
      if (clipIds.some((id) => !this.owner(id))) throw new Error("ProjectSelection needs existing clips.");
      const first = clipIds.length ? this.owner(clipIds[0])!.id : this.store.value.trackId;
      this.write({ trackId: first, clipIds: Object.freeze([...new Set(clipIds)]) });
    });
  }

  /** Add the clip to the selection, or remove it if already selected. */
  toggleClip(clipId: string): void {
    untracked(() => {
      const { clipIds } = this.store.value;
      if (clipIds.includes(clipId)) this.write({ clipIds: Object.freeze(clipIds.filter((id) => id !== clipId)) });
      else {
        const owner = this.owner(clipId);
        if (!owner) throw new Error("ProjectSelection needs existing clips.");
        this.write({ trackId: clipIds.length ? this.store.value.trackId : owner.id, clipIds: Object.freeze([...clipIds, clipId]) });
      }
    });
  }

  /** Select a track by ID, or clear the track with `null`. Throws if the ID is not a track of the Project. */
  selectTrack(trackId: string | null): void {
    untracked(() => {
      if (trackId !== null && !this.project.tracks.some(({ id }) => id === trackId)) throw new Error("ProjectSelection needs an existing track.");
      this.write({ trackId });
    });
  }

  /** Select a half-open beat range, or clear it with `null`. */
  selectRange(range: BeatRange | null): void {
    if (range && (!Number.isFinite(range.startBeat) || !Number.isFinite(range.endBeat) || range.startBeat < 0 || range.startBeat >= range.endBeat))
      throw new RangeError("ProjectSelection range needs 0 <= startBeat < endBeat.");
    this.write({ range: range && Object.freeze({ startBeat: range.startBeat, endBeat: range.endBeat }) });
  }

  /** Open a clip for detailed editing, or close it with `null`. Changing the open clip clears the note selection, in every clip. */
  openClip(clipId: string | null): void {
    untracked(() => {
      if (clipId !== null && !this.owner(clipId)) throw new Error("ProjectSelection needs an existing clip.");
      if (this.store.value.openClipId !== clipId) this.write({ openClipId: clipId, notes: Object.freeze([]) });
    });
  }

  /** Replace the selected notes of the open MIDI clip; selected notes of other clips stay. */
  selectNotes(noteIds: readonly string[]): void {
    untracked(() => {
      if (noteIds.length) {
        const { openClipId } = this.store.value;
        const open = openClipId === null ? undefined : this.owner(openClipId)?.clips.find(({ id }) => id === openClipId);
        if (open?.kind !== "midi") throw new Error("ProjectSelection note selection needs an open MIDI clip.");
        const known = new Set(open.midi.notes.value.map(({ id }) => id));
        if (noteIds.some((id) => !known.has(id))) throw new Error("ProjectSelection needs existing notes of the open clip.");
      }
      const { openClipId, notes } = this.store.value;
      const others = notes.filter((ref) => ref.clipId !== openClipId);
      const mine = [...new Set(noteIds)].map((noteId) => Object.freeze({ clipId: openClipId!, noteId }));
      this.write({ notes: Object.freeze([...others, ...mine]) });
    });
  }

  private checkedNotes(refs: readonly ProjectNoteRef[]): readonly ProjectNoteRef[] {
    const seen = new Set<string>();
    const unique: ProjectNoteRef[] = [];
    for (const { clipId, noteId } of refs) {
      const clip = this.owner(clipId)?.clips.find(({ id }) => id === clipId);
      if (!clip) throw new Error("ProjectSelection needs existing clips.");
      if (clip.kind !== "midi") throw new Error("ProjectSelection note selection needs MIDI clips.");
      if (!clip.midi.notes.value.some(({ id }) => id === noteId)) throw new Error("ProjectSelection needs existing notes of their clips.");
      const key = JSON.stringify([clipId, noteId]);
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(Object.freeze({ clipId, noteId }));
    }
    return unique;
  }

  /**
   * Replace the selected notes with notes of any MIDI clips of the Project. Throws, changing nothing, for a clip that does not exist, an audio clip or a note not in its clip.
   * `noteIds` follows: it holds the given notes that sit in the open clip. `openClipId` is not changed.
   */
  selectClipNotes(notes: readonly ProjectNoteRef[]): void {
    untracked(() => this.write({ notes: Object.freeze(this.checkedNotes(notes)) }));
  }

  /** Add the note to the selection, or remove it if already selected. Same checks as `selectClipNotes`. */
  toggleClipNote(note: ProjectNoteRef): void {
    untracked(() => {
      const { notes } = this.store.value;
      const [ref] = this.checkedNotes([note]);
      const present = notes.some((item) => item.clipId === ref.clipId && item.noteId === ref.noteId);
      this.write({
        notes: Object.freeze(present ? notes.filter((item) => item.clipId !== ref.clipId || item.noteId !== ref.noteId) : [...notes, ref]),
      });
    });
  }

  /**
   * Set where this writer is pointing on the timeline, or clear it with `null`. Independent of the selected content. Setting an equal pointer does not notify.
   * It lives in the same tracked `state` as `state.value.pointer` (`null` by default), so `selectionsOf` and every subscriber see it; it is never saved, not undoable and not part of `project.cells.version`. `clear()` clears it too, and removing its track sets it to `null`. The beat must be finite and >= 0.
   * Cheap enough to call on every pointer move (it reads only the track IDs and allocates one frozen value); it does not throttle, so an app may.
   * Throws a `RangeError` for an unknown track ID or a beat that is not finite and >= 0.
   */
  point(pointer: ProjectPointer | null): void {
    if (pointer !== null) {
      if (!Number.isFinite(pointer.beat) || pointer.beat < 0) throw new RangeError("ProjectSelection pointer needs a finite beat >= 0.");
      const { trackId } = pointer;
      if (trackId !== null && !untracked(() => this.project.tracks.some(({ id }) => id === trackId)))
        throw new RangeError("ProjectSelection pointer needs an existing track.");
    }
    if (
      samePointer(
        untracked(() => this.pointerStore.value),
        pointer,
      )
    )
      return;
    this.pointerStore.value = pointer && Object.freeze({ trackId: pointer.trackId, beat: pointer.beat });
  }

  /** Clear the whole selection, the pointer and the open clip. */
  clear(): void {
    batch(() => {
      this.store.value = emptySelection;
      this.pointerStore.value = null;
    });
  }
}

function registry(project: Project): Writers {
  let writers = writersOf.get(project);
  if (!writers) {
    const list = new Cell<readonly ProjectSelection[]>(Object.freeze([]));
    const view = readonlyCell(() => Object.freeze(Object.fromEntries(list.value.map((selection) => [selection.writer!, selection.state.value]))));
    writersOf.set(project, (writers = { byName: new Map(), list, view }));
  }
  return writers;
}

function checkedWriter(writer: unknown): string {
  if (typeof writer !== "string" || !writer.trim()) throw new RangeError("ProjectSelection writer needs a non-empty name.");
  return writer.trim();
}

/**
 * The selection of this Project. Without `writer` it is the one shared by everything working on the Project (the person's), and every call returns the same object.
 * With a `writer` name (non-empty, trimmed) it is that writer's own selection, created on first use and returned again for the same name, with the same API, pruning and exclusions as the shared one. Writers do not see each other's selections.
 */
export function selectionFor(project: Project, writer?: string): ProjectSelection {
  if (writer === undefined) {
    let selection = selections.get(project);
    if (!selection) selections.set(project, (selection = createSelection(project, null)));
    return selection;
  }
  const name = checkedWriter(writer);
  const writers = registry(project);
  let selection = writers.byName.get(name);
  if (!selection) {
    selection = createSelection(project, name);
    writers.byName.set(name, selection);
    const created = selection;
    untracked(() => (writers.list.value = Object.freeze([...writers.list.value, created])));
  }
  return selection;
}

/**
 * Tracked. The state of every named writer's selection, by writer name; it changes when any of them changes or a writer comes or goes.
 * The shared selection (`selectionFor(project)` without a writer) is not in it. A writer stays until `releaseSelection`, even when its selection is cleared.
 */
export function selectionsOf(project: Project): ReadonlyCell<Readonly<Record<string, ProjectSelectionState>>> {
  return registry(project).view;
}

/** Forget a named writer's selection: it leaves `selectionsOf` and stops following the Project. Returns false when that writer had none. A later `selectionFor` with that name starts empty. */
export function releaseSelection(project: Project, writer: string): boolean {
  const name = checkedWriter(writer);
  const writers = registry(project);
  const selection = writers.byName.get(name);
  if (!selection) return false;
  writers.byName.delete(name);
  stopSelection(selection);
  untracked(() => (writers.list.value = Object.freeze(writers.list.value.filter((item) => item !== selection))));
  return true;
}
