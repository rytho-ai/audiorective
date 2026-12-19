import { builtinRegistry } from "../src/builtin";
import { emptyMarks, instancesIn, soundOf, type MarkRegistry, type NoteLike, type RangeMark, type ScoreSettings, type Sound } from "../src/marks";

export const BPS = 84 / 60;
export const ENV = { registry: builtinRegistry(), beatsPerSecond: BPS };

export const note = (pitch: number, start: number, duration: number, extra: Partial<NoteLike> = {}): NoteLike => ({
  id: `${pitch}@${start}`,
  pitch,
  start,
  duration,
  ...extra,
});

/** The sound the marks give each note: note marks by note ID then mark ID, range marks as a list. */
export function soundFor(
  notes: readonly NoteLike[],
  marks: Record<string, Record<string, Record<string, unknown>>>,
  options: { ranges?: RangeMark[]; settings?: ScoreSettings; registry?: MarkRegistry; bps?: number } = {},
): Map<string, Sound> {
  const data = { ...emptyMarks(), notes: marks, ranges: options.ranges ?? [], settings: options.settings ?? {} };
  return soundOf(options.registry ?? ENV.registry, notes, instancesIn(data, new Set(notes.map((n) => n.id))), options.bps ?? BPS, data.settings);
}

export const at = (points: readonly { time: number; value: number }[] | undefined, t: number) => {
  if (!points) return undefined;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].time <= t) {
      const a = points[i];
      const b = points[i + 1];
      return b ? a.value + ((t - a.time) / (b.time - a.time)) * (b.value - a.value) : a.value;
    }
  }
  return points[0].value;
};
