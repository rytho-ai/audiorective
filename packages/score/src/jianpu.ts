/**
 * Jianpu (numbered notation): the staff written as scale degrees. Pure functions, no audio and no drawing.
 *
 * `layoutJianpu` reads the same notes `layoutStaff` does and re-expresses each written event as a degree of the key (movable do),
 * so measures, values, ties, triplets, voices and spelling all come from `layoutStaff` and are not worked out twice.
 *
 * Conventions, in one place:
 * - A degree is 1 to 7 counted from the key's tonic by written letter (in E flat major, E flat is 1 and D is 7); 0 is a rest.
 * - The accidental is measured from the key's own scale: F sharp in C major is a raised 4, A natural in E flat major is a raised 4 too.
 * - The octave is a count of dots: positive above, negative below. The unmarked register is the octave that begins on the tonic
 *   nearest `reference` (MIDI 60, middle C, by default; the lower tonic wins a tie), so in C major middle C is a bare 1 and in E flat
 *   major E flat above middle C is. A note below that tonic gets dots below its number.
 * - A rest is a 0 and never takes a dash (a dash only extends a sounding note): a rest longer than one beat is written as one 0 per
 *   beat ("0 0 0 0" for a 4/4 bar, "0 0" for a half rest, "0. 0." in 6/8 where the beat is a dotted quarter), cut at the beats of the
 *   meter; a rest shorter than a beat keeps its underlines and augmentation dot.
 * - A quarter is the bare number. Each halving adds an underline; each doubling adds a dash (half: one, dotted half: two, whole: three).
 *   A dot after the number is an augmentation dot (dotted quarter, dotted eighth).
 * - A minor key is written in its relative major's numbering (A minor is "1=C" and its tonic is the 6), the usual practice.
 */
import { LETTER_PC, keyAlter, majorTonic, tonicName, type KeyData } from "./key";
import type { InstrumentId } from "./instruments";
import { isKit } from "./instruments";
import { signatureName, type MeasureMap } from "./meter";
import { layoutStaff, type SourceNote, type Spelling, type WrittenEvent } from "./notation";
import type { Voice } from "./voices";

/** How a note differs from its scale degree: a raised or lowered degree, a natural that cancels one earlier in the bar. */
export type JianpuAccidental = "sharp" | "flat" | "natural" | "double-sharp" | "double-flat";

/** One sounding pitch of a jianpu element, or the rest. */
export type JianpuPitch = Readonly<{
  /** The scale degree, 1 to 7 from the tonic; 0 for a rest. */
  degree: number;
  /** Semitones from the degree's own scale note: +1 raised, -1 lowered, 0 in the scale. Always 0 for a rest. */
  alter: number;
  /** What to print before the number: set when the note is outside the scale, or is a natural cancelling an altered note of the bar. Never on a tied continuation. */
  accidental?: JianpuAccidental;
  /** Dots above the number (positive) or below it (negative); 0 is the unmarked register. */
  octave: number;
  /** MIDI pitch as written (transposition applied); absent on a rest. */
  pitch?: number;
  /** ID of the source note; absent on a rest. */
  noteId?: string;
}>;

/** A tuplet's label and brackets: `actual` notes in the time of `normal` (a triplet is 3 in 2). */
export type JianpuTuplet = Readonly<{
  /** Same as the `tuplet.id` of its elements. */
  id: string;
  /** The number the bracket carries. */
  actual: number;
  /** How many of the same value it takes the place of. */
  normal: number;
  /** Index of its first element in the voice's `elements`. */
  from: number;
  /** Index of its last element in the voice's `elements`, inclusive. */
  to: number;
}>;

/** One number of the line: a note, a chord or a rest, with how long it is written. */
export type JianpuElement = Readonly<{
  /** The ID of the written event it comes from (stable within one layout). */
  id: string;
  /** Start in ticks from the start of the piece. */
  start: number;
  /** Sounding length in ticks. */
  length: number;
  /** Whether it is a rest (one pitch with degree 0). */
  rest: boolean;
  /** What sounds, highest pitch first (the top of the stack first); one entry for a note or a rest, several for a chord. */
  pitches: readonly JianpuPitch[];
  /** Lines under the number: 0 for a quarter or longer, 1 for an eighth, 2 for a sixteenth, 3 for a 32nd, 4 for a 64th. */
  underlines: number;
  /** Dashes after the number: 1 for a half, 2 for a dotted half, 3 for a whole. Always 0 for a rest. */
  dashes: number;
  /** Augmentation dots after the number (and after any dashes). */
  dots: number;
  /** This one is tied to the next element (draw an arc to it). */
  tieNext: boolean;
  /** This one continues an earlier element (no new attack). */
  tiedFrom: boolean;
  /**
   * The underline group: elements with underlines that follow each other inside one beat of the meter share an ID (the beat is a
   * dotted quarter in 6/8). A renderer draws one first line under the group, and the second, third or fourth line under the run of
   * elements that have that many underlines. Absent when `underlines` is 0.
   */
  group?: string;
  /** Set on the pieces of a rest that is written as one 0 per beat; `of` is the ID of the written event, `index` counts from 0 (the first piece keeps the event's ID). */
  piece?: Readonly<{ of: string; index: number }>;
  /** Set on every member of a tuplet; the voice's `tuplets` list gives the span. */
  tuplet?: Readonly<{ id: string; actual: number; normal: number }>;
}>;

/** The elements of one voice in one measure, in time order. */
export type JianpuVoice = Readonly<{
  /** 1 or 2 (see `assignVoices`). */
  voice: Voice;
  /** The numbers of the voice, rests included. */
  elements: readonly JianpuElement[];
  /** The tuplet brackets of the voice. */
  tuplets: readonly JianpuTuplet[];
}>;

/** One measure of jianpu: one voice, or two when the measure is written in two voices (voice 1 first). */
export type JianpuMeasure = Readonly<{
  /** Zero-based measure index. */
  index: number;
  /** The measure's own signature, "3/4". */
  meter: string;
  /** The voices of the measure; a measure with no notes holds a voice 1 with its rests. */
  voices: readonly JianpuVoice[];
}>;

/** The header of a piece of jianpu: "1=E♭  3/4". */
export type JianpuHeader = Readonly<{
  /** The key as the header writes it: "1=E♭". */
  key: string;
  /** The letter of the tonic: "E". */
  tonic: string;
  /** "♯", "♭" or "" for the tonic. */
  tonicAccidental: string;
  /** The meter at the start, "3/4" (a piece that changes meter lists the later ones in each measure's `meter`). */
  meter: string;
  /** Key and meter in one line: "1=E♭ 3/4". */
  text: string;
}>;

/** A staff in jianpu: the header and the measures. */
export type Jianpu = Readonly<{ header: JianpuHeader; measures: readonly JianpuMeasure[] }>;

/** What `layoutJianpu` can be told besides the notes. */
export type JianpuOptions = Readonly<{
  /** Written spelling choices by note ID, as for `layoutStaff`. */
  spelling?: Readonly<Record<string, Spelling>>;
  /** Semitones between sounding and written pitch (a transposing instrument), as for `layoutStaff`. Default 0. */
  transpose?: number;
  /** `false` writes everything in one voice. Default true. */
  voices?: boolean;
  /** MIDI pitch that picks the unmarked register: the tonic nearest it is the bare 1. Default 60 (middle C). */
  reference?: number;
  /** The staff's instrument. A drum kit has no scale degrees, so `layoutJianpu` returns `null` for one. */
  instrument?: InstrumentId;
}>;

const UNDERLINES: Record<string, number> = { "8": 1, "16": 2, "32": 3, "64": 4 };

/**
 * The header for a key and a meter: "1=E♭" and "3/4". A minor key is written as its relative major (A minor, no
 * sharps or flats, reads "1=C").
 */
export function jianpuHeader(key: KeyData, meter: string): JianpuHeader {
  const name = tonicName(key.fifths);
  const tonic = name.charAt(0);
  const tonicAccidental = name.slice(1);
  return { key: `1=${name}`, tonic, tonicAccidental, meter, text: `1=${name} ${meter}` };
}

/** The tonic nearest `reference` (the lower one on a tie), as a MIDI pitch. */
function tonicPitch(fifths: number, reference: number): number {
  const { letter, alter } = majorTonic(fifths);
  const pc = (LETTER_PC[letter] + alter + 120) % 12;
  const below = reference - ((((reference - pc) % 12) + 12) % 12);
  return reference - below <= below + 12 - reference ? below : below + 12;
}

const parseKey = (key: string): { letter: number; alter: number } => {
  const letter = "cdefgab".indexOf(key.charAt(0));
  const marks = key.slice(1, key.indexOf("/"));
  return { letter, alter: marks.includes("#") ? marks.length : -marks.length };
};

function accidentalFor(alter: number): JianpuAccidental | undefined {
  if (alter >= 2) return "double-sharp";
  if (alter === 1) return "sharp";
  if (alter === -1) return "flat";
  if (alter <= -2) return "double-flat";
  return undefined;
}

/** How a rest of this many ticks (a beat or less) is written: its underlines and augmentation dot. */
function restValue(length: number): { underlines: number; dots: number } | undefined {
  if (length === 48 || length === 96 || length === 192) return { underlines: 0, dots: 0 };
  if (length === 72) return { underlines: 0, dots: 1 };
  for (const [base, underlines] of [
    [24, 1],
    [12, 2],
    [6, 3],
    [3, 4],
  ] as const) {
    if (length === base) return { underlines, dots: 0 };
    if (length === base * 1.5) return { underlines, dots: 1 };
  }
  return undefined;
}

/** Dashes and dots after a number that is a half note or longer, from its sounding length (a bar rest counts the bar). */
function longValue(e: WrittenEvent): { dashes: number; dots: number } {
  if (e.tuplet) return { dashes: e.duration.startsWith("w") ? 3 : 1, dots: e.dots };
  const quarters = Math.floor(e.length / 48);
  const rest = e.length - quarters * 48;
  return { dashes: Math.max(0, quarters - 1), dots: rest === 36 ? 2 : rest > 0 ? 1 : 0 };
}

/**
 * Lay out one staff as jianpu. Takes the notes `layoutStaff` takes, and a key (its `fifths` and `mode`); the mode only matters to
 * the header, since a minor key is numbered like its relative major. The measures come from `layoutStaff`, so rounding to the
 * grid, ties across bar lines, triplets, rests and the two voices are the staff's own.
 *
 * Returns `null` when `options.instrument` is a drum kit: a drum staff has no scale degrees (use `layoutDrumStaff`).
 */
export function layoutJianpu(notes: readonly SourceNote[], map: MeasureMap, key: KeyData, options: JianpuOptions = {}): Jianpu | null {
  if (options.instrument && isKit(options.instrument)) return null;
  const written = layoutStaff(notes, map, options.spelling ?? {}, key.fifths, options.transpose ?? 0, options.voices ?? true);
  const tonic = majorTonic(key.fifths);
  const tonicBase = tonicPitch(key.fifths, options.reference ?? 60);

  const measures = written.map((events, index): JianpuMeasure => {
    const bar = map.measures[index];
    // Accidentals last to the bar line, across both voices, so the events are read in time order, voice 1 first.
    const order = events.map((_, i) => i).sort((a, b) => events[a].start - events[b].start || (events[a].voice ?? 1) - (events[b].voice ?? 1));
    const lastAlter = new Map<string, number>();
    const made = new Map<number, JianpuElement[]>();
    for (const i of order) {
      const e = events[i];
      const pitches: JianpuPitch[] = e.rest
        ? [{ degree: 0, alter: 0, octave: 0 }]
        : e.keys
            .map((k): JianpuPitch => {
              const { letter, alter } = parseKey(k.key);
              const diff = alter - keyAlter(letter, key.fifths);
              const degree = ((letter - tonic.letter + 7) % 7) + 1;
              const octave = Math.floor((k.pitch - diff - tonicBase) / 12);
              const slot = `${degree}:${octave}`;
              const earlier = lastAlter.get(slot) ?? 0;
              lastAlter.set(slot, diff);
              const accidental = e.tiedFrom ? undefined : diff !== 0 ? accidentalFor(diff) : earlier !== 0 ? "natural" : undefined;
              return { degree, alter: diff, ...(accidental ? { accidental } : {}), octave, pitch: k.pitch, noteId: k.noteId };
            })
            .sort((a, b) => b.pitch! - a.pitch!);
      const long = e.duration.startsWith("h") || e.duration.startsWith("w");
      const { dashes, dots } = long && !e.rest ? longValue(e) : { dashes: 0, dots: e.dots };
      const base = {
        id: e.id,
        start: e.start,
        length: e.length,
        rest: e.rest,
        pitches,
        underlines: UNDERLINES[e.duration.replace("d", "")] ?? 0,
        dashes,
        dots,
        tieNext: e.tieNext,
        tiedFrom: e.tiedFrom,
        ...(e.tuplet ? { tuplet: { id: e.tuplet.id, actual: e.tuplet.actual, normal: e.tuplet.normal } } : {}),
      } satisfies JianpuElement;
      if (!e.rest || e.tuplet) {
        made.set(i, [base]);
        continue;
      }
      // A rest never takes a dash: one 0 per beat, cut where the meter's beats fall; shorter pieces keep underlines and a dot.
      const cuts = [e.start];
      for (
        let t = bar.startTick + (Math.floor((e.start - bar.startTick) / bar.beatTicks) + 1) * bar.beatTicks;
        t < e.start + e.length;
        t += bar.beatTicks
      )
        cuts.push(t);
      cuts.push(e.start + e.length);
      made.set(
        i,
        cuts.slice(0, -1).map((from, index): JianpuElement => {
          const length = cuts[index + 1] - from;
          const value = restValue(length);
          return {
            ...base,
            id: index ? `${e.id}~${index}` : e.id,
            start: from,
            length,
            underlines: value?.underlines ?? base.underlines,
            dots: value?.dots ?? base.dots,
            tieNext: false,
            tiedFrom: false,
            ...(cuts.length > 2 ? { piece: { of: e.id, index } } : {}),
          };
        }),
      );
    }

    const lanes = new Map<Voice, JianpuElement[]>();
    events.forEach((e, i) => {
      const lane = lanes.get(e.voice ?? 1) ?? [];
      lane.push(...made.get(i)!);
      lanes.set(e.voice ?? 1, lane);
    });
    const voices = [...lanes.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([voice, list]): JianpuVoice => {
        list.sort((a, b) => a.start - b.start);
        let open: { beat: number; id: string; end: number } | undefined;
        const elements = list.map((el) => {
          if (el.underlines === 0) {
            open = undefined;
            return el;
          }
          const beat = Math.floor((el.start - bar.startTick) / bar.beatTicks);
          if (!open || open.beat !== beat || open.end !== el.start) open = { beat, id: `g${el.id}`, end: el.start };
          open.end = el.start + el.length;
          return { ...el, group: open.id };
        });
        const tuplets: JianpuTuplet[] = [];
        elements.forEach((el, at) => {
          if (!el.tuplet) return;
          const last = tuplets[tuplets.length - 1];
          if (last && last.id === el.tuplet.id) tuplets[tuplets.length - 1] = { ...last, to: at };
          else tuplets.push({ id: el.tuplet.id, actual: el.tuplet.actual, normal: el.tuplet.normal, from: at, to: at });
        });
        return { voice, elements, tuplets };
      });
    return { index, meter: signatureName(bar.numerator, bar.denominator), voices };
  });

  const first = map.measures[0];
  return { header: jianpuHeader(key, signatureName(first.numerator, first.denominator)), measures };
}
