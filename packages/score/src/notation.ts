/**
 * Notation recipe: turn a part's MIDI notes (beats) into measures of written events, and back.
 * Pure functions, no audio and no VexFlow. Positions are ticks (see `meter.ts`); notes are written on a 64th-note grid
 * (whole to 64th notes, dotted down to the 32nd), or on a triplet grid where a beat calls for one (see `tuplets.ts`).
 */
import { LETTERS, LETTER_PC, keyAlter } from "./key";
import { GRID, TICKS_PER_BEAT, measureAtTick, type Measure, type MeasureMap } from "./meter";
import { GROUP_VALUES, findGroups, groupAt, groupId, insideGroup, snapTick, type Tuplet, type TupletGroup } from "./tuplets";

export type { Tuplet, TupletGroup } from "./tuplets";

export { GRID };

export type Spelling = "sharp" | "flat";
/** A note as the layout reads it: `pitch` is a MIDI note number, `start` and `duration` are in beats. */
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
  /** VexFlow duration code without the rest suffix: "w", "h", "q", "8", "16", "32", "64", optionally dotted ("hd"). */
  duration: string;
  dots: number;
  rest: boolean;
  keys: readonly WrittenKey[];
  /** This piece continues into the next event (a tie). */
  tieNext: boolean;
  /** This piece continues an earlier one (no new attack). */
  tiedFrom: boolean;
  /**
   * Set on every note and rest of a triplet (three in the space of two); `length` is then the sounding length, two
   * thirds of the written value. `id` is the same for the events of one group and unique within the staff layout.
   */
  tuplet?: Tuplet;
}>;

// Default spelling of a black key in C major (no key signature): sharps for C#, F#, G#; flats for Eb, Bb.
const DEFAULT_SPELL: Record<number, Spelling> = { 1: "sharp", 3: "flat", 6: "sharp", 8: "sharp", 10: "flat" };

/** The written note for a pitch: letter (0 = C ... 6 = B), alteration (+1, 0, -1) and written octave. */
export type Spelled = { letter: number; alter: number; octave: number };
const spelled = (pitch: number, letter: number, alter: number): Spelled => ({
  letter,
  alter,
  // B♯3 sounds as C4 and C♭4 as B3, so the octave follows the letter.
  octave: (pitch - alter - LETTER_PC[letter]) / 12 - 1,
});

/**
 * Spell a pitch the way the key signature and the person's choices say:
 * 1. A black key with an enharmonic `choice` takes it.
 * 2. A note of the key's scale takes the scale's spelling, so F♯ major writes E♯ for F and G♭ major writes C♭ for B.
 * 3. Another white key stays natural (and prints a natural sign against the signature).
 * 4. Another black key takes sharps in a sharp key, flats in a flat key and, in C, the usual C♯ E♭ F♯ G♯ B♭.
 */
export function spell(pitch: number, choice?: Spelling, key = 0): Spelled {
  const pc = ((pitch % 12) + 12) % 12;
  const natural = LETTER_PC.indexOf(pc);
  if (natural < 0 && choice) return choice === "sharp" ? spelled(pitch, LETTER_PC.indexOf(pc - 1), 1) : spelled(pitch, LETTER_PC.indexOf(pc + 1), -1);
  for (let letter = 0; letter < 7; letter++) {
    const alter = keyAlter(letter, key);
    if ((LETTER_PC[letter] + alter + 12) % 12 === pc) return spelled(pitch, letter, alter);
  }
  if (natural >= 0) return spelled(pitch, natural, 0);
  const mode = key > 0 ? "sharp" : key < 0 ? "flat" : DEFAULT_SPELL[pc];
  return mode === "sharp" ? spelled(pitch, LETTER_PC.indexOf(pc - 1), 1) : spelled(pitch, LETTER_PC.indexOf(pc + 1), -1);
}

/** The pitch as text, spelled like the score (`F♯4`, `B♭3`): `choice` picks the spelling of a black key, `key` is the key signature in fifths. */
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
  { length: 288, code: "w", dots: 1 },
  { length: 192, code: "w", dots: 0 },
  { length: 144, code: "h", dots: 1 },
  { length: 96, code: "h", dots: 0 },
  { length: 72, code: "q", dots: 1 },
  { length: 48, code: "q", dots: 0 },
  { length: 36, code: "8", dots: 1 },
  { length: 24, code: "8", dots: 0 },
  { length: 18, code: "16", dots: 1 },
  { length: 12, code: "16", dots: 0 },
  { length: 9, code: "32", dots: 1 },
  { length: 6, code: "32", dots: 0 },
  { length: 3, code: "64", dots: 0 },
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
 * A dotted value shorter than a dotted eighth (a dotted sixteenth or 32nd) stays inside one beat, so the beat still
 * shows, and is written only where it fills the span exactly (see `splitValues`). Undotted values of a sixteenth or
 * less cannot cross a beat given the alignment rule.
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
  if (v.dots && v.length < 36 && (offset % beat) + v.length > beat) return false;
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
    // A dotted sixteenth or 32nd is written only when it fills what is left, so a long span is not chopped into a chain of them.
    const value =
      VALUES.find((v) => v.length <= left && allowed(measure, offset, v, rest) && (!v.dots || v.length >= 36 || v.length === left)) ??
      VALUES[VALUES.length - 1];
    out.push({ start: pos, length: value.length, code: value.code, dots: value.dots });
    pos += value.length;
    left -= value.length;
  }
  return out;
}

const q = (beats: number) => Math.round((beats * TICKS_PER_BEAT) / GRID) * GRID;

/** The written values of a span inside one triplet group, one or two units each. */
function groupValues(group: TupletGroup, start: number, length: number) {
  const out: { start: number; length: number; code: string; dots: number; tuplet: Tuplet }[] = [];
  const tuplet: Tuplet = { actual: 3, normal: 2, id: groupId(group) };
  let left = Math.max(1, Math.round(length / group.unit));
  let pos = start;
  while (left > 0) {
    const units = left >= 2 ? 2 : 1;
    out.push({ start: pos, length: units * group.unit, code: GROUP_VALUES[group.unit][units - 1], dots: 0, tuplet });
    pos += units * group.unit;
    left -= units;
  }
  return out;
}

/**
 * Lay out one staff. Notes are quantized to 64th notes, or to a triplet grid where a beat calls for one (see
 * `findGroups`: eighth triplets in a beat, quarter triplets in a half note, sixteenth triplets in an eighth, 32nd triplets in a sixteenth); notes
 * sharing a start form a chord with the shortest of their lengths; a note is cut at the next onset and at the edges of a
 * triplet group, and split at bar lines with ties.
 */
export function layoutStaff(
  notes: readonly SourceNote[],
  map: MeasureMap,
  spelling: Readonly<Record<string, Spelling>>,
  key = 0,
  transpose = 0,
): WrittenEvent[][] {
  const end = map.totalTicks;
  // The time points that decide where triplets are written: every start, and every end that is not cut by a later onset.
  const rawStarts = notes.map((n) => n.start * TICKS_PER_BEAT);
  const onsetList = [...new Set(rawStarts)].sort((a, b) => a - b);
  const points: number[] = [];
  notes.forEach((n, i) => {
    const later = onsetList.find((o) => o > rawStarts[i] + 0.5);
    points.push(rawStarts[i], Math.min(rawStarts[i] + n.duration * TICKS_PER_BEAT, later ?? Infinity));
  });
  const groups = findGroups(map, points);
  const lengthOf = (n: SourceNote, start: number) => {
    const rawEnd = (n.start + n.duration) * TICKS_PER_BEAT;
    const g = groupAt(groups, start);
    if (g) return Math.max(g.unit, snapTick(rawEnd, groups) - start);
    return insideGroup(groups, rawEnd) ? Math.max(1, snapTick(rawEnd, groups) - start) : Math.max(GRID, q(n.duration));
  };
  const byStart = new Map<number, SourceNote[]>();
  notes.forEach((n, i) => {
    const s = snapTick(rawStarts[i], groups);
    if (s < 0 || s >= end) return;
    const group = byStart.get(s) ?? [];
    group.push(n);
    byStart.set(s, group);
  });
  const onsets = [...byStart.keys()].sort((a, b) => a - b);
  type Piece = { start: number; length: number; notes: SourceNote[]; first: boolean; last: boolean };
  const pieces: Piece[] = [];
  onsets.forEach((s, i) => {
    const group = byStart.get(s)!.sort((a, b) => a.pitch - b.pitch);
    const next = i + 1 < onsets.length ? onsets[i + 1] : end;
    const length = Math.max(1, Math.min(...group.map((n) => lengthOf(n, s)), next - s, end - s));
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

  /** The written values of a span inside one measure: straight values outside triplet groups, group units inside. */
  const valuesFor = (bar: Measure, start: number, length: number, rest: boolean) => {
    const out: { start: number; length: number; code: string; dots: number; tuplet?: Tuplet }[] = [];
    let pos = start;
    const stop = start + length;
    while (pos < stop) {
      const g = groupAt(groups, pos);
      const upTo = Math.min(stop, g ? g.end : (groups.find((x) => x.start > pos)?.start ?? stop));
      out.push(...(g ? groupValues(g, pos, upTo - pos) : splitValues(bar, pos, upTo - pos, rest)));
      pos = upTo;
    }
    return out;
  };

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
          : valuesFor(bar, from, stop - from, true);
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
          ...("tuplet" in v && v.tuplet ? { tuplet: v.tuplet } : {}),
        });
      }
      from = stop;
    }
  };
  for (const p of pieces) {
    if (p.start > cursor) emitRest(cursor, p.start);
    const values = valuesFor(measureAtTick(map, p.start)!, p.start, p.length, false);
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
        ...(v.tuplet ? { tuplet: v.tuplet } : {}),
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
export const DURATIONS: Record<string, number> = { "64": 0.0625, "32": 0.125, "16": 0.25, "8": 0.5, q: 1, h: 2, w: 4 };
