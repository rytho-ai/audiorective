// engine/key.ts: musical key as a DJ reads it. The analyzer (S-KEY, in the beat worker) gives a tonic and a mode; this file is the
// Camelot table, the short display names, the sort order and the harmonic-mixing rule. Pure: no DOM, no app state.
//   compatible = the same key, the Camelot number one up or down with the same letter, or the same number with the other letter
//   (the relative major / minor). Nothing else counts.
// A key shift moves the tonic by semitones and keeps the mode, so it can never turn a major key into a minor one (`matchShift`).
import type { KeyResult } from "@audiorective/analysis";

/** what is kept of a key result (the 24 scores are not stored) */
export type TrackKey = Pick<KeyResult, "tonic" | "mode" | "confidence">;
/** under this confidence a key is shown muted, with "uncertain" as its tooltip; hints still use it */
export const UNCERTAIN_BELOW = 0.3;
export const isUncertain = (k: TrackKey) => k.confidence < UNCERTAIN_BELOW;

/** the 24 keys in Camelot notation (sharp names only: A#, never Bb) */
const CAMELOT: Record<string, string> = {
  "G# minor": "1A",
  "B major": "1B",
  "D# minor": "2A",
  "F# major": "2B",
  "A# minor": "3A",
  "C# major": "3B",
  "F minor": "4A",
  "G# major": "4B",
  "C minor": "5A",
  "D# major": "5B",
  "G minor": "6A",
  "A# major": "6B",
  "D minor": "7A",
  "F major": "7B",
  "A minor": "8A",
  "C major": "8B",
  "E minor": "9A",
  "G major": "9B",
  "B minor": "10A",
  "D major": "10B",
  "F# minor": "11A",
  "A major": "11B",
  "C# minor": "12A",
  "E major": "12B",
};

export const camelot = (k: Pick<TrackKey, "tonic" | "mode">): string => CAMELOT[`${k.tonic} ${k.mode}`]!;
/** "Am", "C#", "F#m": the short name */
export const shortName = (k: Pick<TrackKey, "tonic" | "mode">): string => `${k.tonic}${k.mode === "minor" ? "m" : ""}`;
/** "A minor", "C# major" */
export const longName = (k: Pick<TrackKey, "tonic" | "mode">): string => `${k.tonic} ${k.mode}`;
/** "8A · Am" */
export const keyLabel = (k: TrackKey): string => `${camelot(k)} · ${shortName(k)}`;

const split = (code: string): { n: number; letter: "A" | "B" } => ({ n: parseInt(code, 10), letter: code.endsWith("A") ? "A" : "B" });
/** the sort order of keys: Camelot number, then A before B */
export const camelotRank = (k: TrackKey): number => {
  const { n, letter } = split(camelot(k));
  return n * 2 + (letter === "A" ? 0 : 1);
};

export type Harmony = "same" | "step" | "relative";
/** how `other` mixes with `ref`, or null when it does not. The number wraps: 12 and 1 are neighbours. */
export function harmony(ref: TrackKey, other: TrackKey): Harmony | null {
  const a = split(camelot(ref));
  const b = split(camelot(other));
  if (a.n === b.n) return a.letter === b.letter ? "same" : "relative";
  const d = Math.abs(a.n - b.n);
  return a.letter === b.letter && (d === 1 || d === 11) ? "step" : null;
}

/** a key as an agent reads it (deck state): `{ tonic, mode, camelot, name, confidence, uncertain }`, or null before analysis */
export function keyState(k: TrackKey | null) {
  return k
    ? {
        tonic: k.tonic,
        mode: k.mode,
        camelot: camelot(k),
        name: longName(k),
        confidence: Math.round(k.confidence * 100) / 100,
        uncertain: isUncertain(k),
      }
    : null;
}

/** the most a deck is shifted for mixing (the player allows 12) */
export const MAX_KEY_SHIFT = 6;
const PITCH_CLASSES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** the key `semitones` up (negative = down): the tonic moves, the mode stays */
export function shiftKey<K extends Pick<TrackKey, "tonic" | "mode">>(k: K, semitones: number): K {
  const at = PITCH_CLASSES.indexOf(k.tonic);
  return { ...k, tonic: PITCH_CLASSES[(((at + Math.round(semitones)) % 12) + 12) % 12] as K["tonic"] };
}
/** "+1", "-2", "0" with a real minus sign */
export const shiftText = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : "0");

/** the shift (-6..+6) that makes `own` mix with `target`: the smallest |shift|, upward on a tie; null when none can (major vs minor with other numbers) */
export function matchShift(own: TrackKey, target: TrackKey): number | null {
  for (let a = 0; a <= MAX_KEY_SHIFT; a++) {
    for (const s of a === 0 ? [0] : [a, -a]) if (harmony(target, shiftKey(own, s))) return s;
  }
  return null;
}
