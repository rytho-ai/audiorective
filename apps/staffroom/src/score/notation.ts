/**
 * Notation recipe: turn a part's MIDI notes (beats) into measures of written events, and back.
 * Pure functions, no audio and no VexFlow. Positions are ticks (see `meter.ts`); notes are written on a sixteenth grid.
 */
import { TICKS_PER_BEAT, measureAtTick, type Measure, type MeasureMap } from "./meter";

/** Ticks in the finest value the score writes today, a sixteenth note. */
export const GRID = TICKS_PER_BEAT / 4;

export type Spelling = "sharp" | "flat";
export type SourceNote = Readonly<{ id: string; pitch: number; start: number; duration: number }>;

export type WrittenKey = Readonly<{
  noteId: string;
  pitch: number;
  /** VexFlow key such as "c#/4". */
  key: string;
  /** Accidental to print: "#", "b", "n" or none. */
  accidental?: "#" | "b" | "n";
}>;

export type WrittenEvent = Readonly<{
  /** Stable within one layout: measure, start and kind. */
  id: string;
  measure: number;
  /** Start in ticks from the piece start. */
  start: number;
  /** Length in ticks. */
  length: number;
  /** VexFlow duration code without the rest suffix: "w", "h", "q", "8", "16", optionally dotted ("hd"). */
  duration: string;
  dots: number;
  rest: boolean;
  keys: readonly WrittenKey[];
  /** This piece continues into the next event (a tie). */
  tieNext: boolean;
  /** This piece continues an earlier one (no new attack). */
  tiedFrom: boolean;
}>;

const LETTERS = ["c", "d", "e", "f", "g", "a", "b"] as const;
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
// Default spelling in C major: sharps for C#, F#, G#; flats for Eb, Bb.
const DEFAULT_SPELL: Record<number, Spelling> = { 1: "sharp", 3: "flat", 6: "sharp", 8: "sharp", 10: "flat" };

const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F
/** Alteration a key signature gives a letter (0-6): +1, -1 or 0. */
export function keyAlter(letter: number, key: number): number {
  if (key > 0) return SHARP_ORDER.slice(0, key).includes(letter) ? 1 : 0;
  if (key < 0) return FLAT_ORDER.slice(0, -key).includes(letter) ? -1 : 0;
  return 0;
}
export const KEY_NAMES: Record<number, string> = {
  [-6]: "Gb",
  [-5]: "Db",
  [-4]: "Ab",
  [-3]: "Eb",
  [-2]: "Bb",
  [-1]: "F",
  0: "C",
  1: "G",
  2: "D",
  3: "A",
  4: "E",
  5: "B",
  6: "F#",
};

export function spell(pitch: number, choice?: Spelling, key = 0): { letter: number; alter: number; octave: number } {
  const pc = ((pitch % 12) + 12) % 12;
  const natural = LETTER_PC.indexOf(pc);
  let octave = Math.floor(pitch / 12) - 1;
  if (natural >= 0) return { letter: natural, alter: 0, octave };
  const mode = choice ?? (key > 0 ? "sharp" : key < 0 ? "flat" : DEFAULT_SPELL[pc]);
  if (mode === "sharp") return { letter: LETTER_PC.indexOf(pc - 1), alter: 1, octave };
  let letter = LETTER_PC.indexOf(pc + 1);
  if (pc + 1 === 12) {
    letter = 0;
    octave += 1;
  }
  return { letter, alter: -1, octave };
}

export function pitchName(pitch: number, choice?: Spelling, key = 0): string {
  const s = spell(pitch, choice, key);
  return LETTERS[s.letter].toUpperCase() + (s.alter > 0 ? "♯" : s.alter < 0 ? "♭" : "") + s.octave;
}

/** Nearest pitch with this letter (natural) to a reference pitch. */
export function pitchForLetter(letter: string, reference: number): number {
  const pc = LETTER_PC[LETTERS.indexOf(letter.toLowerCase() as (typeof LETTERS)[number])];
  let best = pc;
  for (let octave = 0; octave <= 10; octave++) {
    const candidate = octave * 12 + pc;
    if (Math.abs(candidate - reference) < Math.abs(best - reference)) best = candidate;
  }
  return best;
}

/** Written values, longest first, with their length in ticks. */
const VALUES: readonly { length: number; code: string; dots: number }[] = [
  { length: 72, code: "w", dots: 1 },
  { length: 48, code: "w", dots: 0 },
  { length: 36, code: "h", dots: 1 },
  { length: 24, code: "h", dots: 0 },
  { length: 18, code: "q", dots: 1 },
  { length: 12, code: "q", dots: 0 },
  { length: 9, code: "8", dots: 1 },
  { length: 6, code: "8", dots: 0 },
  { length: 3, code: "16", dots: 0 },
];

/**
 * The rules that decide which written value may sit at a place in a measure. `offset` is ticks from the measure start.
 * They keep the beats readable: a value does not hide a beat onset it does not start on.
 *
 * Every meter
 * - A value is aligned to its own size: an undotted value starts on a multiple of its length, a dotted one on a multiple
 *   of its undotted length. This gives the usual binary hierarchy (a half on a half-note boundary, an eighth on an eighth).
 * - A rest never takes a dot, except the beat of a compound meter (the dotted-quarter rest of 6/8).
 * - A completely empty measure is not split at all: it is one whole-measure rest (see `layoutStaff`).
 *
 * 4/4 keeps the rules the app always had: a value does not cross the middle of the bar (beat 3), except that a value
 * starting the bar may run through it (whole note, dotted half, and also a dotted quarter on beat 1).
 *
 * Other simple meters (2/4, 3/4, 2/2, 3/8, 5/4 ...) are stricter: a value does not cross a beat onset, except one that
 * starts the bar and fills it. So in 3/4 only quarters, their subdivisions and a dotted half that starts on beat 1
 * are allowed: a half note, a dotted quarter or a tied value never hides beat 2 or 3. In 2/4 the half note is the
 * whole bar. In 2/2 the beat is the half note: half notes sit on the beats, a quarter or a dotted quarter stays
 * inside one of them, and only the whole note starts the bar.
 *
 * Compound meters (6/8, 9/8, 12/8) count the dotted quarter as the beat. A value is either smaller than the beat and
 * inside one beat (eighth, quarter, dotted eighth, sixteenth), or a whole number of beats starting on a beat: a
 * dotted quarter anywhere, a dotted half (two beats) when it fills the bar (6/8) or sits on a half-bar boundary of
 * 12/8, a dotted whole when it fills 12/8. 9/8 has no two-beat value except as a tie of dotted quarters.
 */
function allowed(measure: Measure, offset: number, v: { length: number; dots: number }, rest: boolean): boolean {
  const { beatTicks: beat, compound } = measure;
  if (v.dots && rest && !(compound && v.length === beat)) return false;
  const fills = offset === 0 && v.length === measure.ticks;
  if (compound) {
    if (v.length % beat === 0) {
      if (offset % beat !== 0) return false;
      if (v.length === beat || fills) return true;
      // two beats of 12/8 on a half-bar boundary
      return measure.ticks === beat * 4 && v.length === beat * 2 && offset % (beat * 2) === 0;
    }
    // Inside one beat a note starts on the beat's eighth subdivision (or on its own size, when smaller), so a quarter
    // may start on the second eighth of the beat and end with it. A rest keeps to its own size: eighth rests there.
    const local = offset % beat;
    const base = v.dots ? (v.length / 3) * 2 : v.length;
    return local % (rest ? base : Math.min(base, beat / 3)) === 0 && local + v.length <= beat;
  }
  const base = v.dots ? (v.length / 3) * 2 : v.length;
  if (offset % base !== 0) return false;
  const legacy = measure.numerator === 4 && measure.denominator === 4;
  const limit = legacy ? measure.ticks / 2 : beat;
  const crosses = Math.floor(offset / limit) !== Math.floor((offset + v.length - 1) / limit);
  return !crosses || (legacy ? offset === 0 : fills);
}

/** Split a span inside one measure into the written values `allowed` lets sit there, longest first. */
function splitValues(measure: Measure, start: number, length: number, rest = false) {
  const out: { start: number; length: number; code: string; dots: number }[] = [];
  let pos = start;
  let left = length;
  while (left > 0) {
    const offset = pos - measure.startTick;
    const value = VALUES.find((v) => v.length <= left && allowed(measure, offset, v, rest)) ?? VALUES[VALUES.length - 1];
    out.push({ start: pos, length: value.length, code: value.code, dots: value.dots });
    pos += value.length;
    left -= value.length;
  }
  return out;
}

const q = (beats: number) => Math.round((beats * TICKS_PER_BEAT) / GRID) * GRID;

/**
 * Lay out one staff. Notes are quantized to sixteenths; notes sharing a start form a chord with the
 * shortest of their lengths; a note is cut at the next onset and split at bar lines with ties.
 */
export function layoutStaff(
  notes: readonly SourceNote[],
  map: MeasureMap,
  spelling: Readonly<Record<string, Spelling>>,
  key = 0,
  transpose = 0,
): WrittenEvent[][] {
  const end = map.totalTicks;
  const byStart = new Map<number, SourceNote[]>();
  for (const n of notes) {
    const s = q(n.start);
    if (s < 0 || s >= end) continue;
    const group = byStart.get(s) ?? [];
    group.push(n);
    byStart.set(s, group);
  }
  const onsets = [...byStart.keys()].sort((a, b) => a - b);
  type Piece = { start: number; length: number; notes: SourceNote[]; first: boolean; last: boolean };
  const pieces: Piece[] = [];
  onsets.forEach((s, i) => {
    const group = byStart.get(s)!.sort((a, b) => a.pitch - b.pitch);
    const next = i + 1 < onsets.length ? onsets[i + 1] : end;
    const length = Math.max(1, Math.min(...group.map((n) => Math.max(1, q(n.duration))), next - s, end - s));
    // split at bar lines
    let pos = s;
    let left = length;
    while (left > 0) {
      const bar = measureAtTick(map, pos)!;
      const room = bar.startTick + bar.ticks - pos;
      const take = Math.min(room, left);
      pieces.push({ start: pos, length: take, notes: group, first: pos === s, last: take === left });
      pos += take;
      left -= take;
    }
  });

  const result: WrittenEvent[][] = map.measures.map(() => []);
  let cursor = 0;
  const emitRest = (from: number, to: number) => {
    while (from < to) {
      const bar = measureAtTick(map, from)!;
      const m = bar.index;
      const stop = Math.min(to, bar.startTick + bar.ticks);
      // A whole empty measure is one whole rest.
      const spans =
        from === bar.startTick && stop - from === bar.ticks
          ? [{ start: from, length: bar.ticks, code: "w", dots: 0 }]
          : splitValues(bar, from, stop - from, true);
      for (const v of spans) {
        result[m].push({
          id: `r${v.start}`,
          measure: m,
          start: v.start,
          length: v.length,
          duration: v.code,
          dots: v.dots,
          rest: true,
          keys: [],
          tieNext: false,
          tiedFrom: false,
        });
      }
      from = stop;
    }
  };
  for (const p of pieces) {
    if (p.start > cursor) emitRest(cursor, p.start);
    const values = splitValues(measureAtTick(map, p.start)!, p.start, p.length);
    values.forEach((v, k) => {
      const m = measureAtTick(map, v.start)!.index;
      result[m].push({
        id: `n${v.start}`,
        measure: m,
        start: v.start,
        length: v.length,
        duration: v.code,
        dots: v.dots,
        rest: false,
        keys: p.notes.map((n) => ({ noteId: n.id, pitch: n.pitch + transpose, key: "" })),
        tieNext: k < values.length - 1 || !p.last,
        tiedFrom: k > 0 || !p.first,
      });
    });
    cursor = p.start + p.length;
  }
  if (cursor < end) emitRest(cursor, end);

  // Spell keys and decide which accidentals print: an alteration lasts to the bar line.
  for (const measure of result) {
    const state = new Map<string, number>();
    measure.forEach((ev, i) => {
      if (ev.rest) return;
      const keys = ev.keys.map((k) => {
        const s = spell(k.pitch, spelling[k.noteId], key);
        const name = LETTERS[s.letter];
        const slot = `${name}${s.octave}`;
        const current = state.get(slot) ?? keyAlter(s.letter, key);
        let accidental: WrittenKey["accidental"];
        if (!ev.tiedFrom && current !== s.alter) accidental = s.alter > 0 ? "#" : s.alter < 0 ? "b" : "n";
        state.set(slot, s.alter);
        return { ...k, key: `${name}${s.alter > 0 ? "#" : s.alter < 0 ? "b" : ""}/${s.octave}`, ...(accidental ? { accidental } : {}) };
      });
      measure[i] = { ...ev, keys };
    });
  }
  return result;
}

/** Remove what a new note or rest at [start, start + length) (beats) would overwrite on one staff. */
export function clearSpan<T extends { start: number; duration: number }>(
  draft: T[],
  start: number,
  length: number,
  onStaff: (n: T) => boolean,
): void {
  const end = start + length;
  for (let i = draft.length - 1; i >= 0; i--) {
    const n = draft[i];
    if (!onStaff(n)) continue;
    const nEnd = n.start + n.duration;
    if (n.start >= start - 1e-9 && n.start < end - 1e-9) draft.splice(i, 1);
    else if (n.start < start - 1e-9 && nEnd > start + 1e-9) n.duration = start - n.start;
  }
}

/** Duration in beats of a palette value. */
export const DURATIONS: Record<string, number> = { "16": 0.25, "8": 0.5, q: 1, h: 2, w: 4 };
