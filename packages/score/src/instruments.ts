import type { Vibrato } from "./vibrato";

export type Clef = "treble" | "bass" | "alto" | "percussion";
/** One staff of an instrument: a five-line staff with a clef, or a tablature staff with a tuning. */
export type StaffSpec = Readonly<{ clef: Clef; octave?: "8vb"; tab?: undefined } | { clef?: undefined; tab: readonly number[] }>;

/** One instrument the score offers: its staves and how it is written. Display names are English; an app translates them by `id`. */
export type Instrument = Readonly<{
  id: InstrumentId;
  name: string;
  short: string;
  staves: readonly StaffSpec[];
  /** Two five-line staves split at middle C (piano). Otherwise every staff shows every note. */
  split?: boolean;
  /** Written pitch = sounding pitch + transpose (B♭ clarinet +2, guitar +12). */
  transpose: number;
  /** Written as the second voice on the previous part's staff (SATB alto and bass). */
  sharesStaff?: boolean;
  /** The vibrato the instrument plays by itself on a long note (see `score/vibrato.ts`); absent for none (clarinet, piano, guitars, bass guitar). */
  vibrato?: Vibrato;
  /**
   * A drum kit: the notes are MIDI keys of a drum map (`score/drums.ts`), not pitches. Its staff is the percussion clef, it is never transposed or
   * given a key signature, its notes are laid out by `layoutDrumStaff`, and a note's written length does not shorten its sound.
   */
  kit?: true;
}>;

export type InstrumentId =
  | "flute"
  | "clarinet"
  | "trumpet"
  | "violin"
  | "viola"
  | "cello"
  | "piano"
  | "soprano"
  | "alto"
  | "tenor"
  | "bass"
  | "guitar"
  | "electric"
  | "drive"
  | "bassguitar"
  | "drums";

const GUITAR = [64, 59, 55, 50, 45, 40]; // strings 1-6, high E to low E (sounding)
const BASS = [43, 38, 33, 28];

/** Every instrument the score offers, by ID: its staves, transposition, default vibrato and English name. */
export const INSTRUMENTS: Record<InstrumentId, Instrument> = {
  flute: {
    id: "flute",
    name: "Flute",
    short: "Fl.",
    staves: [{ clef: "treble" }],
    transpose: 0,
    vibrato: { depth: 16, rate: 5.2, delay: 0.35, ramp: 0.5 },
  },
  clarinet: { id: "clarinet", name: "Clarinet in B♭", short: "Cl.", staves: [{ clef: "treble" }], transpose: 2 },
  trumpet: {
    id: "trumpet",
    name: "Trumpet in B♭",
    short: "Tpt.",
    staves: [{ clef: "treble" }],
    transpose: 2,
    vibrato: { depth: 8, rate: 5, delay: 0.5, ramp: 0.6 },
  },
  violin: {
    id: "violin",
    name: "Violin",
    short: "Vn.",
    staves: [{ clef: "treble" }],
    transpose: 0,
    vibrato: { depth: 22, rate: 5.8, delay: 0.3, ramp: 0.4 },
  },
  viola: {
    id: "viola",
    name: "Viola",
    short: "Va.",
    staves: [{ clef: "alto" }],
    transpose: 0,
    vibrato: { depth: 20, rate: 5.4, delay: 0.3, ramp: 0.4 },
  },
  cello: {
    id: "cello",
    name: "Cello",
    short: "Vc.",
    staves: [{ clef: "bass" }],
    transpose: 0,
    vibrato: { depth: 17, rate: 5, delay: 0.35, ramp: 0.5 },
  },
  piano: {
    id: "piano",
    name: "Piano",
    short: "Pno.",
    staves: [{ clef: "treble" }, { clef: "bass" }],
    split: true,
    transpose: 0,
  },
  soprano: {
    id: "soprano",
    name: "Soprano",
    short: "S",
    staves: [{ clef: "treble" }],
    transpose: 0,
    vibrato: { depth: 15, rate: 5.4, delay: 0.4, ramp: 0.5 },
  },
  alto: {
    id: "alto",
    name: "Alto",
    short: "A",
    staves: [{ clef: "treble" }],
    transpose: 0,
    sharesStaff: true,
    vibrato: { depth: 15, rate: 5.4, delay: 0.4, ramp: 0.5 },
  },
  tenor: {
    id: "tenor",
    name: "Tenor",
    short: "T",
    staves: [{ clef: "bass" }],
    transpose: 0,
    vibrato: { depth: 15, rate: 5.4, delay: 0.4, ramp: 0.5 },
  },
  bass: {
    id: "bass",
    name: "Bass",
    short: "B",
    staves: [{ clef: "bass" }],
    transpose: 0,
    sharesStaff: true,
    vibrato: { depth: 15, rate: 5.4, delay: 0.4, ramp: 0.5 },
  },
  guitar: {
    id: "guitar",
    name: "Classical guitar",
    short: "Gtr.",
    staves: [{ clef: "treble", octave: "8vb" }, { tab: GUITAR }],
    transpose: 12,
  },
  electric: {
    id: "electric",
    name: "Electric guitar",
    short: "E.Gtr.",
    staves: [{ clef: "treble", octave: "8vb" }, { tab: GUITAR }],
    transpose: 12,
  },
  drive: {
    id: "drive",
    name: "Overdriven guitar",
    short: "Dist.",
    staves: [{ clef: "treble", octave: "8vb" }, { tab: GUITAR }],
    transpose: 12,
  },
  bassguitar: {
    id: "bassguitar",
    name: "Bass guitar",
    short: "Bass",
    staves: [{ clef: "bass", octave: "8vb" }, { tab: BASS }],
    transpose: 12,
  },
  drums: {
    id: "drums",
    name: "Drum kit",
    short: "Dr.",
    staves: [{ clef: "percussion" }],
    transpose: 0,
    kit: true,
  },
};

/** Whether an instrument is a drum kit (its notes are drum-map keys). */
export const isKit = (id: InstrumentId): boolean => !!INSTRUMENTS[id].kit;

/** Notes at or above this pitch sit on a split instrument's upper staff. */
export const SPLIT_PITCH = 60;

/** String (1 = highest) and fret a player chose for a note. */
export type Fret = Readonly<{ string: number; fret: number }>;

/** Whether a staff is a tablature staff (the guitars) rather than a five-line staff. */
export const isTab = (s: StaffSpec): s is { tab: readonly number[] } => !!s.tab;

/** Whether an instrument has a tablature staff: the only parts the guitar techniques (`guitar.bend`, `guitar.slide`, ...) mean anything on. */
export const acceptsGuitarMarks = (id: InstrumentId): boolean => INSTRUMENTS[id].staves.some(isTab);

/**
 * The key signature a transposing instrument shows when the piece is in `fifths` and written pitch = sounding pitch +
 * `transpose` semitones (B♭ clarinet +2, guitar +12). The octave instruments show the piece's own signature, even at
 * seven accidentals. Any other transposition moves the tonic by the interval and takes the simpler enharmonic key
 * when that would need more than six accidentals (F♯ major on a B♭ clarinet is G♯ major, written as A♭ major).
 */
export function writtenKey(fifths: number, transpose: number): number {
  if (transpose % 12 === 0) return fifths;
  // Moving up a semitone moves seven steps round the circle of fifths.
  const moved = fifths + ((((transpose * 7) % 12) + 12) % 12);
  return ((((moved + 5) % 12) + 12) % 12) - 5;
}

/** The highest fret a tab staff is written with. */
export const MAX_FRET = 24;

/**
 * Choose strings and frets for notes sounding together: highest pitch on the highest string that can play it,
 * each note on its own string, preferring low frets. Returns string numbers (1 = highest) and frets, or
 * undefined for a pitch no free string reaches. It looks at these notes alone; `fingerNotes` fingers a whole part.
 */
export function finger(
  pitches: readonly number[],
  tuning: readonly number[],
  fixed: ReadonlyMap<number, { string: number; fret: number }> = new Map(),
) {
  const used = new Set<number>([...fixed.values()].map((f) => f.string));
  return pitches.map((pitch, i) => {
    const f = fixed.get(i);
    if (f && tuning[f.string - 1] + f.fret === pitch) return f;
    let best: { string: number; fret: number } | undefined;
    tuning.forEach((open, s) => {
      const fret = pitch - open;
      if (fret < 0 || fret > MAX_FRET || used.has(s + 1)) return;
      if (!best || fret < best.fret) best = { string: s + 1, fret };
    });
    if (best) used.add(best.string);
    return best;
  });
}
