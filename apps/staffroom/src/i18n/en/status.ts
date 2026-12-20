import type { Messages } from "../types";
import type { status as zh } from "../zh/status";

/** English: the status line under the score. */
export const status: Messages<typeof zh> = {
  "status.where": "{name} · measure {measure}, beat {beat}",
  "status.voice": " · voice {n}",
  "status.voiceAuto": " · voice {n} (auto)",
  "status.drumKey": "{name} (MIDI {pitch})",
  "status.notInKit": "not in the drum map",
  "status.concert": " (sounds {name})",
  "status.fret": " · string {string}, fret {fret}",
  "status.voiceBadge.auto": "Voice chosen automatically",
  "status.voiceBadge.set": "Voice you set",
  "status.dotted": "dotted ",
  "status.triplet": " triplet",
  "status.lyric":
    "Lyrics input · {name} · verse {verse} · Space = next note, hyphen = the word is not finished, Enter / ↓ = next verse, ↑ = previous verse, Esc = finish",
  "status.inputTab": "Input mode · {where} · string {string} · {value} · type digits for the fret, ↑↓ change string, + shorter, − longer",
  "status.inputKit":
    "Input mode · {where} · {value} · press a drum's letter to enter it: A bass drum, B snare, C closed hi-hat, D open hi-hat, E crash, F ride (another letter on the same beat makes a chord; select a note and press Delete to remove it)",
  "status.input": "Input mode · {where} · {value} · press A–G to enter a note",
  "status.notesSelected": "{n} notes selected",
  "status.beats": { one: "{n} beat", other: "{n} beats" },
  "status.clickNote": "Click a note to start editing",
  "status.rest": "{where} · rest · press A–G to fill in a note",
  "status.idle": "Click a note or rest to start editing, or press N for input mode",
  "tech.bend.half": "Bend ½",
  "tech.bend.whole": "Bend 1",
};
