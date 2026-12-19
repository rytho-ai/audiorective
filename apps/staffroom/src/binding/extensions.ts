/** The song's notation data: what Staffroom saves in the Project, keyed by note or track ID. */
import { defineExtension } from "@audiorective/daw/project";
import type { Fret, InstrumentId } from "../score/instruments";
import type { Layer } from "../score/layers";
import type { Spelling } from "../score/notation";
import type { Technique } from "../score/technique";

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
export const techniquesExt = defineExtension({
  id: "score.techniques",
  version: 1,
  defaultValue: (): Record<string, Technique> => ({}),
});
/** Curves score manages: the manual curve it found on a note and a hash of what it wrote, by note ID. Each record names its clip. */
export const layersExt = defineExtension({
  id: "score.layers",
  version: 1,
  defaultValue: (): Record<string, Layer> => ({}),
});
