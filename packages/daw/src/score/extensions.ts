/** The song's notation data: what Staffroom saves in the Project, keyed by note or track ID. */
import { defineExtension } from "../project";
import {
  emptyMarks,
  type Fret,
  type InstrumentId,
  type KeyData,
  type Layer,
  type MarksData,
  type RepeatMarks,
  type Spelling,
  type Voice,
} from "@audiorective/score";

/** Which instrument each MIDI track is, saved in the song so undo and reopen keep it. */
export const partsExt = defineExtension({
  id: "score.parts",
  version: 1,
  defaultValue: (): Record<string, InstrumentId> => ({}),
});
/** Enharmonic choices by note ID (only where a note differs from the default spelling). */
export const spellingExt = defineExtension({
  id: "score.spelling",
  version: 1,
  defaultValue: (): Record<string, Spelling> => ({}),
});
/** The voice (1 stems up, 2 stems down) a note is written in on its staff, by note ID, where a person or agent chose it; other notes take the voice the score's rule gives. */
export const voicesExt = defineExtension({
  id: "score.voices",
  version: 1,
  defaultValue: (): Record<string, Voice> => ({}),
});
/** String (1 = highest) and fret by note ID, where a player chose them; other notes are fingered automatically. */
export const fretsExt = defineExtension({
  id: "score.frets",
  version: 1,
  defaultValue: (): Record<string, Fret> => ({}),
});
/** Marks on the score (articulations, dynamics, slurs, guitar techniques, an app's own) and the song's mark settings. */
export const marksExt = defineExtension({
  id: "score.marks",
  version: 1,
  defaultValue: (): MarksData => emptyMarks(),
});
/** What score manages on notes: the curve and velocity it found and what it wrote, by note ID. Each record names its clip. */
export const layersExt = defineExtension({
  id: "score.layers",
  version: 1,
  defaultValue: (): Record<string, Layer> => ({}),
});
/** The piece's key signature: how many sharps (positive) or flats (negative), and major or minor. Score data: it does not change how the piece sounds. */
export const keyExt = defineExtension({
  id: "score.key",
  version: 1,
  defaultValue: (): KeyData => ({ fifths: 0 }),
});
/** Repeat bars, endings, Segno, Coda, Fine and D.C./D.S. by measure (counting from 0). The score keeps them; playback unrolls them into a second Project. */
export const repeatsExt = defineExtension({
  id: "score.repeats",
  version: 1,
  defaultValue: (): RepeatMarks => ({}),
});
