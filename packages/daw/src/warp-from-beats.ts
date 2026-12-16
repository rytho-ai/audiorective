import { normalizeClipWarp, type AudioClipWarp, type WarpMarker } from "./clip-warp";

/** A detected grid needs at least this many beats; fewer cannot show a steady pulse. */
export const MIN_BEATS = 8;
/** The beats must span at least this fraction of the audio, so two beats found in a pad do not steer a whole clip. */
export const MIN_SPAN = 0.6;
/** At least this fraction of the gaps between beats must lie within `REGULAR_TOL` of the median gap. */
export const MIN_REGULAR = 0.8;
/** How far a gap may differ from the median gap and still count as regular, as a fraction of the median. */
export const REGULAR_TOL = 0.15;
/** A warp may not play the audio slower than this multiple of its own speed or faster than `MAX_RATE`, overall. */
export const MIN_RATE = 0.5;
/** See `MIN_RATE`. */
export const MAX_RATE = 2;

/** Why a detected beat grid is not trusted to steer a warp: too `"few"` beats, beats that cover too `"short"` a part of the audio, or gaps that are too `"irregular"`. */
export type GridWeakness = "few" | "short" | "irregular";

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length ? (sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2) : NaN;
};

/**
 * `null` when `beats` (ascending seconds) are a trustworthy pulse over `clipSeconds` of audio, otherwise why not. A grid is trusted with at least `MIN_BEATS`
 * beats that span at least `MIN_SPAN` of the audio, and at least `MIN_REGULAR` of whose gaps are within `REGULAR_TOL` of the median gap; a few missed or doubled
 * beats do not fail a steady loop, scattered ones do.
 */
export function gridWeakness(beats: readonly number[], clipSeconds: number): GridWeakness | null {
  if (beats.length < MIN_BEATS) return "few";
  if ((beats[beats.length - 1]! - beats[0]!) / clipSeconds < MIN_SPAN) return "short";
  const gaps = beats.slice(1).map((beat, i) => beat - beats[i]!);
  const typical = median(gaps);
  const regular = gaps.filter((gap) => Math.abs(gap - typical) <= REGULAR_TOL * typical).length / gaps.length;
  return regular < MIN_REGULAR ? "irregular" : null;
}

/** The tempo in BPM of beats (ascending seconds): the median over spans of 8 beats, so the rounding of detected beats washes out. 0 for fewer than two beats. */
export function beatGridTempo(beats: readonly number[]): number {
  if (beats.length < 2) return 0;
  const span = Math.min(8, beats.length - 1);
  const spans: number[] = [];
  for (let i = 0; i + span < beats.length; i++) spans.push((beats[i + span]! - beats[i]!) / span);
  return 60 / median(spans);
}

/** What `warpFromBeats` takes besides the beats. */
export type WarpFromBeatsOptions = Readonly<{
  /** The song's tempo in BPM where the clip will play; the half or double reading of the grid that lies closest to it is used. Finite and above 0. */
  projectTempo: number;
  /** Seconds of the recording the beats were found in (its window), for the check that they cover most of it. Finite and above 0. */
  duration: number;
  /** Bar starts in the same seconds as the beats. The first one that lies on a beat becomes project beat 0 of the markers and decides which beats stay when the grid is read at half speed. */
  downbeats?: readonly number[];
  /**
   * The seconds of the recording the clip plays, `[from, to]`. When the markers do not reach them, a marker is added at each end along the nearest
   * segment, so the warp covers the whole clip: playback is the same, and a `.dawproject` can hold (and another DAW read) a warp only when its markers cover the clip.
   */
  range?: readonly [from: number, to: number];
  /** `"stretch"` (default) keeps the pitch; `"repitch"` lets it move with the speed. */
  mode?: AudioClipWarp["mode"];
  /** The most, in seconds of project time, that a beat may sit off its project beat once the markers are thinned. Default 0.002, which leaves room for the 2 to 3 ms the stretcher itself adds inside a 5 ms budget; 0 keeps a marker at every beat. */
  tolerance?: number;
}>;

/** A grid the helper turned into a warp. */
export type WarpFromBeatsResult = Readonly<{
  /** Markers tying each kept beat to a project beat counted from the anchor, 0 at the anchor, so they can go to `Project.setClipWarp` as they are. */
  warp: AudioClipWarp;
  /** The audio's tempo in project beats per minute after the half or double reading, which is the tempo the warp plays it at when the song's tempo is the same. */
  sourceTempo: number;
  /** The tempo of the beats as they were detected, before any half or double reading. */
  detectedTempo: number;
  /** How the detected beats map to project beats: `"as-is"` (one beat each), `"doubled"` (a beat is added between every two) or `"halved"` (every second beat is kept). */
  resolution: "as-is" | "doubled" | "halved";
  /** Seconds of the recording at project beat 0 of the markers: the first downbeat, or the first beat when there are none. Put this second on a bar line to put the loop on the grid. */
  anchor: number;
}>;

/** A grid `warpFromBeats` does not trust. */
export type WarpFromBeatsRefusal = Readonly<{
  /** The `GridWeakness` of the beats, or `"rate"` when the audio would have to play slower than half or faster than double its speed. */
  refused: GridWeakness | "rate";
}>;

type Point = { source: number; beat: number };

/** Fills in the beat a detector missed: a gap of two to four times the typical gap around it becomes that many even beats. */
function fillMissed(beats: readonly number[]): number[] {
  const gaps = beats.slice(1).map((beat, i) => beat - beats[i]!);
  const out = [beats[0]!];
  gaps.forEach((gap, i) => {
    const typical = median(gaps.slice(Math.max(0, i - 4), i + 5));
    const n = Math.round(gap / typical);
    if (n >= 2 && n <= 4 && Math.abs(gap - n * typical) <= 0.25 * typical) for (let k = 1; k < n; k++) out.push(beats[i]! + (gap * k) / n);
    out.push(beats[i + 1]!);
  });
  return out;
}

/** The fewest points that keep every other point within `tolerance` project seconds of the line between kept neighbours (Douglas-Peucker on the source seconds against the beat). */
function thin(points: readonly Point[], projectTempo: number, tolerance: number): Point[] {
  if (points.length <= 2 || tolerance === 0) return [...points];
  const keep = new Set([0, points.length - 1]);
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [low, high] = stack.pop()!;
    const [a, b] = [points[low]!, points[high]!];
    const slope = (b.source - a.source) / (b.beat - a.beat);
    let worst = -1;
    let worstError = tolerance;
    for (let i = low + 1; i < high; i++) {
      const error = Math.abs(points[i]!.source - (a.source + (points[i]!.beat - a.beat) * slope)) / slope / (projectTempo / 60);
      if (error > worstError) [worst, worstError] = [i, error];
    }
    if (worst < 0) continue;
    keep.add(worst);
    stack.push([low, worst], [worst, high]);
  }
  return points.filter((_, i) => keep.has(i));
}

/**
 * Warp markers that put a clip's detected beats on the project's beat grid, or a refusal when the grid is too weak to trust. `beatTimes` are seconds in the
 * recording, ascending, as a beat detector such as `@audiorective/analysis/beats` gives them; nothing here reads audio, so apps decide when to call it.
 *
 * The beats are read at the speed closest to `projectTempo`: a grid detected at 70 BPM in a 120 BPM song is doubled, one at 180 is halved. Each kept beat
 * becomes one marker on a whole project beat, so a drummer who drifts is pulled onto the grid and a steady loop becomes two markers at constant speed: a
 * beat that is not a marker is dropped only when it stays within `tolerance` of its project beat. A beat the detector missed (a gap of two to four typical
 * gaps) is filled in first. The gap rule for refusing is `gridWeakness`.
 *
 * The markers count project beats from the anchor and say nothing about where the clip sits. After `Project.setClipWarp(id, { mode, markers })` the clip's
 * window starts at its old start beat; to land the anchor on beat `B` of the song, move the clip to `B + warpSourceToBeat(warp, windowStart)` where
 * `windowStart` is the second of the recording the window starts at (`sourceOffset`).
 *
 * @throws RangeError when `projectTempo` or `duration` is not above 0, `tolerance` is negative, or a beat is not a finite number.
 */
export function warpFromBeats(beatTimes: readonly number[], options: WarpFromBeatsOptions): WarpFromBeatsResult | WarpFromBeatsRefusal {
  const { projectTempo, duration, downbeats = [], mode = "stretch", tolerance = 0.002, range } = options;
  if (!(projectTempo > 0) || !Number.isFinite(projectTempo)) throw new RangeError("warpFromBeats needs a finite projectTempo above 0.");
  if (!(duration > 0) || !Number.isFinite(duration)) throw new RangeError("warpFromBeats needs a finite duration above 0.");
  if (!(tolerance >= 0) || !Number.isFinite(tolerance)) throw new RangeError("warpFromBeats needs a finite tolerance of 0 or more.");
  if (beatTimes.some((beat) => !Number.isFinite(beat))) throw new RangeError("warpFromBeats needs finite beat times.");
  const beats = beatTimes.filter((beat, i) => i === 0 || beat > beatTimes[i - 1]!);
  const weakness = gridWeakness(beats, duration);
  if (weakness) return { refused: weakness };
  const filled = fillMissed(beats);
  const detectedTempo = beatGridTempo(filled);

  // The reading of the grid that lies closest to the song's tempo (a tie keeps the beats as they are).
  const distance = (factor: number) => Math.abs(Math.log((detectedTempo * factor) / projectTempo));
  const resolution = distance(1) <= distance(2) && distance(1) <= distance(0.5) ? "as-is" : distance(2) < distance(0.5) ? "doubled" : "halved";
  const sourceTempo = detectedTempo * (resolution === "doubled" ? 2 : resolution === "halved" ? 0.5 : 1);
  const rate = sourceTempo / projectTempo;
  if (!(rate >= MIN_RATE && rate <= MAX_RATE)) return { refused: "rate" };

  // The beat that is project beat 0: the first downbeat that lies on a beat.
  let anchor = 0;
  const first = downbeats.find((bar) => Number.isFinite(bar));
  if (first !== undefined) {
    let nearest = 0;
    filled.forEach((beat, i) => {
      if (Math.abs(beat - first) < Math.abs(filled[nearest]! - first)) nearest = i;
    });
    if (Math.abs(filled[nearest]! - first) <= 0.5 * (60 / detectedTempo)) anchor = nearest;
  }
  const points: Point[] = [];
  filled.forEach((source, i) => {
    const offset = i - anchor;
    if (resolution === "halved") {
      if (offset % 2 === 0) points.push({ source, beat: offset / 2 });
      return;
    }
    if (resolution === "as-is") return void points.push({ source, beat: offset });
    points.push({ source, beat: 2 * offset });
    if (i + 1 < filled.length) points.push({ source: (source + filled[i + 1]!) / 2, beat: 2 * offset + 1 });
  });
  const markers: WarpMarker[] = thin(points, projectTempo, tolerance);
  if (range && range[0] < range[1]) {
    // the ends continue the nearest segment, so nothing sounds different
    const [a, b] = [markers[0]!, markers[1]!];
    const [y, z] = [markers[markers.length - 2]!, markers[markers.length - 1]!];
    if (range[1] > z.source + 1e-9)
      markers.push({ source: range[1], beat: z.beat + ((range[1] - z.source) * (z.beat - y.beat)) / (z.source - y.source) });
    if (range[0] < a.source - 1e-9)
      markers.unshift({ source: range[0], beat: a.beat - ((a.source - range[0]) * (b.beat - a.beat)) / (b.source - a.source) });
  }
  return { warp: normalizeClipWarp({ mode, markers }), sourceTempo, detectedTempo, resolution, anchor: filled[anchor]! };
}
