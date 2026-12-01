/** Tempo and tempo candidates from beat times. Beat This! outputs beats, not a tempo, so the tempo is read off the gaps between beats. */

/** One reading of the tempo: `bpm` in beats per minute and `weight` between 0 and 1 (higher is more likely); the shape of the public `TempoCandidate`. */
export interface TempoReading {
  readonly bpm: number;
  readonly weight: number;
}

/** Beat times are on a 20 ms grid, which moves one gap by up to 20 ms (7% at 200 BPM), so gaps within 7% belong to one tempo. */
const TOLERANCE = 1.07;
/** A cluster smaller than this share of the gaps is noise, not a second tempo. */
const MIN_SHARE = 0.1;
/** At most this many tempos found in the gaps. */
const MAX_CLUSTERS = 3;
/** How many beats a refinement spans: a longer span divides the 20 ms grid error by the number of gaps in it. */
const SPAN = 8;
/** An octave reading (x2 or x1/2 of a tempo found in the gaps) weighs half of its source: it is a different way to count, not something heard in the gaps. */
const OCTAVE_WEIGHT = 0.5;
/** Octave readings outside this range of BPM are not offered. */
const MIN_BPM = 30;
const MAX_BPM = 300;

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** The most common gap among `gaps` (the centre that has the most other gaps within `TOLERANCE`), as the indices of the gaps in that cluster. */
function densestCluster(gaps: readonly number[], alive: readonly boolean[]): number[] {
  const order = gaps.map((_, i) => i).filter((i) => alive[i]);
  order.sort((a, b) => gaps[a] - gaps[b]);
  let best: number[] = [];
  for (let i = 0; i < order.length; i++) {
    const centre = gaps[order[i]];
    const members = order.filter((j) => gaps[j] >= centre / TOLERANCE && gaps[j] <= centre * TOLERANCE);
    if (members.length > best.length) best = members;
  }
  return best;
}

/** Tempo in BPM of the gaps `members` of `beats`: the median over spans of `SPAN` beats whose gaps all belong to the cluster; the median gap when none does. */
function refine(beats: readonly number[], gaps: readonly number[], members: readonly number[]): number {
  const inside = new Set(members);
  const spans: number[] = [];
  for (let i = 0; i + SPAN <= gaps.length; i++) {
    let whole = true;
    for (let k = 0; k < SPAN && whole; k++) whole = inside.has(i + k);
    if (whole) spans.push((beats[i + SPAN] - beats[i]) / SPAN);
  }
  return 60 / (spans.length ? median(spans) : median(members.map((i) => gaps[i])));
}

/**
 * Tempo candidates of a beat sequence, most likely first.
 *
 * The gaps between neighbouring beats are grouped by size. The largest group is the main tempo, refined over spans of 8 beats so the
 * 20 ms beat grid averages out; its weight is the share of all gaps it holds. Up to two further groups holding at least 10% of the gaps
 * are listed with their own shares (a tempo change, or a mix of two levels). Then the x2 and x1/2 readings of every group are added at half
 * the group's weight unless a found group already sits within 7% of them, and readings outside 30-300 BPM are left out. Beat This!
 * is trained on beats, so a song that is felt at half or double the tempo can come out at either; the octave readings are how an app offers the other one.
 * Fewer than two beats give no candidates. Downbeats are not used: the bar length does not say which octave a listener counts.
 */
export function tempoCandidates(beats: readonly number[]): TempoReading[] {
  if (beats.length < 2) return [];
  const gaps: number[] = [];
  for (let i = 1; i < beats.length; i++) gaps.push(beats[i] - beats[i - 1]);
  const alive = gaps.map(() => true);
  const found: TempoReading[] = [];
  for (let round = 0; round < MAX_CLUSTERS; round++) {
    const members = densestCluster(gaps, alive);
    if (members.length === 0 || (round > 0 && members.length / gaps.length < MIN_SHARE)) break;
    found.push({ bpm: refine(beats, gaps, members), weight: members.length / gaps.length });
    for (const i of members) alive[i] = false;
  }
  const near = (a: number, b: number) => a / b >= 1 / TOLERANCE && a / b <= TOLERANCE;
  const all = [...found];
  for (const { bpm, weight } of found) {
    for (const octave of [bpm * 2, bpm / 2]) {
      if (octave < MIN_BPM || octave > MAX_BPM || all.some((c) => near(c.bpm, octave))) continue;
      all.push({ bpm: octave, weight: weight * OCTAVE_WEIGHT });
    }
  }
  return all.sort((a, b) => b.weight - a.weight);
}
