/** The song's notation data: what Staffroom saves in the Project, keyed by note or track ID. */
import { defineExtension } from "@audiorective/daw/project";
import type { Fret, InstrumentId } from "../score/instruments";
import type { KeyData } from "../score/key";
import type { Layer } from "../score/layers";
import type { Spelling } from "../score/notation";
import { emptyMarks, type MarksData } from "../score/marks";
import type { RepeatMarks } from "../score/repeats";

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
