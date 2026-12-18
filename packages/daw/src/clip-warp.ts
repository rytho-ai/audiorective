import type { TempoMap } from "./tempo-map";

/** One warp marker: a second of the recording pinned to a project beat. */
export type WarpMarker = Readonly<{
  /** Seconds into the clip's recording (the frame `sourceOffset` is in); finite. A marker may lie outside the clip's window, and in a clip built from new audio the window's start is second 0. */
  source: number;
  /** Project beat where that second plays; finite. */
  beat: number;
}>;

/**
 * How an audio clip follows the beat grid. A warped clip's `time` and `duration` are project beats, and the markers say which second of the recording
 * plays at which beat; between two markers the audio plays at one steady speed, and before the first or after the last marker it continues at the
 * speed of the nearest segment.
 */
export type AudioClipWarp = Readonly<{
  /** At least two markers, strictly increasing in both `source` and `beat`, so audio never plays backwards or stands still. */
  markers: readonly WarpMarker[];
  /** `"stretch"` keeps the pitch while the speed changes; `"repitch"` plays faster or slower and the pitch moves with it. */
  mode: "stretch" | "repitch";
}>;

const error = () =>
  new RangeError(
    'Project clip warp needs mode "stretch" or "repitch" and at least two markers with finite, strictly increasing source seconds and beats.',
  );

/** A frozen copy of `warp` after validation; throws `RangeError` for a bad mode, fewer than two markers, a non-finite source or beat, or a marker that does not increase on both axes. */
export function normalizeClipWarp(warp: AudioClipWarp): AudioClipWarp {
  if (
    !warp ||
    typeof warp !== "object" ||
    (warp.mode !== "stretch" && warp.mode !== "repitch") ||
    !Array.isArray(warp.markers) ||
    warp.markers.length < 2
  )
    throw error();
  const markers: WarpMarker[] = [];
  for (const marker of warp.markers) {
    if (!marker || !Number.isFinite(marker.source) || !Number.isFinite(marker.beat)) throw error();
    const previous = markers.at(-1);
    if (previous && (marker.source <= previous.source || marker.beat <= previous.beat)) throw error();
    markers.push(Object.freeze({ source: marker.source, beat: marker.beat }));
  }
  return Object.freeze({ markers: Object.freeze(markers), mode: warp.mode });
}

/** The marker segment (index of its left marker) used at `value` on `axis`; the first or last segment for a value outside the markers. */
function segmentAt(markers: readonly WarpMarker[], value: number, axis: "source" | "beat"): number {
  let low = 0;
  let high = markers.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (markers[mid][axis] <= value) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** Seconds of the recording that play at a project beat, linear between markers and continued along the first or last segment outside them. */
export function warpBeatToSource(warp: AudioClipWarp, beat: number): number {
  const { markers } = warp;
  const at = segmentAt(markers, beat, "beat");
  const [a, b] = [markers[at], markers[at + 1]];
  return a.source + ((beat - a.beat) / (b.beat - a.beat)) * (b.source - a.source);
}

/** The project beat at which a second of the recording plays; the inverse of `warpBeatToSource`. */
export function warpSourceToBeat(warp: AudioClipWarp, source: number): number {
  const { markers } = warp;
  const at = segmentAt(markers, source, "source");
  const [a, b] = [markers[at], markers[at + 1]];
  return a.beat + ((source - a.source) / (b.source - a.source)) * (b.beat - a.beat);
}

/** Recording seconds that play per project beat at `beat` (a boundary belongs to the segment that starts there). */
export function warpSourcePerBeat(warp: AudioClipWarp, beat: number): number {
  const { markers } = warp;
  const at = segmentAt(markers, beat, "beat");
  return (markers[at + 1].source - markers[at].source) / (markers[at + 1].beat - markers[at].beat);
}

/** The same warp moved by `beats` on the timeline and `seconds` in the recording. */
export function shiftClipWarp(warp: AudioClipWarp, beats: number, seconds = 0): AudioClipWarp {
  if (!beats && !seconds) return warp;
  return Object.freeze({
    mode: warp.mode,
    markers: Object.freeze(warp.markers.map((marker) => Object.freeze({ source: marker.source + seconds, beat: marker.beat + beats }))),
  });
}

/**
 * The warp translated on the timeline so that second `source` of the recording plays at `beat`; its shape is unchanged. This is how a clip's
 * position and its markers stay one thing: the markers carry the shape, the clip's start carries the place.
 */
export function placeClipWarp(warp: AudioClipWarp, source: number, beat: number): AudioClipWarp {
  return shiftClipWarp(warp, beat - warpSourceToBeat(warp, source));
}

const NEAR = 1e-9;

/**
 * The two warps of a clip cut at project `beat`: each keeps the markers on its own side and gains one at the cut (interpolated, so the speed on
 * both sides is unchanged). A side left with one marker keeps the nearest marker of the other side, so it still has two.
 */
export function splitClipWarp(warp: AudioClipWarp, beat: number): readonly [AudioClipWarp, AudioClipWarp] {
  const cut: WarpMarker = Object.freeze({ source: warpBeatToSource(warp, beat), beat });
  const before = warp.markers.filter((marker) => marker.beat < beat - NEAR);
  const after = warp.markers.filter((marker) => marker.beat > beat + NEAR);
  const left = [...before, cut];
  const right = [cut, ...after];
  if (left.length < 2) left.push(after[0]);
  if (right.length < 2) right.unshift(before[before.length - 1]);
  return [Object.freeze({ mode: warp.mode, markers: Object.freeze(left) }), Object.freeze({ mode: warp.mode, markers: Object.freeze(right) })];
}

/** What starts a new playback segment: a step in the song's tempo, a marker, or the start of another pass of a loop. */
export type WarpChangePoint = Readonly<{
  /** Project beat where the speed of the recording against project time changes. */
  beat: number;
  /** What changes there: a `"tempo"` step of the song, a warp `"marker"`, or the wrap of a `"loop"`; a tempo step wins when it shares the beat. */
  reason: "tempo" | "marker" | "loop";
}>;

/** The loop of a warped clip as the playback sees it: a range of the content in project beats, as the markers count them. */
export type WarpLoop = Readonly<{
  /** Inclusive loop start, on the markers' beat axis. */
  startBeat: number;
  /** Exclusive loop end on the same axis; after `startBeat`. */
  endBeat: number;
}>;

/**
 * The content beat (the beat the markers count) that plays at project `beat` for a clip that starts playing at `start` and repeats `loop`.
 * Without a loop, or before the loop's end is first reached, it is `beat` itself.
 */
export function warpContentBeat(beat: number, loop: WarpLoop | undefined, start: number): number {
  if (!loop) return beat;
  const length = loop.endBeat - loop.startBeat;
  if (start >= loop.endBeat) return loop.startBeat + ((((beat - start) % length) + length) % length);
  if (beat < loop.endBeat) return beat;
  return loop.startBeat + ((((beat - loop.startBeat) % length) + length) % length);
}

/**
 * Recording seconds that play at project `beat`, through the markers and, for a looped clip, the loop. `start` is the clip's `time`.
 */
export function warpedSourceAt(warp: AudioClipWarp, loop: WarpLoop | undefined, start: number, beat: number): number {
  return warpBeatToSource(warp, warpContentBeat(beat, loop, start));
}

/**
 * The project beats strictly inside `(fromBeat, toBeat)` at which a warped clip needs a new playback segment, in order: a tempo step of `tempo`, a
 * marker (also in every repeat of a loop) and each wrap of the loop. Between two of them the recording plays at one steady speed against project
 * time, so a player schedules one segment per interval and nothing per tick. A tempo step and a marker at one beat are one point, listed as
 * `"tempo"`. Pure and cheap: it does no more work than the number of points it returns.
 */
export function warpChangePoints(
  warp: AudioClipWarp,
  tempo: TempoMap,
  range: Readonly<{ fromBeat: number; toBeat: number }>,
  options: Readonly<{ loop?: WarpLoop; start?: number }> = {},
): readonly WarpChangePoint[] {
  const { fromBeat, toBeat } = range;
  if (!Number.isFinite(fromBeat) || !Number.isFinite(toBeat) || fromBeat < 0)
    throw new RangeError("Warp change points need a finite range of beats from 0 on.");
  const points = new Map<number, WarpChangePoint["reason"]>();
  const inside = (beat: number) => beat > fromBeat + NEAR && beat < toBeat - NEAR;
  const add = (beat: number, reason: WarpChangePoint["reason"]) => {
    if (!inside(beat)) return;
    const key = [...points.keys()].find((other) => Math.abs(other - beat) <= NEAR);
    if (key === undefined) points.set(beat, reason);
    else if (reason === "tempo" || (reason === "loop" && points.get(key) === "marker")) points.set(key, reason);
  };
  for (const change of tempo.changes) add(change.beat, "tempo");
  const { loop } = options;
  const start = options.start ?? 0;
  if (!loop) for (const marker of warp.markers) add(marker.beat, "marker");
  else {
    const length = loop.endBeat - loop.startBeat;
    const wrapsFirst = start < loop.endBeat;
    // The first pass plays the content from `start` to the loop end; every later pass plays `[startBeat, endBeat)` again.
    if (wrapsFirst) for (const marker of warp.markers) if (marker.beat > start && marker.beat < loop.endBeat) add(marker.beat, "marker");
    const passStart = wrapsFirst ? loop.endBeat : start;
    // Passes before the range are skipped by arithmetic, not visited.
    for (let pass = Math.max(0, Math.floor((fromBeat - passStart) / length) - 1); passStart + pass * length < toBeat - NEAR; pass++) {
      const at = passStart + pass * length;
      if (wrapsFirst || pass > 0) add(at, "loop");
      for (const marker of warp.markers)
        if (marker.beat > loop.startBeat + NEAR && marker.beat < loop.endBeat - NEAR) add(at + marker.beat - loop.startBeat, "marker");
    }
  }
  return [...points].sort((a, b) => a[0] - b[0]).map(([beat, reason]) => Object.freeze({ beat, reason }));
}
