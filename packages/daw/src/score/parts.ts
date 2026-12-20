/** Reading the song as parts and measures. */
import type { Project, ProjectClip } from "../project";
import {
  buildMeasureMap,
  buildMeasureMapFor,
  type InstrumentId,
  type MeasureMap,
  type MarksData,
  withoutStrayGuitarMarks,
} from "@audiorective/score";
import { marksExt, partsExt } from "./extensions";

export type MidiProjectClip = Extract<ProjectClip, { kind: "midi" }>;
/** One part of the piece: a MIDI track, its first clip and the instrument the song says it is. */
export type Part = Readonly<{
  /** The ID of the track. */
  trackId: string;
  /** The ID of the track's first clip, which holds the part's notes. */
  clipId: string;
  /** The instrument saved for the track (`partsExt`); piano when none is saved. */
  instrument: InstrumentId;
}>;

/** The MIDI clip with this ID, in any track. */
export function midiClip(project: Project, clipId: string): MidiProjectClip | undefined {
  for (const track of project.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip && clip.kind === "midi") return clip;
  }
  return undefined;
}

/** The parts in track order, with the instrument the song says each one is. */
export function readParts(project: Project): Part[] {
  const map = project.extension(partsExt).value;
  return project.tracks
    .filter((t) => t.kind === "midi" && t.clips.length)
    .map((t) => ({ trackId: t.id, clipId: t.clips[0].id, instrument: map[t.id] ?? "piano" }));
}

/** The piece's measures: the Project's meter map laid over the length of the first part's clip (8 measures without one). */
export function measureMapOf(project: Project, parts: readonly Part[] = readParts(project)): MeasureMap {
  const clip = parts.length ? midiClip(project, parts[0].clipId) : undefined;
  const { initial, changes } = project.meterMap;
  return clip ? buildMeasureMapFor(initial, changes, clip.duration) : buildMeasureMap(initial, changes, 8);
}

/** The number of measures in the piece. */
export function measureCount(project: Project, parts: readonly Part[] = readParts(project)): number {
  return measureMapOf(project, parts).measures.length;
}

/** The instrument of the part a clip belongs to (any clip of the track, not only its first); piano when the song saves none. */
export function instrumentOfClip(project: Project, clipId: string): InstrumentId {
  const track = project.tracks.find((t) => t.clips.some((c) => c.id === clipId));
  return (track && project.extension(partsExt).value[track.id]) || "piano";
}

/**
 * The song's marks as drawing, sound and export should read them: the guitar techniques that sit on notes of a part without a tab staff are
 * left out. They cannot be written any more, but a song saved before that rule, or one whose part was switched from a guitar to another
 * instrument, may still hold them; they stay in the data (switching back restores them) and have no effect meanwhile.
 */
export function effectiveMarks(project: Project): MarksData {
  const marks = project.extension(marksExt).value;
  const stray = project.tracks.flatMap((t) =>
    t.clips.flatMap((c) => (c.kind === "midi" ? [{ instrument: instrumentOfClip(project, c.id), notes: c.midi.notes.value }] : [])),
  );
  return withoutStrayGuitarMarks(marks, stray);
}
