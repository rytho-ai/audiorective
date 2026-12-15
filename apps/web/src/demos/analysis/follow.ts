/** "What is happening at time t": lookups the follow-along display runs every frame over finished analysis results. */

export interface ChordSpan {
  label: string;
  start: number;
  end: number;
}

/** Index of the last element of a sorted array that is <= t, or -1. */
export function lastAtOrBefore(sorted: readonly number[], t: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The chord sounding at t (index into segments, -1 in a gap or before the first), and the one after it. */
export function chordAt<S extends ChordSpan>(segments: readonly S[], t: number): { index: number; current?: S; next?: S } {
  const index = lastAtOrBefore(
    segments.map((s) => s.start),
    t,
  );
  const current = index >= 0 && t < segments[index]!.end ? segments[index] : undefined;
  return { index: current ? index : -1, current, next: segments[index + 1] };
}

export interface BeatState {
  /** Index of the latest beat at or before t, -1 before the first. */
  index: number;
  /** Seconds since that beat. */
  phase: number;
  /** 0-based position inside the bar when downbeats are known, otherwise undefined. */
  inBar?: number;
  down: boolean;
}

export function beatAt(beats: readonly number[], downbeats: readonly number[] | undefined, t: number): BeatState {
  const index = lastAtOrBefore(beats, t);
  if (index < 0) return { index, phase: Infinity, down: false };
  const beat = beats[index]!;
  const phase = t - beat;
  if (!downbeats?.length) return { index, phase, down: false };
  const near = (a: number, b: number) => Math.abs(a - b) < 0.02;
  const d = lastAtOrBefore(downbeats, beat + 0.02);
  if (d < 0) return { index, phase, down: false };
  const start = beats.findIndex((b) => near(b, downbeats[d]!));
  return { index, phase, inBar: start < 0 ? undefined : index - start, down: start === index };
}

export interface NoteSpan {
  start: number;
  end: number;
  /** MIDI note number. */
  midi: number;
}

const midiOf = (hz: number) => Math.round(69 + 12 * Math.log2(hz / 440));

/** Groups consecutive voiced pitch frames on the same semitone into notes; runs shorter than `minSeconds` are dropped as jitter. */
export function pitchNotes(frames: readonly { time: number; hz: number | null }[], hop: number, minSeconds = 0.06): NoteSpan[] {
  const notes: NoteSpan[] = [];
  let run: NoteSpan | undefined;
  const close = () => {
    if (run && run.end - run.start >= minSeconds) notes.push(run);
    run = undefined;
  };
  for (const frame of frames) {
    const midi = frame.hz && frame.hz > 0 ? midiOf(frame.hz) : undefined;
    if (midi === undefined) close();
    else if (run?.midi === midi) run.end = frame.time + hop;
    else {
      close();
      run = { start: frame.time, end: frame.time + hop, midi };
    }
  }
  close();
  return notes;
}

/** The note sounding at t, if any. */
export function noteAt(notes: readonly NoteSpan[], t: number): NoteSpan | undefined {
  const i = lastAtOrBefore(
    notes.map((n) => n.start),
    t,
  );
  return i >= 0 && t < notes[i]!.end ? notes[i] : undefined;
}
