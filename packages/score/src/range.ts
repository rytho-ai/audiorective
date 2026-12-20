/**
 * In-place rewrite of a beat range. Marks hang on note IDs and `addNotes` cannot choose an ID, so removing
 * a range and adding it back always drops the marks. This plan changes the notes that are really the same
 * note, adds the new ones and removes only what is really gone.
 */
import { TICKS_PER_BEAT } from "./meter";

/** A note already in the range: `pitch` is a MIDI note number, `start` and `duration` are in beats, `velocity` is 0 to 1. */
export type RangeNote = Readonly<{ id: string; pitch: number; start: number; duration: number; velocity?: number }>;
/** A note the caller wants in a range: `pitch` is a MIDI note number, `start` and `duration` are in beats, `velocity` is 0 to 1. */
export type WantedNote = Readonly<{
  /** MIDI note number. */
  pitch: number;
  /** Start in beats. */
  start: number;
  /** Length in beats. */
  duration: number;
  /** Velocity from 0 to 1; the note keeps its own (or 0.8 for a new note) when absent. */
  velocity?: number;
}>;

export type RangePlan = Readonly<{
  /** Old notes that stay, with the values they should have; `changed` is false when nothing differs. */
  keep: readonly Readonly<{
    /** The ID of the note that stays. */
    id: string;
    /** The pitch it should have, a MIDI note number. */
    pitch: number;
    /** The length it should have, in beats. */
    duration: number;
    /** The velocity it should have, 0 to 1. */
    velocity?: number;
    /** Whether any value differs from the stored note. */
    changed: boolean;
  }>[];
  add: readonly WantedNote[];
  remove: readonly string[];
}>;

/** Same place or length: within half a tick (a ninety-sixth of a beat, a sixth of a 64th note), so a triplet position written as 0.3333 matches the stored 1/3. */
const near = (a: number, b: number) => Math.abs(a - b) * TICKS_PER_BEAT < 0.5;

/**
 * Match the notes starting in `[from, to)` to the wanted notes. The same start and pitch is the same note;
 * the same start with another pitch is the same note re-pitched (lowest to lowest); the rest is added or removed.
 */
export function planRange(notes: readonly RangeNote[], from: number, to: number, wanted: readonly WantedNote[]): RangePlan {
  const old = notes.filter((n) => n.start >= from - 1e-9 && n.start < to - 1e-9);
  const left = [...wanted];
  const matched = new Map<string, WantedNote>();
  for (const o of old) {
    const i = left.findIndex((w) => near(w.start, o.start) && w.pitch === o.pitch);
    if (i >= 0) matched.set(o.id, left.splice(i, 1)[0]);
  }
  for (const o of old.filter((x) => !matched.has(x.id)).sort((a, b) => a.pitch - b.pitch)) {
    const at = left.filter((w) => near(w.start, o.start)).sort((a, b) => a.pitch - b.pitch)[0];
    if (at) matched.set(o.id, left.splice(left.indexOf(at), 1)[0]);
  }
  const keep = old.flatMap((o) => {
    const w = matched.get(o.id);
    if (!w) return [];
    const velocity = w.velocity ?? o.velocity;
    const changed = w.pitch !== o.pitch || !near(w.duration, o.duration) || (w.velocity !== undefined && w.velocity !== o.velocity);
    return [{ id: o.id, pitch: w.pitch, duration: w.duration, ...(velocity !== undefined ? { velocity } : {}), changed }];
  });
  return { keep, add: left, remove: old.filter((o) => !matched.has(o.id)).map((o) => o.id) };
}
