/**
 * Triplets: three notes in the space of two. Pure functions, no audio and no VexFlow.
 *
 * Positions are ticks (12 per quarter note, see `meter.ts`). Three triplet grids sit on whole ticks, each a lattice
 * of multiples counted from the start of the measure:
 * - sixteenth triplet: three in an eighth, a unit of 2 ticks
 * - eighth triplet: three in a quarter beat, a unit of 4 ticks
 * - quarter triplet: three in a half note, a unit of 8 ticks
 * The straight grid is the sixteenth, a lattice of 3 ticks. Every coarser triplet lattice is also on the finer ones
 * (multiples of 8 are multiples of 4, and those are multiples of 2).
 *
 * Quantization rule (see `findGroups`): a time point (a note start, or the end of a note) is "marked" when it lies
 * within `MARK` ticks (0.35, a thirty-fourth of a beat) of a triplet lattice point and nearer to it than to the
 * sixteenth grid, so a note a little off the sixteenth grid is not read as a triplet. A triplet group is written where there
 * are marked points, over the smallest span the points allow:
 * 1. a quarter-triplet group over a half-note slot, when every point in the slot is within 1 tick of the quarter lattice;
 * 2. else an eighth-triplet group over a quarter beat, when every point in the beat is within 1 tick of the eighth lattice;
 * 3. else a sixteenth-triplet group over each eighth that holds a marked point.
 * Everything outside a group stays on the straight grid. A group is written only where its whole span fits inside the
 * measure and the meter is simple: in a compound meter (6/8, 9/8, 12/8) the eighth already is a third of the beat, so no
 * triplet is written. Duplets and other tuplets are not written.
 */
import { measureAtTick, type MeasureMap } from "./meter";

/** Three notes in the space of two, over the span `[start, end)` in ticks from the piece start. */
export type TupletGroup = Readonly<{ start: number; end: number; unit: 2 | 4 | 8 }>;

/** The tuplet a written event belongs to. `id` is unique within one staff layout. */
export type Tuplet = Readonly<{ actual: number; normal: number; id: string }>;

/** A point counts as on a lattice when it is within this many ticks of it. */
export const FIT = 1;
/** A time point is read as a triplet only within this many ticks of a triplet lattice point. */
export const MARK = 0.35;
const EPS = 1e-6;
/** Spans in ticks of the three groups, by unit. */
const SPAN = { 2: 6, 4: 12, 8: 24 } as const;

/** Written values of one and of two units of a group: `[one, two]` VexFlow codes. */
export const GROUP_VALUES: Readonly<Record<number, readonly [string, string]>> = { 2: ["16", "8"], 4: ["8", "q"], 8: ["q", "h"] };

/** Distance from `x` to the nearest multiple of `step`. */
export function distance(x: number, step: number): number {
  const r = ((x % step) + step) % step;
  return Math.min(r, step - r);
}

export const groupId = (group: TupletGroup): string => `t${group.start}`;

/**
 * The triplet groups that notes with these time points (ticks from the piece start; starts and ends of notes) need,
 * sorted by start.
 */
export function findGroups(map: MeasureMap, points: readonly number[]): TupletGroup[] {
  const byBar = new Map<number, number[]>();
  for (const p of points) {
    if (!(p >= 0) || p >= map.totalTicks) continue;
    const bar = measureAtTick(map, p);
    if (!bar || bar.compound) continue;
    const list = byBar.get(bar.index) ?? [];
    list.push(p - bar.startTick);
    byBar.set(bar.index, list);
  }
  const groups: TupletGroup[] = [];
  for (const [index, offsets] of [...byBar].sort((a, b) => a[0] - b[0])) {
    const bar = map.measures[index];
    const full = (from: number, span: number) => from + span <= bar.ticks;
    const marked = (o: number) => full(Math.floor(o / 6) * 6, 6) && distance(o, 2) <= MARK && distance(o, 2) < distance(o, 3) - EPS;
    const within = (o: number, from: number, span: number) => o >= from - EPS && o < from + span - EPS;
    const taken: boolean[] = [];
    for (let slot = 0; full(slot * 24, 24); slot++) {
      const inside = offsets.filter((o) => within(o, slot * 24, 24));
      if (inside.some(marked) && inside.every((o) => distance(o, 8) <= FIT + EPS)) {
        groups.push({ start: bar.startTick + slot * 24, end: bar.startTick + slot * 24 + 24, unit: 8 });
        taken[slot * 2] = taken[slot * 2 + 1] = true;
      }
    }
    for (let beat = 0; full(beat * 12, 12); beat++) {
      if (taken[beat]) continue;
      const inside = offsets.filter((o) => within(o, beat * 12, 12));
      if (!inside.some(marked)) continue;
      if (inside.every((o) => distance(o, 4) <= FIT + EPS))
        groups.push({ start: bar.startTick + beat * 12, end: bar.startTick + beat * 12 + 12, unit: 4 });
      else
        for (const half of [0, 1]) {
          const from = beat * 12 + half * 6;
          if (full(from, 6) && inside.some((o) => within(o, from, 6) && marked(o)))
            groups.push({ start: bar.startTick + from, end: bar.startTick + from + 6, unit: 2 });
        }
    }
  }
  return groups.sort((a, b) => a.start - b.start);
}

/** The group holding the tick `p` (its start included, its end not), if any. */
export function groupAt(groups: readonly TupletGroup[], p: number): TupletGroup | undefined {
  let lo = 0;
  let hi = groups.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const g = groups[mid];
    if (p < g.start - EPS) hi = mid - 1;
    else if (p >= g.end - EPS) lo = mid + 1;
    else return g;
  }
  return undefined;
}

/** A time point on its grid: the triplet lattice inside a group, the sixteenth grid elsewhere. */
export function snapTick(p: number, groups: readonly TupletGroup[]): number {
  const g = groupAt(groups, p);
  return g ? g.start + Math.round((p - g.start) / g.unit) * g.unit : Math.round(p / 3) * 3;
}

/** Does a group strictly contain `p` (not at its edges)? */
export const insideGroup = (groups: readonly TupletGroup[], p: number): boolean => {
  const g = groupAt(groups, p);
  return !!g && p > g.start + EPS;
};

export { SPAN as GROUP_SPAN };
