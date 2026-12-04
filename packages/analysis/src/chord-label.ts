/**
 * The display form of a Harte chord label. Pure and free of any model: the data keeps Harte syntax (`"A:min7"`, `"D:maj/3"`), a screen shows what a
 * musician writes (`"Am7"`, `"D/F#"`). Re-exported by `@audiorective/analysis/chords`.
 */

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"] as const;
/** Semitones from C of the natural letters. */
const NATURAL = [0, 2, 4, 5, 7, 9, 11] as const;
/** Semitones of the degrees 1 to 7 above the root in a major scale. */
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11] as const;

const ROOT = /^([A-G])([#b]*)$/;
const DEGREE = /^([#b]*)(\d{1,2})$/;

/** Harte shorthands to the symbol written after the root. An empty string is a plain major triad. */
const QUALITY: Readonly<Record<string, string>> = {
  maj: "",
  min: "m",
  dim: "dim",
  aug: "aug",
  maj7: "maj7",
  min7: "m7",
  "7": "7",
  dim7: "dim7",
  hdim7: "m7b5",
  minmaj7: "m(maj7)",
  maj6: "6",
  min6: "m6",
  "9": "9",
  maj9: "maj9",
  min9: "m9",
  "11": "11",
  min11: "m11",
  maj11: "maj11",
  "13": "13",
  min13: "m13",
  maj13: "maj13",
  sus2: "sus2",
  sus4: "sus4",
  "5": "5",
  "1": "1",
};

/** A shorthand with a degree list in parentheses that has its own usual symbol: `sus4(b7)` is written `7sus4`. */
const WITH_EXTENSION: Readonly<Record<string, string>> = {
  "sus4(b7)": "7sus4",
  "sus2(b7)": "7sus2",
  "maj(9)": "add9",
  "maj(2)": "add9",
  "min(9)": "m(add9)",
  "min(2)": "m(add9)",
  "maj(4)": "add11",
  "maj(11)": "add11",
  "maj(b7)": "7",
  "min(b7)": "m7",
  "maj(7)": "maj7",
  "min(7)": "m(maj7)",
  "maj(6)": "6",
  "min(6)": "m6",
};

/** The pitch-class name of `semitones` above C with the sharp family or the flat family. */
function pitchName(pitchClass: number, flats: boolean): string {
  const sharp = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const flat = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  return (flats ? flat : sharp)[((pitchClass % 12) + 12) % 12];
}

/** The note a degree sits on above `root` (a letter with sharps or flats), spelled by letter, or `undefined` for a degree that is not understood. */
function bassNote(root: string, degree: string): string | undefined {
  const r = ROOT.exec(root);
  const d = DEGREE.exec(degree);
  if (!r || !d) return undefined;
  const number = Number(d[2]);
  if (number < 1 || number > 13) return undefined;
  const shift = [...d[1]].reduce((sum, c) => sum + (c === "#" ? 1 : -1), 0);
  const letter = LETTERS.indexOf(r[1] as (typeof LETTERS)[number]);
  const accidental = [...r[2]].reduce((sum, c) => sum + (c === "#" ? 1 : -1), 0);
  const rootPitch = NATURAL[letter] + accidental;
  const step = (number - 1) % 7;
  const targetPitch = rootPitch + MAJOR_SCALE[step] + shift;
  const targetLetter = (letter + step) % 7;
  // The accidental that turns the letter's natural pitch into the target pitch, taken within one octave.
  let offset = (((targetPitch - NATURAL[targetLetter]) % 12) + 12) % 12;
  if (offset > 6) offset -= 12;
  const spelled = Math.abs(offset) <= 1 ? `${LETTERS[targetLetter]}${offset === 1 ? "#" : offset === -1 ? "b" : ""}` : undefined;
  // E#, B#, Fb and Cb are written as the plain note they sound as; a double accidental falls back to the root's own family.
  if (spelled === "E#") return "F";
  if (spelled === "B#") return "C";
  if (spelled === "Fb") return "E";
  if (spelled === "Cb") return "B";
  return spelled ?? pitchName(targetPitch, accidental < 0 || r[2].includes("b"));
}

/**
 * The display form of a Harte chord label, as a musician reads it on a lead sheet. The label syntax is `root:quality(degrees)/bass`; the vocabulary of
 * the built-in analyzer (`"lv-301"`) uses these qualities: `maj`, `min`, `dim`, `aug`, `7`, `maj7`, `min7`, `dim7`, `hdim7`, `9`, `maj9`, `min9`, `11`,
 * `13`, `sus2`, `sus4`, `sus4(b7)`, and the bass degrees `2`, `3`, `b3`, `5`, `b7`.
 *
 * | Harte | Display |
 * | --- | --- |
 * | `"C:maj"` | `"C"` |
 * | `"A:min7"` | `"Am7"` |
 * | `"B:hdim7"` | `"Bm7b5"` |
 * | `"E:sus4(b7)"` | `"E7sus4"` |
 * | `"D:maj/3"` | `"D/F#"` |
 * | `"C:min/b7"` | `"Cm/Bb"` |
 * | `"N"` (no chord) | `"N.C."` |
 * | `"X"` (unknown) | `"?"` |
 *
 * A root alone (`"G"`) is the major triad. The bass is spelled from the root's letter, so `"D:maj/3"` is `D/F#` and `"Eb:maj/3"` is `Eb/G`; `E#` and `B#` are
 * written `F` and `C`. A label this function does not understand comes back unchanged, so a vocabulary of your own still displays. The data keeps the Harte
 * label: this is for display only, never for comparison.
 */
export function chordLabel(harte: string): string {
  if (harte === "N") return "N.C.";
  if (harte === "X") return "?";
  const slash = harte.indexOf("/");
  const body = slash === -1 ? harte : harte.slice(0, slash);
  const bassDegree = slash === -1 ? undefined : harte.slice(slash + 1);
  const colon = body.indexOf(":");
  const root = colon === -1 ? body : body.slice(0, colon);
  const quality = colon === -1 ? "maj" : body.slice(colon + 1);
  if (!ROOT.test(root)) return harte;
  let symbol = WITH_EXTENSION[quality] ?? QUALITY[quality];
  if (symbol === undefined) {
    // An unknown shorthand with a degree list keeps the shorthand's own symbol and the list: `min7(9)`.
    const open = quality.indexOf("(");
    const base = open === -1 ? quality : quality.slice(0, open);
    const known = QUALITY[base];
    if (known === undefined || open === -1) return harte;
    symbol = `${known}${quality.slice(open)}`;
  }
  let text = `${root}${symbol}`;
  if (bassDegree !== undefined) {
    const note = bassNote(root, bassDegree);
    if (note === undefined) return harte;
    text += `/${note}`;
  }
  return text;
}
