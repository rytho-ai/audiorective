/** Per-pitch mute and solo of a MIDI track, for playback only. Pure: no AudioContext.
 * Reads: the tuning table, to compare a key with the semitone a note is sent at.
 */
import { soundingPitch, type Tuning } from "./tuning";

/** The pitches of one MIDI track that are muted or soloed: MIDI keys 0..127, ascending. */
export type PitchFilterRow = Readonly<{
  /** Pitches that never sound. */
  muted: readonly number[];
  /** Pitches that alone sound while any is listed. */
  solo: readonly number[];
}>;

/** The rows of every track that has a filter, by track ID. A track without muted or soloed pitches has no entry. */
export type PitchFilters = Readonly<Record<string, PitchFilterRow>>;

export const noPitchFilters: PitchFilters = Object.freeze({});

/**
 * Whether a note sent at semitone `pitch` sounds under `row`: a muted pitch never does, and while any pitch is soloed only the soloed ones do.
 * With a `tuning` table the row's keys are compared as the semitones they are sent at, the way the track's notes reach the device.
 */
export function pitchAudible(row: PitchFilterRow | undefined, pitch: number, tuning: Tuning | null = null): boolean {
  if (!row) return true;
  const sent = (key: number) => (tuning ? soundingPitch(tuning, key).pitch : key);
  if (row.muted.some((key) => sent(key) === pitch)) return false;
  return row.solo.length === 0 || row.solo.some((key) => sent(key) === pitch);
}

/** `row` with `pitch` added to or removed from its `field`: the same `row` when that changes nothing, undefined when no pitch is muted or soloed any more. */
export function withPitch(row: PitchFilterRow | undefined, field: "muted" | "solo", pitch: number, on: boolean): PitchFilterRow | undefined {
  const current = row?.[field] ?? [];
  if (current.includes(pitch) === on) return row;
  const next = on ? [...current, pitch].sort((a, b) => a - b) : current.filter((key) => key !== pitch);
  const out = { muted: row?.muted ?? [], solo: row?.solo ?? [], [field]: next };
  return out.muted.length || out.solo.length
    ? Object.freeze({ muted: Object.freeze([...out.muted]), solo: Object.freeze([...out.solo]) })
    : undefined;
}
