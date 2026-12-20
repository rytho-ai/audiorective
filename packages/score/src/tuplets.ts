/**
 * Triplets: three notes in the space of two. Pure functions, no audio and no VexFlow.
 *
 * Positions are ticks (48 per quarter note, see `meter.ts`). Four triplet grids sit on whole ticks, each a lattice
 * of multiples counted from the start of the measure:
 * - 32nd triplet: three in a sixteenth, a unit of 4 ticks
 * - sixteenth triplet: three in an eighth, a unit of 8 ticks
 * - eighth triplet: three in a quarter beat, a unit of 16 ticks
 * - quarter triplet: three in a half note, a unit of 32 ticks
 * The straight grid is the 64th note, a lattice of 3 ticks. Every coarser triplet lattice is also on the finer ones
 * (multiples of 32 are multiples of 16, then 8, then 4).
 *
 * Quantization rule (see `findGroups`): a time point (a note start, or the end of a note) is "marked" when it lies
 * within `MARK` ticks (1.4, a thirty-fourth of a beat) of a triplet lattice point and nearer to it than to the
 * straight grid, so a note a little off the straight grid is not read as a triplet. A triplet group is written where
 * there are marked points, over the smallest span the points allow:
 * 1. a quarter-triplet group over a half-note slot, when every point in the slot is within `FIT` ticks of the quarter lattice;
 * 2. else an eighth-triplet group over a quarter beat, when every point in the beat is within `FIT` ticks of the eighth lattice;
 * 3. else a sixteenth-triplet group over each eighth that holds a marked point, or, where a marked point sits on the 32nd
 *    lattice and not on the sixteenth one, a 32nd-triplet group over each sixteenth of that eighth that holds a marked point.
 * A straight value finer than a sixteenth (a 32nd or 64th at a point off the sixteenth grid) in a slot or beat rules out
 * the quarter and eighth triplets there, since those groups would move it.
 * Everything outside a group stays on the straight grid. A group is written only where its whole span fits inside the
 * measure and the meter is simple: in a compound meter (6/8, 9/8, 12/8) the eighth already is a third of the beat, so no
 * triplet is written. Duplets and other tuplets are not written.
 */
import { GRID, measureAtTick, type MeasureMap } from "./meter";

/** Three notes in the space of two, over the span `[start, end)` in ticks from the piece start. */
export type TupletGroup = Readonly<{ start: number; end: number; unit: 4 | 8 | 16 | 32 }>;

/** The tuplet a written event belongs to. `id` is unique within one staff layout. */
export type Tuplet = Readonly<{ actual: number; normal: number; id: string }>;

/** A point counts as on a lattice when it is within this many ticks of it. */
export const FIT = 4;
/** A time point is read as a triplet only within this many ticks of a triplet lattice point. */
export const MARK = 1.4;
const EPS = 1e-6;
/** Ticks between the points of the straight grid, a 64th note. */
const STRAIGHT = GRID;
/** Spans in ticks of the four groups, by unit. */
const SPAN = { 4: 12, 8: 24, 16: 48, 32: 96 } as const;

/** Written values of one and of two units of a group: `[one, two]` VexFlow codes. */
export const GROUP_VALUES: Readonly<Record<number, readonly [string, string]>> = { 4: ["32", "16"], 8: ["16", "8"], 16: ["8", "q"], 32: ["q", "h"] };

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
    const marked = (o: number) => distance(o, 4) <= MARK && distance(o, 4) < distance(o, STRAIGHT) - EPS;
    // on the 32nd-triplet lattice only, not on the sixteenth-triplet one
    const fine = (o: number) => marked(o) && distance(o, 8) > 2;
    // a straight 32nd or 64th: on the 64th grid and off the sixteenth grid
    const finer = (o: number) => distance(o, STRAIGHT) <= 0.5 && distance(o, 4 * STRAIGHT) > 0.5;
    const within = (o: number, from: number, span: number) => o >= from - EPS && o < from + span - EPS;
    const taken: boolean[] = [];
    for (let slot = 0; full(slot * 96, 96); slot++) {
      const inside = offsets.filter((o) => within(o, slot * 96, 96));
      if (inside.some(marked) && !inside.some((o) => fine(o) || finer(o)) && inside.every((o) => distance(o, 32) <= FIT + EPS)) {
        groups.push({ start: bar.startTick + slot * 96, end: bar.startTick + slot * 96 + 96, unit: 32 });
        taken[slot * 2] = taken[slot * 2 + 1] = true;
      }
    }
    // Every beat, and a last partial beat of a bar such as the last eighth of 3/8 (it can hold halves and sixteenths only).
    for (let beat = 0; beat * 48 < bar.ticks; beat++) {
      if (taken[beat]) continue;
      const inside = offsets.filter((o) => within(o, beat * 48, 48));
      if (!inside.some(marked)) continue;
      if (full(beat * 48, 48) && !inside.some((o) => fine(o) || finer(o)) && inside.every((o) => distance(o, 16) <= FIT + EPS))
        groups.push({ start: bar.startTick + beat * 48, end: bar.startTick + beat * 48 + 48, unit: 16 });
      else
        for (const half of [0, 1]) {
          const from = beat * 48 + half * 24;
          const here = inside.filter((o) => within(o, from, 24));
          if (!full(from, 24) || !here.some(marked)) continue;
          if (here.some(fine))
            for (const sixteenth of [0, 1]) {
              const at = from + sixteenth * 12;
              if (here.some((o) => within(o, at, 12) && marked(o))) groups.push({ start: bar.startTick + at, end: bar.startTick + at + 12, unit: 4 });
            }
          else groups.push({ start: bar.startTick + from, end: bar.startTick + from + 24, unit: 8 });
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
  return g ? g.start + Math.round((p - g.start) / g.unit) * g.unit : Math.round(p / STRAIGHT) * STRAIGHT;
}

/** Does a group strictly contain `p` (not at its edges)? */
export const insideGroup = (groups: readonly TupletGroup[], p: number): boolean => {
  const g = groupAt(groups, p);
  return !!g && p > g.start + EPS;
};

export { SPAN as GROUP_SPAN };
