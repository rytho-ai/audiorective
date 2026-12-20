/**
 * What the layout does to the notes of a part: the staves and voices a part is written in, and which notes the
 * layout cannot place exactly (a start or length that is not on the 64th-note grid or a 3:2 triplet grid, such as a
 * quintuplet or a 128th note). Pure; the exporter reports them as moved or shortened, the importer as approximated.
 */
import { layoutDrumStaff } from "../drums";
import { INSTRUMENTS, isKit, isTab, type StaffSpec } from "../instruments";
import { buildMeasureMapFor, TICKS_PER_BEAT, beatsOf, type MeasureMap, type SignatureChange } from "../meter";
import { layoutStaff, type SourceNote, type Spelling, type WrittenEvent } from "../notation";
import { onStaff } from "../staff";
import { assignVoices, type Voice } from "../voices";
import type { Dropped, ScoreDoc, ScoreNote, ScorePart } from "./doc";

const EPS = 1e-6;

/** The tuplet of a written event; the layout adds it to events of a triplet (see the layout contract). */
export type EventTuplet = Readonly<{ actual: number; normal: number; id: string }>;
export type Event = WrittenEvent & Readonly<{ tuplet?: EventTuplet }>;
export type Layout = (
  notes: readonly SourceNote[],
  map: MeasureMap,
  spelling: Readonly<Record<string, Spelling>>,
  key?: number,
  transpose?: number,
  /** False writes every note in one voice; the exporter lays out voices one by one. */
  voices?: boolean,
) => readonly (readonly Event[])[];

/** The measure map a doc's time signatures and notes make: its measures, and as many more as the last note needs. */
export function measureMapOf(d: ScoreDoc): MeasureMap {
  const sigs = [...d.timeSignatures].sort((a, b) => a.measure - b.measure);
  const first = sigs.find((s) => s.measure <= 0) ?? { numerator: 4, denominator: 4 };
  let sig: readonly [number, number] = [first.numerator, first.denominator];
  const changes: SignatureChange[] = [];
  let beat = 0;
  const count = Math.max(1, d.measureCount);
  const starts: number[] = [];
  for (let m = 0; m < count; m++) {
    const s = m > 0 ? sigs.find((x) => x.measure === m) : undefined;
    if (s && (s.numerator !== sig[0] || s.denominator !== sig[1])) {
      sig = [s.numerator, s.denominator];
      changes.push({ beat, numerator: s.numerator, denominator: s.denominator });
    }
    starts.push(beat);
    beat += beatsOf(sig[0], sig[1]);
  }
  // A drum hit has no length on the staff: only its start can add a measure.
  const lastEnd = Math.max(0, ...d.parts.flatMap((p) => p.notes.map((n) => n.start + (isKit(p.instrument) ? 0 : n.duration))));
  return buildMeasureMapFor([first.numerator, first.denominator], changes, Math.max(beat, lastEnd));
}

/** One voice of one plain staff, laid out: `staff` counts from 0 over the instrument's staves, tab staves included. */
export type LaidVoice = { staff: number; voice: number; events: readonly (readonly Event[])[] };

/** The plain (not tablature) staves a part is written on, as indexes into the instrument's staves. */
export function plainStaves(part: ScorePart): { specs: readonly StaffSpec[]; plain: number[] } {
  const inst = INSTRUMENTS[part.instrument];
  const staffCount = Math.max(1, Math.min(part.staves || inst.staves.length, inst.staves.length));
  const specs = inst.staves.slice(0, staffCount);
  return { specs, plain: specs.flatMap((s, i) => (isTab(s) ? [] : [i])) };
}

/**
 * Lay out every voice of every plain staff of a part, the way the exporter writes them. The two voices of a staff are the
 * ones the app writes (`assignVoices`: a note's own voice from `voices`, else the automatic rule); a voice that still has
 * overlapping notes (legato, or three lines at once) is split further, so no note is cut. Voice 0 is the first voice (stems up) and
 * voice 1 the second (stems down), when the staff has one; further voices follow.
 */
export function layoutVoices(
  part: ScorePart,
  map: MeasureMap,
  spelling: Readonly<Record<string, Spelling>>,
  layout: Layout,
  key = 0,
  transpose = 0,
  voices: Readonly<Record<string, Voice>> = {},
): LaidVoice[] {
  const { plain } = plainStaves(part);
  const sourceOf = (n: ScoreNote): SourceNote => ({ id: n.key, pitch: n.pitch, start: n.start, duration: n.duration });
  return plain.flatMap((si) => {
    const notes = part.notes.filter((n) => (plain.length > 1 ? onStaff(part.instrument, si, n.pitch) : true));
    const assigned = assignVoices(notes.map((n) => ({ ...sourceOf(n), ...(voices[n.key] ? { voice: voices[n.key] } : {}) })));
    const lanes = [1, 2].map((v) => splitVoices(notes.filter((n) => (assigned.get(n.key) ?? 1) === v)));
    const second = lanes[1].flat().length > 0;
    const ordered = [lanes[0][0], ...(second ? [lanes[1][0]] : []), ...lanes[0].slice(1), ...(second ? lanes[1].slice(1) : [])];
    return ordered.map((voiceNotes, k) => ({
      staff: si,
      voice: k,
      events: layout(voiceNotes.map(sourceOf), map, spelling, key, transpose, false),
    }));
  });
}

/** A note the layout wrote at another place or length than it has, in beats. `written*` is NaN for a note not written at all. */
export type Approximation = {
  key: string;
  /** 0-based measure of the note's true start. */
  measure: number;
  start: number;
  duration: number;
  writtenStart: number;
  writtenDuration: number;
};

/**
 * Ticks of difference below which a note counts as written exactly: a quarter of a tick, five thousandths of a beat
 * (2.6 ms at 120 bpm). Files round their durations to whole divisions (a triplet of 85 in 256 is 0.332 beat), which is
 * below that; a quintuplet or a 128th note is far above it.
 */
const TOLERANCE = 0.25;

/** The notes of a part that the laid-out voices do not write at their true start and length. */
export function approximations(part: ScorePart, voices: readonly LaidVoice[], map: MeasureMap): Approximation[] {
  const spans = new Map<string, { start: number; end: number }>();
  for (const v of voices)
    for (const evs of v.events)
      for (const ev of evs) {
        if (ev.rest) continue;
        for (const k of ev.keys) {
          const span = spans.get(k.noteId);
          if (!span) spans.set(k.noteId, { start: ev.start, end: ev.start + ev.length });
          else {
            span.start = Math.min(span.start, ev.start);
            span.end = Math.max(span.end, ev.start + ev.length);
          }
        }
      }
  const out: Approximation[] = [];
  for (const n of part.notes) {
    const span = spans.get(n.key);
    const measure = Math.max(
      0,
      map.measures.findLastIndex((m) => m.startBeat <= n.start + EPS),
    );
    if (!span) {
      out.push({ key: n.key, measure, start: n.start, duration: n.duration, writtenStart: NaN, writtenDuration: NaN });
      continue;
    }
    const ws = span.start / TICKS_PER_BEAT;
    const wd = (span.end - span.start) / TICKS_PER_BEAT;
    if (Math.abs(ws - n.start) * TICKS_PER_BEAT > TOLERANCE || Math.abs(wd - n.duration) * TICKS_PER_BEAT > TOLERANCE)
      out.push({ key: n.key, measure, start: n.start, duration: n.duration, writtenStart: ws, writtenDuration: wd });
  }
  return out;
}

const r4 = (x: number): string => String(Math.round(x * 1e4) / 1e4);

/** Where a note is, for a report: the measure and the beat in it, counted from 1 in quarter notes. */
export function whereIs(a: Approximation, map: MeasureMap): string {
  return `measure ${a.measure + 1}, beat ${beatIn(a.measure, a.start, map)}`;
}

/** A beat position as the beat in its measure, counted from 1 in quarter notes. */
export const beatIn = (measure: number, beat: number, map: MeasureMap): string => r4(beat - (map.measures[measure]?.startBeat ?? 0) + 1);

/**
 * Why a note cannot be written exactly, in words for a report: shorter than a 64th; a triplet in a compound meter
 * (6/8, 9/8, 12/8, where the score writes none); anything else is off the grid (a quintuplet, a nested tuplet).
 */
function causeOf(a: Approximation, map: MeasureMap): string {
  if (a.duration * TICKS_PER_BEAT < 3 - TOLERANCE) return "finer than a 64th";
  const bar = map.measures[a.measure];
  if (bar?.compound) {
    const onTriplet = (beat: number) => {
      const ticks = (beat - bar.startBeat) * TICKS_PER_BEAT;
      const r = ((ticks % 4) + 4) % 4;
      return Math.min(r, 4 - r) <= TOLERANCE && Math.min(((ticks % 3) + 3) % 3, 3 - (((ticks % 3) + 3) % 3)) > TOLERANCE;
    };
    if (onTriplet(a.start) || onTriplet(a.start + a.duration)) return "triplet in a compound meter";
  }
  return "off the notation grid";
}

/**
 * The approximated notes of every part of a doc, as the importer's `dropped` list: each note keeps its true start and
 * length in the doc; this says the notation cannot write it exactly. One entry per note, grouped by cause in `what`.
 */
export function approximatedNotes(doc: ScoreDoc): Dropped[] {
  const map = measureMapOf(doc);
  const out: Dropped[] = [];
  doc.parts.forEach((part, pi) => {
    const id = part.id || `P${pi + 1}`;
    if (isKit(part.instrument)) {
      // A drum hit is written where it starts; its length is not written, so only an off-grid start is approximate.
      const kit = layoutDrumStaff(
        part.notes.map((n) => ({ id: n.key, pitch: n.pitch, start: n.start, duration: n.duration })),
        map,
      );
      const at = new Map<string, number>();
      for (const m of kit.measures) for (const ev of [...m.up, ...m.down]) for (const k of ev.keys) at.set(k.noteId, ev.start);
      for (const n of part.notes) {
        const written = at.get(n.key);
        const measure = Math.max(
          0,
          map.measures.findLastIndex((m) => m.startBeat <= n.start + EPS),
        );
        if (written === undefined || Math.abs(written / TICKS_PER_BEAT - n.start) * TICKS_PER_BEAT > TOLERANCE) {
          const a: Approximation = {
            key: n.key,
            measure,
            start: n.start,
            duration: n.duration,
            writtenStart: (written ?? NaN) / TICKS_PER_BEAT,
            writtenDuration: n.duration,
          };
          out.push({
            what: `approximated note: ${causeOf(a, map)}`,
            where: `part ${id}, ${whereIs(a, map)}: starts ${r4(a.start)}, written ${r4(a.writtenStart)}`,
            count: 1,
          });
        }
      }
      return;
    }
    for (const a of approximations(part, layoutVoices(part, map, doc.spelling, layoutStaff as Layout, 0, 0, doc.voices), map)) {
      out.push({
        what: `approximated note: ${causeOf(a, map)}`,
        where: `part ${id}, ${whereIs(a, map)}: starts ${r4(a.start)}, length ${r4(a.duration)} beat, written ${r4(a.writtenStart)} and ${r4(a.writtenDuration)}`,
        count: 1,
      });
    }
  });
  return out.sort((x, y) => x.what.localeCompare(y.what));
}

/**
 * Split a staff's notes into voices so that no voice has overlapping notes: notes with the same start and length stay
 * together as a chord, the others go to the first voice that is free. A staff with no overlap is one voice.
 */
export function splitVoices(notes: readonly ScoreNote[]): ScoreNote[][] {
  const sorted = [...notes].sort((a, b) => a.start - b.start || b.duration - a.duration || a.pitch - b.pitch);
  const voices: { start: number; end: number; notes: ScoreNote[] }[] = [];
  for (const n of sorted) {
    const end = n.start + n.duration;
    const v = voices.find((x) => (Math.abs(n.start - x.start) < EPS && Math.abs(end - x.end) < EPS) || n.start >= x.end - EPS);
    if (v) {
      v.notes.push(n);
      if (n.start > v.start + EPS || end > v.end) {
        v.start = n.start;
        v.end = end;
      }
    } else voices.push({ start: n.start, end, notes: [n] });
  }
  return voices.length ? voices.map((v) => v.notes) : [[]];
}
