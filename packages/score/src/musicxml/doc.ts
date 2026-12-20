/**
 * The result of a MusicXML import: plain, serialisable score data with no tie to any storage. The shapes of
 * `marks`, `spelling`, `frets` and `repeats` are the ones Staffroom stores (`score.marks`, `score.spelling`,
 * `score.frets` and the repeat marks), keyed by the importer's local note keys.
 */
import type { InstrumentId, Fret } from "../instruments";
import type { MarksData } from "../marks";
import type { Spelling } from "../notation";
import type { Voice } from "../voices";
import type { RepeatMarks } from "../repeats";

/** The data of the `lyric` note mark: one entry per verse (index 0 = verse 1), `null` where the note has no syllable. */
export type LyricData = { lines: ({ text: string; syllabic?: "single" | "begin" | "middle" | "end" } | null)[] };

export type ScoreNote = {
  /** A stable local id such as "p0n12": part index, then the note's index in time order. */
  key: string;
  /** Sounding MIDI pitch (transposing parts are already converted). */
  pitch: number;
  /** Beats (quarter notes) from the start of the piece. */
  start: number;
  /** Length in beats (quarter notes). */
  duration: number;
  /** 0 to 1. */
  velocity: number;
};

export type ScorePart = {
  /** The id in the source file (`P1`). */
  id: string;
  name: string;
  /** The instrument the importer chose (or the app gave). */
  instrument: InstrumentId;
  /** Number of staves in the source file, tablature staves included. */
  staves: number;
  /** Written pitch minus sounding pitch, as the source file says (B♭ clarinet 2). */
  transpose: number;
  /** The part's notes in time order. */
  notes: ScoreNote[];
};

export type ScoreDoc = {
  title: string;
  /** Beats per minute in quarter notes. The first tempo of the piece, 120 when there is none. */
  tempo: number;
  /**
   * The tempo changes after the first tempo, in time order: the 0-based `measure`, the quarter-note `offset` from that measure's
   * start, and the new `bpm`. Each is written as a metronome mark with `<sound tempo>`; absent or empty when the tempo never changes.
   */
  tempoChanges?: { measure: number; offset: number; bpm: number }[];
  /** The first key signature, in concert pitch. `fifths` is -7..7 (negative = flats). */
  key: { fifths: number; mode?: string };
  /** Time signature changes; the first entry is at measure 0 (4/4 when the file has none). `measure` is 0-based. */
  timeSignatures: { measure: number; numerator: number; denominator: number }[];
  measureCount: number;
  parts: ScorePart[];
  /**
   * Note marks by note key then mark id, range marks (slurs, hairpins), and settings: the shape of the `score.marks`
   * extension. Lyrics are the note mark `lyric` with data `{ lines }`: every verse of the note, index 0 = verse 1,
   * `null` for a verse the note has no syllable in.
   */
  marks: MarksData;
  /** Enharmonic choices by note key, only where the written note differs from the default spelling. */
  spelling: Record<string, Spelling>;
  /**
   * The voice (1 stems up, 2 stems down) of notes on a staff the file writes in two voices, by note key; notes of other staves are
   * left to the automatic rule. Optional: a doc without it has no explicit voices.
   */
  voices?: Record<string, Voice>;
  /** String and fret by note key, from tablature staves. */
  frets: Record<string, Fret>;
  /** Repeat marks by 0-based measure index. */
  repeats: RepeatMarks;
  /**
   * App metadata as name/value text pairs, carried in the file as `<identification><miscellaneous><miscellaneous-field name="...">`
   * (MusicXML 4.0's place for metadata the format has no element for; readers that do not know a name ignore it). The names belong to
   * whoever writes them: this module only carries them, so keep a prefix of your own ("myapp:thing").
   */
  metadata?: Record<string, string>;
};

/** Something the model cannot hold, counted so that nothing is lost silently. */
export type Dropped = { what: string; where: string; count: number };

export type ImportResult = { doc: ScoreDoc; dropped: Dropped[] };

/** The file is not MusicXML this importer reads (not XML, not partwise, or empty). */
export class MusicXmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MusicXmlError";
  }
}

/** The prefix of the `<other-notation>` text that carries a fermata's hold factor (MusicXML has no field for one). */
export const HOLD_TAG = "audiorective:hold=";
/** The prefix of the `<other-direction>` text that carries a rit./accel. target (MusicXML has no tempo ramp). */
export const TARGET_TAG = "audiorective:target=";
