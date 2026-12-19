/**
 * The unrolled playback of a score: where the written measures fall when they play in `playbackOrder`. Pure.
 *
 * A plan holds the order, each written measure's start (for `playedToWritten` and `unrollNotes`), the time signatures laid
 * out along the order, and the played length. The playback Project is built from it (see binding/playback.ts).
 */
import type { MeasureMap, SignatureChange } from "./meter";
import { playedToWritten, type Problem, type WrittenPosition } from "./repeats";

export type UnrollPlan = Readonly<{
  /** Written measure indexes in the order they play. */
  order: readonly number[];
  /** What is wrong with the structure; playback ignores the broken part. */
  problems: readonly Problem[];
  /** Start beat of each written measure. */
  starts: readonly number[];
  /** Length in beats of the last written measure (`playedToWritten` and `unrollNotes` need it). */
  lastBeats: number;
  /** The time signature the unrolled piece starts in, and where it changes along the order. */
  initial: readonly [number, number];
  /** The signature changes along the playback order. */
  changes: readonly SignatureChange[];
  /** Played start beat of each slot of the order, and the whole played length in beats. */
  playedStarts: readonly number[];
  /** The whole played length in beats. */
  totalBeats: number;
  /** Every measure plays once, in written order: playback is the score as written. */
  straight: boolean;
}>;

/** Plan how a piece with repeats plays: the order of its measures, where each starts when played, and the time signatures along that order. */
export function unrollPlan(map: MeasureMap, order: readonly number[], problems: readonly Problem[] = []): UnrollPlan {
  const bars = map.measures;
  const starts = bars.map((m) => m.startBeat);
  const lastBeats = bars.length ? bars[bars.length - 1].beats : 0;
  const straight = order.length === bars.length && order.every((m, i) => m === i);
  const playedStarts: number[] = [];
  const changes: SignatureChange[] = [];
  let at = 0;
  let sig: readonly [number, number] | undefined;
  let initial: readonly [number, number] = [bars[0]?.numerator ?? 4, bars[0]?.denominator ?? 4];
  order.forEach((index) => {
    const bar = bars[index];
    playedStarts.push(at);
    const here = [bar.numerator, bar.denominator] as const;
    if (!sig) initial = here;
    else if (sig[0] !== here[0] || sig[1] !== here[1]) changes.push({ beat: at, numerator: here[0], denominator: here[1] });
    sig = here;
    at += bar.beats;
  });
  return { order, problems, starts, lastBeats, initial, changes, playedStarts, totalBeats: at, straight };
}

/** Where a beat of the unrolled playback sits in the written score (null at or past the end). */
export function writtenAt(plan: UnrollPlan, playedBeat: number): WrittenPosition | null {
  return playedToWritten(plan.order, playedBeat, plan.lastBeats, plan.starts);
}

/** The played beat of the first time a written beat sounds, or null when no played measure holds it. Tempo changes written at a beat go to this place. */
export function firstPlayedBeat(plan: UnrollPlan, writtenBeat: number): number | null {
  for (let slot = 0; slot < plan.order.length; slot++) {
    const m = plan.order[slot];
    const from = plan.starts[m];
    const to = m + 1 < plan.starts.length ? plan.starts[m + 1] : from + plan.lastBeats;
    if (writtenBeat >= from - 1e-9 && writtenBeat < to - 1e-9) return plan.playedStarts[slot] + (writtenBeat - from);
  }
  return null;
}
