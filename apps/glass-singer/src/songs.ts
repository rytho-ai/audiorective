/** The duets. All tunes and texts are traditional; the harmony is ours. Two are written in sounds here, those in songs-typed.json in words. */
import typed from "./songs-typed.json";
import type { TypedSong } from "./typed";
import type { Note, Syllable } from "./voice/plan.js";
import type { Body } from "./voice/singer.js";

/** One sung note: MIDI pitch (0 rests), beats, the word or part of a word shown on screen, and its sounds "onset|nucleus|coda" in IPA or the syllable a lyric front end wrote. */
export type Sung = readonly [midi: number, beats: number, text?: string, sounds?: string | Syllable];
export interface Song {
  id: string;
  title: string;
  bpm: number;
  beatsPerBar: number;
  /** How the singers stand and move: 1 lively, 0 still. */
  spirit: number;
  parts: Record<Body, readonly Sung[]>;
}

/** A note written as text, for the voice: "g ɹ|eɪ|s" is [g, ɹ] + eɪ + [s]. An empty text carries the vowel before. */
export function toNote([midi, beats, , sounds]: Sung): Note {
  if (!midi || !sounds) return { midi, beats };
  if (typeof sounds !== "string") return { midi, beats, syllable: sounds };
  const [onset, nucleus, coda] = sounds.split("|");
  const list = (s = "") => s.split(" ").filter(Boolean);
  return { midi, beats, syllable: { onset: list(onset), nucleus: nucleus!, coda: list(coda) } };
}

const OH = ["Oh", "|oʊ|"] as const, WHEN = ["when", "w|ɛ|n"] as const, THE = ["the", "ð|ə|"] as const, SAINTS = ["saints", "s|eɪ|n ts"] as const; // prettier-ignore
const GO = ["go", "g|oʊ|"] as const, MAR = ["march-", "m|ɑ|ɹ"] as const, CHING = ["ing", "tʃ|ɪ|ŋ"] as const, IN = ["in", "|ɪ|n"] as const; // prettier-ignore
const OO = ["oo", "|u|"] as const;

const saints: Song = {
  id: "saints",
  title: "When the Saints",
  bpm: 100,
  beatsPerBar: 4,
  spirit: 1,
  parts: {
    man: [
      [0, 1], [53, 1, ...OH], [57, 1, ...WHEN], [58, 1, ...THE], [60, 3.5, ...SAINTS], [0, 0.5],
      [0, 4], [57, 3.5, ...OO], [0, 0.5],
      [0, 1], [53, 1, ...OH], [53, 1, ...WHEN], [55, 1, ...THE], [57, 2, ...SAINTS], [53, 2, ...GO], [57, 2, ...MAR], [53, 2, ...CHING], [52, 3.5, ...IN], [0, 0.5],
      [0, 4], [53, 3.5, ...OO], [0, 0.5], [57, 3.5, ...OO], [0, 0.5], [58, 3.5, ...OO], [0, 0.5],
      [0, 2], [53, 1, ...WHEN], [55, 1, ...THE], [57, 2, ...SAINTS], [53, 2, ...GO], [50, 2, ...MAR], [52, 2, ...CHING], [57, 5, ...IN],
    ], // prettier-ignore
    woman: [
      [0, 4], [69, 3.5, ...OO], [0, 0.5],
      [0, 1], [65, 1, ...GO], [69, 1, ...MAR], [70, 1, ...CHING], [72, 3.5, ...IN], [0, 0.5],
      [0, 1], [65, 1, ...OH], [69, 1, ...WHEN], [70, 1, ...THE], [72, 2, ...SAINTS], [69, 2, ...GO], [65, 2, ...MAR], [69, 2, ...CHING], [67, 3.5, ...IN], [0, 0.5],
      [0, 1], [69, 1, "Lord", "l|ɔ|ɹ d"], [69, 1, "how", "h|aʊ|"], [67, 1, "I", "|aɪ|"], [65, 3, "want", "w|ɑ|n t"], [65, 1, "to", "t|ə|"], [69, 2, "be", "b|i|"], [72, 1, "in", "|ɪ|n"], [72, 1, "that", "ð|æ|t"], [72, 1, "num-", "n|ʌ|m"], [70, 2.5, "ber", "b|ɝ|"], [0, 0.5],
      [0, 2], [69, 1, ...WHEN], [70, 1, ...THE], [72, 2, ...SAINTS], [69, 2, ...GO], [65, 2, ...MAR], [67, 2, ...CHING], [65, 5, ...IN],
    ], // prettier-ignore
  },
};

const grace: Song = {
  id: "grace",
  title: "Amazing Grace",
  bpm: 76,
  beatsPerBar: 3,
  spirit: 0.35,
  parts: {
    woman: [
      [0, 2], [60, 1, "A-", "|ə|"], [65, 2, "ma-", "m|eɪ|"], [69, 0.5, "zing", "z|ɪ|"], [65, 0.5, "", "|ɪ|ŋ"], [69, 2, "grace", "g ɹ|eɪ|s"], [67, 1, "how", "h|aʊ|"], [65, 2, "sweet", "s w|i|t"], [62, 1, "the", "ð|ə|"], [60, 1.7, "sound", "s|aʊ|n d"], [0, 0.3],
      [60, 1, "that", "ð|æ|t"], [65, 2, "saved", "s|eɪ|v d"], [69, 0.5, "a", "|ə|"], [65, 0.5], [69, 2, "wretch", "ɹ|ɛ|tʃ"], [67, 1, "like", "l|aɪ|k"], [72, 4.5, "me", "m|i|"], [0, 0.5],
      [69, 1, "I", "|aɪ|"], [72, 2, "once", "w|ʌ|n s"], [69, 0.5, "was", "w|ə|"], [65, 0.5, "", "|ə|z"], [69, 2, "lost", "l|ɔ|s t"], [67, 1, "but", "b|ə|t"], [65, 2, "now", "n|aʊ|"], [62, 1, "am", "|æ|m"], [60, 1.7, "found", "f|aʊ|n d"], [0, 0.3],
      [60, 1, "was", "w|ə|z"], [65, 2, "blind", "b l|aɪ|n d"], [69, 0.5, "but", "b|ə|"], [65, 0.5, "", "|ə|t"], [69, 2, "now", "n|aʊ|"], [67, 1, "I", "|aɪ|"], [65, 5, "see", "s|i|"],
    ], // prettier-ignore
    man: [
      [0, 9], [53, 2.7, ...OO], [0, 0.3], [57, 2.7, ...OO], [0, 0.3],
      [0, 3], [57, 2.7, ...OO], [0, 0.3], [57, 4.5, ...OO], [0, 0.5],
      [53, 1, "I", "|aɪ|"], [57, 2, "once", "w|ʌ|n s"], [53, 1, "was", "w|ə|z"], [53, 2, "lost", "l|ɔ|s t"], [52, 1, "but", "b|ə|t"], [50, 2, "now", "n|aʊ|"], [53, 1, "am", "|æ|m"], [57, 1.7, "found", "f|aʊ|n d"], [0, 0.3],
      [57, 1, "was", "w|ə|z"], [57, 2, "blind", "b l|aɪ|n d"], [53, 1, "but", "b|ə|t"], [53, 2, "now", "n|aʊ|"], [52, 1, "I", "|aɪ|"], [53, 5, "see", "s|i|"],
    ], // prettier-ignore
  },
};
/** Written in their sounds: they need no dictionary. */
export const SOUNDED: readonly Song[] = [saints, grace];
export const SONGS: readonly (Song | TypedSong)[] = [...SOUNDED, ...(typed as unknown as TypedSong[])];
