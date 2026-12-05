// engine/chords.ts: what the library keeps of a track's chords and how a deck reads them at the playhead. LV-Chordia (the chords analyzer of
// @audiorective/analysis) labels the whole track in Harte syntax ("A:min7", "D:maj/3", "N" for no chord); the library stores the stretches as
// [start, end, label] tuples (a few hundred of them, about 8 KB), and the deck shows `chordLabel` of the one under the playhead, moved by
// the deck's key shift so it names what the audience hears, like the key badge does.
import type { ChordsResult } from "@audiorective/analysis";
import { chordLabel } from "@audiorective/analysis/chords";

/** what is stored per track: a stretch of the track in source seconds (three decimals) and its Harte label */
export type TrackChord = [start: number, end: number, label: string];

export function storedChords(result: ChordsResult): TrackChord[] {
  return result.segments.map((s) => [Math.round(s.start * 1000) / 1000, Math.round(s.end * 1000) / 1000, s.label]);
}

/** the index of the stretch that contains `time`, or -1 before the first and after the last; `chords` is sorted and does not overlap */
export function chordIndexAt(chords: readonly TrackChord[], time: number): number {
  let lo = 0;
  let hi = chords.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [start, end] = chords[mid]!;
    if (time < start) hi = mid - 1;
    else if (time >= end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

const SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const PITCH: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** a Harte label moved by `semitones` (the root only: the quality and the bass degree are relative to it); labels without a root (`N`, `X`) stay */
export function shiftChord(harte: string, semitones: number): string {
  if (semitones === 0) return harte;
  const m = /^([A-G])([#b]?)(.*)$/.exec(harte);
  if (!m) return harte;
  const pitch = (PITCH[m[1]!]! + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + semitones + 120) % 12;
  const names = m[2] === "b" || semitones < 0 ? FLAT : SHARP;
  return `${names[pitch]}${m[3]}`;
}

/** what a deck shows: the chord at the playhead and the next different one, both in display form; null before the analysis or with chords off */
export interface ChordReading {
  now: string;
  next: string | null;
  /** the Harte label under the playhead, for a tooltip and tests */
  harte: string;
}

export function readChords(chords: readonly TrackChord[] | null, time: number, shift = 0): ChordReading | null {
  if (!chords?.length) return null;
  const i = chordIndexAt(chords, time);
  if (i < 0) return null;
  const here = chords[i]![2];
  let next: string | null = null;
  for (let j = i + 1; j < chords.length; j++)
    if (chords[j]![2] !== here) {
      next = chordLabel(shiftChord(chords[j]![2], shift));
      break;
    }
  return { now: chordLabel(shiftChord(here, shift)), next, harte: here };
}
