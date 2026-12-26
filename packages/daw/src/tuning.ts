/** Tuning tables: what each MIDI key sounds like. Pure: no AudioContext. */

/**
 * What each MIDI key sounds like. Plain JSON, saved with the song. Keys map consecutively onto `degrees` from `reference.key`, repeating every `period` cents.
 * A track's own table (`ProjectTrack.tuning`) wins over the song's (`Project.tuning`); with neither, keys are 12-TET with A4 (key 69) at 440 Hz.
 * Step `n` of a table is key `reference.key + n`, so a note at a step is a note whose `pitch` is that key; step `degrees.length` is degree 0 one period up.
 * There is no separate "12-TET" value: a 12-degree table at the standard pitch (`reference: { key: 69, hz: 440 }`) plays plain 12-TET on a track while the song has a table.
 * A key sounds at the nearest 12-TET semitone plus the leftover cents, and that semitone is what note-on and note-off name. So a large offset changes the sounding semitone and bends only by the remainder; it does not depend on a device's pitch-bend range.
 * The leftover cents are added to the note's own `detune`, so the built-in sampler and a patch instrument play them and a MIDI device gets them as MPE-style messages. With no table, playback sends the plain key. Tables apply to Arrangement and Session clips, generated notes and every offline render.
 * Changing a table while the song plays ends the sounding notes of the tracks it affects. A note-off names a semitone, so two overlapping notes that land on the same semitone on the built-in sampler end together at the first note-off, and on a patch instrument the later one takes the voice of the earlier (`MidiToCv` strikes a sounding key again), so only one is heard; give such notes to different tracks.
 */
export interface Tuning {
  /** `key` (integer 0-127) sounds at `hz` and is degree 0. */
  readonly reference: {
    /** The MIDI key, an integer 0-127. */
    readonly key: number;
    /** Its frequency in Hz; > 0. */
    readonly hz: number;
  };
  /** Cents of one repeat (1200 = an octave); > 0. */
  readonly period: number;
  /** Cents above degree 0 for each degree of one period: first 0, strictly ascending, each < period. */
  readonly degrees: readonly number[];
}

const invalid = (why: string) =>
  new RangeError(
    `Project tuning needs { reference: { key (integer 0-127), hz (> 0) }, period (cents, > 0), degrees (cents: first 0, strictly ascending, each below period) }; ${why}.`,
  );

/** A frozen copy of `tuning`, or a RangeError naming the problem. */
export function normalizeTuning(tuning: Tuning): Tuning {
  if (!tuning || typeof tuning !== "object" || !tuning.reference || typeof tuning.reference !== "object" || !Array.isArray(tuning.degrees))
    throw invalid("it is not a table");
  const { key, hz } = tuning.reference;
  const { period, degrees } = tuning;
  if (typeof key !== "number" || !Number.isInteger(key) || key < 0 || key > 127) throw invalid("reference.key is not an integer from 0 to 127");
  if (typeof hz !== "number" || !Number.isFinite(hz) || hz <= 0) throw invalid("reference.hz is not a finite number above 0");
  if (typeof period !== "number" || !Number.isFinite(period) || period <= 0) throw invalid("period is not a finite number above 0");
  if (!degrees.length) throw invalid("degrees is empty");
  degrees.forEach((cents, index) => {
    if (typeof cents !== "number" || !Number.isFinite(cents)) throw invalid(`degrees[${index}] is not a finite number`);
    if (index === 0 ? cents !== 0 : cents <= degrees[index - 1]!)
      throw invalid(index === 0 ? "degrees[0] is not 0" : `degrees[${index}] does not ascend`);
    if (cents >= period) throw invalid(`degrees[${index}] is not below period`);
  });
  return Object.freeze({
    reference: Object.freeze({ key, hz }),
    period,
    degrees: Object.freeze([...degrees]),
  });
}

/**
 * Frequency in Hz of `key` under `tuning` (null = 12-TET, A4 = 440 Hz). With n = `degrees.length` and d = key - `reference.key`, the key sounds degree `((d mod n) + n) mod n`
 * of period `floor(d / n)` (keys below the reference wrap downward): `reference.hz * 2^((index * period + degrees[degree]) / 1200)`. A note's `detune` and `expression` add on top.
 */
export function tuningFrequency(tuning: Tuning | null, key: number): number {
  if (!tuning) return 440 * Math.pow(2, (key - 69) / 12);
  const n = tuning.degrees.length;
  const d = key - tuning.reference.key;
  const index = Math.floor(d / n);
  const degree = ((d % n) + n) % n;
  return tuning.reference.hz * Math.pow(2, (index * tuning.period + tuning.degrees[degree]!) / 1200);
}

/** A key as the 12-TET semitone that sounds it and the cents left over: what playback sends (the semitone as the note, the cents added to the note's own detune). */
export type SoundingPitch = Readonly<{ pitch: number; cents: number }>;

/**
 * `key` under `tuning` as the nearest 12-TET semitone (kept in 0-127; a tie goes up) and the cents left over. With no table: the key and 0. Only floating-point noise (under a millionth of a cent)
 * counts as 0, so a table whose every key lands on a semitone, such as 12-EDO from A4 = 440 Hz, adds nothing and keeps a note off the MPE path.
 */
export function soundingPitch(tuning: Tuning | null, key: number): SoundingPitch {
  if (!tuning) return { pitch: key, cents: 0 };
  const semitones = Math.round((69 + 12 * Math.log2(tuningFrequency(tuning, key) / 440)) * 1e9) / 1e9;
  const pitch = Math.max(0, Math.min(127, Math.round(semitones)));
  const cents = (semitones - pitch) * 100;
  return { pitch, cents: Math.abs(cents) < 1e-6 ? 0 : Math.round(cents * 1e6) / 1e6 };
}

/** `note` as it sounds under `tuning`: its pitch replaced by the sounding semitone and the remainder added to its detune. The same object when nothing changes. */
export function tuneNote<T extends { pitch: number; detune?: number }>(tuning: Tuning | null, note: T): T {
  if (!tuning) return note;
  const { pitch, cents } = soundingPitch(tuning, note.pitch);
  if (pitch === note.pitch && cents === 0) return note;
  const detune = (note.detune ?? 0) + cents;
  const { detune: _detune, ...rest } = note;
  return { ...rest, pitch, ...(detune ? { detune } : {}) } as T;
}
