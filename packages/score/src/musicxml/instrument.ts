/**
 * Choose the built-in instrument that best matches a MusicXML part. The first rule that matches wins:
 *
 * 1. Tablature or a guitar-family name or sound: bass guitar (a 4-string tab, a "bass guitar" name or a bass-guitar
 *    sound or MIDI program 33-40), else a guitar: distortion/overdrive (name or MIDI program 30-31) is `drive`,
 *    electric (name, sound or MIDI program 27-29) is `electric`, anything else `guitar`.
 * 2. A word in the part name, then in the instrument names, then in the sound ids: flute (piccolo), clarinet,
 *    trumpet (cornet), violin, viola, cello, piano (keyboard, organ, harpsichord, celesta), soprano, alto, tenor, bass.
 * 3. The MIDI program of the part: 1-8 piano, 41 violin, 42 viola, 43 cello, 57 trumpet, 72 clarinet, 74 flute.
 * 4. Two or more five-line staves: piano. A B♭ transposition (written two semitones above sounding) on a treble
 *    staff: clarinet. Otherwise by the first clef: bass is cello, alto is viola, anything else a generic treble
 *    instrument, violin (it does not transpose).
 */
import type { InstrumentId } from "../instruments";

export type PartFacts = {
  name: string;
  instrumentNames: readonly string[];
  soundIds: readonly string[];
  midiPrograms: readonly number[];
  /** First clef sign of each five-line staff, in staff order. */
  clefs: readonly string[];
  /** Number of five-line (not tablature) staves. */
  staffCount: number;
  hasTab: boolean;
  tabStrings: number;
  /** Written pitch minus sounding pitch. */
  transpose: number;
};

const NAME_RULES: readonly [InstrumentId, RegExp][] = [
  ["flute", /flute|piccolo|\bfl\b|fl\./],
  ["clarinet", /clarinet|klarinette|\bcl\b|cl\./],
  ["trumpet", /trumpet|cornet|\btpt\b|tpt\./],
  ["violin", /violin|\bvn\b|vn\.|\bvln/],
  ["viola", /\bviola\b|\bva\b|va\./],
  ["cello", /cello|\bvc\b|vc\./],
  ["piano", /piano|keyboard|pno|harpsichord|organ|celesta/],
  ["soprano", /soprano|\bsop\b|sop\.|^s\.?$/],
  ["alto", /\balto\b|^a\.?$/],
  ["tenor", /\btenor\b|^t\.?$/],
  ["bass", /\bbass\b|basso|^b\.?$/],
];

const PROGRAM_RULES: Record<number, InstrumentId> = { 41: "violin", 42: "viola", 43: "cello", 57: "trumpet", 72: "clarinet", 74: "flute" };

export function chooseInstrument(f: PartFacts): InstrumentId {
  const name = f.name.toLowerCase();
  const inst = f.instrumentNames.map((s) => s.toLowerCase());
  const sound = f.soundIds.map((s) => s.toLowerCase());
  const all = [name, ...inst, ...sound].join(" | ");
  const programs = f.midiPrograms;
  const program = (lo: number, hi: number) => programs.some((p) => p >= lo && p <= hi);

  const bassGuitar =
    /bass guitar|electric bass|\be\.? ?bass|bass gtr|pluck\.bass/.test(all) ||
    (f.hasTab && f.tabStrings > 0 && f.tabStrings <= 5) ||
    (program(33, 40) && !/\b(string|choir|voice)/.test(all));
  if (bassGuitar) return "bassguitar";
  const guitar = f.hasTab || /guitar|gtr|pluck\.guitar|ukulele/.test(all) || program(25, 32);
  if (guitar) {
    if (/distort|overdr|\bdrive\b|dist\./.test(all) || program(30, 31)) return "drive";
    if (/electric|e\.? ?gtr|clean|jazz|\.electric/.test(all) || program(27, 29)) return "electric";
    return "guitar";
  }
  for (const source of [[name], inst, sound]) {
    for (const [id, re] of NAME_RULES) if (source.some((s) => re.test(s.trim()))) return id;
  }
  if (program(1, 8)) return "piano";
  for (const p of programs) if (PROGRAM_RULES[p]) return PROGRAM_RULES[p];
  if (f.staffCount >= 2) return "piano";
  const clef = f.clefs[0];
  if (f.transpose === 2 && clef === "G") return "clarinet";
  if (clef === "F") return "cello";
  if (clef === "C") return "viola";
  return "violin";
}

/** What the exporter writes for each built-in instrument. `chooseInstrument` maps these back to the same id. */
export const MXML_INSTRUMENT: Readonly<Record<InstrumentId, { name: string; sound: string; program: number }>> = {
  flute: { name: "Flute", sound: "wind.flutes.flute", program: 74 },
  clarinet: { name: "Clarinet in B-flat", sound: "wind.reed.clarinet", program: 72 },
  trumpet: { name: "Trumpet in B-flat", sound: "brass.trumpet", program: 57 },
  violin: { name: "Violin", sound: "strings.violin", program: 41 },
  viola: { name: "Viola", sound: "strings.viola", program: 42 },
  cello: { name: "Cello", sound: "strings.cello", program: 43 },
  piano: { name: "Piano", sound: "keyboard.piano", program: 1 },
  soprano: { name: "Soprano", sound: "voice.soprano", program: 53 },
  alto: { name: "Alto", sound: "voice.alto", program: 53 },
  tenor: { name: "Tenor", sound: "voice.tenor", program: 53 },
  bass: { name: "Bass", sound: "voice.bass", program: 53 },
  guitar: { name: "Classical Guitar", sound: "pluck.guitar.nylon-string", program: 25 },
  electric: { name: "Electric Guitar", sound: "pluck.guitar.electric-guitar", program: 28 },
  drive: { name: "Distortion Guitar", sound: "pluck.guitar.electric-guitar", program: 31 },
  bassguitar: { name: "Electric Bass", sound: "pluck.bass.electric", program: 34 },
  drums: { name: "Drum Set", sound: "drum.group.set", program: 1 },
};
