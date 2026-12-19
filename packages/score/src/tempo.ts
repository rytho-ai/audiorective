import { measureAtBeat, type MeasureMap } from "./meter";

/** The tempo the score offers: quarter notes per minute. Pure. */
/** The slowest tempo score accepts, in quarter notes per minute. */
export const MIN_BPM = 30;
/** The fastest tempo score accepts, in quarter notes per minute. */
export const MAX_BPM = 240;

/** Why `bpm` is not a tempo the score takes, or null. */
export const checkBpm = (bpm: unknown): string | null =>
  typeof bpm === "number" && Number.isFinite(bpm) && bpm >= MIN_BPM && bpm <= MAX_BPM
    ? null
    : `The tempo must be a number from ${MIN_BPM} to ${MAX_BPM} quarter notes per minute, not ${String(bpm)}.`;

/** The tempo as a person types it, kept inside the range and to one decimal. */
export const clampBpm = (bpm: number): number => Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)) * 10) / 10;

/** "88" or "120.5": no trailing zero. */
export const bpmText = (bpm: number): string => String(Math.round(bpm * 10) / 10);

/** A tempo that starts at a project beat (quarter notes from the start); the first is at beat 0 and is the piece's starting tempo. */
export type TempoPoint = Readonly<{
  /** Where the tempo starts, in quarter-note beats from the start of the piece. */
  beat: number;
  /** The tempo in quarter notes per minute. */
  bpm: number;
}>;

/** A place in the piece as a person says it: the measure (counting from 1) and the quarter notes from its start. */
export type MeasurePosition = Readonly<{
  /** The measure, counting from 1. */
  measure: number;
  /** Quarter notes from the measure's start; 0 is its first beat. */
  beat: number;
}>;

/** The measure and offset of a project beat; the last measure for a beat past the end. */
export function positionOfBeat(map: MeasureMap, beat: number): MeasurePosition {
  const m = measureAtBeat(map, beat) ?? map.measures[0];
  return { measure: m.index + 1, beat: Math.round((beat - m.startBeat) * 1e6) / 1e6 };
}

/**
 * The project beat of a measure (counting from 1) and an offset into it. Throws a RangeError, naming the measures the piece has
 * or the length of the measure, for a place that is not in it.
 */
export function beatOfPosition(map: MeasureMap, at: { measure: number; beat?: number }): number {
  const count = map.measures.length;
  if (!Number.isInteger(at.measure) || at.measure < 1 || at.measure > count)
    throw new RangeError(`The piece has measures 1 to ${count}; ${String(at.measure)} is outside it.`);
  const m = map.measures[at.measure - 1];
  const offset = at.beat ?? 0;
  if (typeof offset !== "number" || !Number.isFinite(offset) || offset < 0 || offset >= m.beats - 1e-9)
    throw new RangeError(
      `"beat" is the quarter notes from the start of measure ${at.measure}: from 0 up to (not including) ${m.beats}, not ${String(offset)}.`,
    );
  return m.startBeat + offset;
}

/** The tempo changes as text for an agent: "Tempo: 66 bpm. Changes: 60 at m16 (beat +3), 66 at m17." */
export function describeTempo(map: MeasureMap, points: readonly TempoPoint[]): string {
  const first = points.find((p) => p.beat <= 0) ?? points[0];
  const later = points.filter((p) => p !== first && p.beat > 0);
  if (!first) return "";
  if (!later.length) return `Tempo: ${bpmText(first.bpm)} bpm, no changes.`;
  const where = later.map((p) => {
    const at = positionOfBeat(map, p.beat);
    return `${bpmText(p.bpm)} at m${at.measure}${at.beat ? ` (beat +${bpmText(at.beat)})` : ""}`;
  });
  return `Tempo: ${bpmText(first.bpm)} bpm. Changes: ${where.join(", ")}. A beat offset counts quarter notes into the measure.`;
}
