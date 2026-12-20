/**
 * Key signatures. Pure functions, no audio and no VexFlow.
 *
 * A key is the number of sharps (positive) or flats (negative) in its signature, "fifths" for short: C major is 0,
 * G major 1, F major -1. The score stores -7 (C flat major) to 7 (C sharp major).
 */

export type KeyMode = "major" | "minor";
/** The key of a piece: its signature, and whether it is read as major or minor (the signature is the same). */
export type KeyData = Readonly<{ fifths: number; mode?: KeyMode }>;

/** The most flats a key signature has (seven). */
export const MIN_FIFTHS = -7;
/** The most sharps a key signature has (seven). */
export const MAX_FIFTHS = 7;

export const LETTERS = ["c", "d", "e", "f", "g", "a", "b"] as const;
/** Pitch class of each natural letter. */
export const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];

const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

/** Whether `fifths` is a whole number from -7 (seven flats) to 7 (seven sharps). */
export const validFifths = (fifths: number): boolean => Number.isInteger(fifths) && fifths >= MIN_FIFTHS && fifths <= MAX_FIFTHS;

/** Alteration a key signature gives a letter (0 = C ... 6 = B): +1, -1 or 0. */
export function keyAlter(letter: number, key: number): number {
  if (key > 0) return SHARP_ORDER.slice(0, key).includes(letter) ? 1 : 0;
  if (key < 0) return FLAT_ORDER.slice(0, -key).includes(letter) ? -1 : 0;
  return 0;
}

/** The letters a signature alters, in the order they are written: F C G D A E B for sharps, B E A D G C F for flats. */
export function alteredLetters(key: number): { letter: string; alter: 1 | -1 }[] {
  if (key > 0) return SHARP_ORDER.slice(0, key).map((l) => ({ letter: LETTERS[l].toUpperCase(), alter: 1 as const }));
  if (key < 0) return FLAT_ORDER.slice(0, -key).map((l) => ({ letter: LETTERS[l].toUpperCase(), alter: -1 as const }));
  return [];
}

const accidentalText = (alter: number) => (alter > 0 ? "♯" : alter < 0 ? "♭" : "");

/** Tonic of the major key with this signature: the letter and its alteration. 0 is C, 1 is G, -1 is F, 6 is F♯, -6 is G♭. */
export function majorTonic(key: number): { letter: number; alter: number } {
  // Walking the circle of fifths from F (one flat) puts the letters in the order F C G D A E B, one alteration per lap of seven.
  const order = [3, 0, 4, 1, 5, 2, 6];
  const step = key + 1;
  return { letter: order[((step % 7) + 7) % 7], alter: Math.floor(step / 7) };
}

/** Name of the key's tonic with ♯ and ♭ signs: "F♯", "B♭". */
export function tonicName(key: number, mode: KeyMode = "major"): string {
  const { letter, alter } = majorTonic(mode === "minor" ? key + 3 : key);
  return LETTERS[letter].toUpperCase() + accidentalText(alter);
}

/** ASCII name an agent reads: "Db major", "F# minor". */
export function keyName(key: KeyData): string {
  const { letter, alter } = majorTonic(key.mode === "minor" ? key.fifths + 3 : key.fifths);
  return `${LETTERS[letter].toUpperCase()}${alter > 0 ? "#" : alter < 0 ? "b" : ""} ${key.mode === "minor" ? "minor" : "major"}`;
}

/** "D♭ major" for a person reading the menu; an app that speaks another language writes its own from `tonicName`. */
export const keyLabel = (key: KeyData): string => `${tonicName(key.fifths, key.mode)} ${key.mode === "minor" ? "minor" : "major"}`;

/** The signature as people count it: "5♭", "2♯", "0". */
export const signatureText = (key: number): string => (key === 0 ? "0" : `${Math.abs(key)}${accidentalText(key)}`);

/** VexFlow's name for the key signature to draw. */
export const KEY_NAMES: Record<number, string> = Object.fromEntries(
  Array.from({ length: MAX_FIFTHS - MIN_FIFTHS + 1 }, (_, i) => {
    const key = MIN_FIFTHS + i;
    const { letter, alter } = majorTonic(key);
    return [key, LETTERS[letter].toUpperCase() + (alter > 0 ? "#" : alter < 0 ? "b" : "")];
  }),
);

/** The 15 major keys, in the order a menu lists them: C, then sharps up to C♯, then flats down to C♭. */
export const MAJOR_KEYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, -1, -2, -3, -4, -5, -6, -7];
