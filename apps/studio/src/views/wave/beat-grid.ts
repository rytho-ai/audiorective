/**
 * Beat grids of audio clips: the saved data (a project extension), the edits a person makes to a grid (x2, /2, tap tempo, "bar 1 here",
 * a tempo candidate) and the plan that turns a grid into warp anchors. Pure: no DOM, so the smoke and the worker can share it.
 * All grid times are seconds of the clip's recording (the same clock as `sourceOffset`), so a trim or a warp never moves a beat.
 */
import { defineExtension } from "@audiorective/daw/project";

export interface TempoCandidate {
  bpm: number;
  weight: number;
}

export interface BeatGrid {
  /** Beat times, ascending, in recording seconds. */
  beats: number[];
  /** Downbeats (bar starts), a subset of `beats`. */
  downbeats: number[];
  /** Beats per bar the grid counts in. */
  beatsPerBar: number;
  /** The tempo the model listed first for this audio; shown as a chip even after the grid is edited. */
  candidates: TempoCandidate[];
  /** Content hash of the analysed audio (and the model), the key of the analysis cache. */
  hash: string;
}

export interface BeatGrids {
  clips: Record<string, BeatGrid>;
}

const finiteList = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => typeof x === "number" && Number.isFinite(x));

/** The studio's beat grids, saved in the song file under `studio.beats`; other apps keep it intact. */
export const beatGridsExtension = defineExtension<BeatGrids>({
  id: "studio.beats",
  defaultValue: () => ({ clips: {} }),
  validate(data) {
    const clips: Record<string, BeatGrid> = {};
    const raw = (data as { clips?: Record<string, Partial<BeatGrid>> } | null)?.clips ?? {};
    for (const [id, g] of Object.entries(raw)) {
      if (!g || !finiteList(g.beats) || !finiteList(g.downbeats)) continue;
      clips[id] = {
        beats: g.beats,
        downbeats: g.downbeats,
        beatsPerBar: Number.isInteger(g.beatsPerBar) && g.beatsPerBar! > 0 ? g.beatsPerBar! : 4,
        candidates: Array.isArray(g.candidates) ? g.candidates.filter((c) => Number.isFinite(c?.bpm) && Number.isFinite(c?.weight)) : [],
        hash: typeof g.hash === "string" ? g.hash : "",
      };
    }
    return { clips };
  },
  summary: (data) => Object.fromEntries(Object.entries(data.clips).map(([id, g]) => [id, { beats: g.beats.length, bpm: gridBpm(g.beats) }])),
});

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : NaN;
};

/** The grid's tempo: the median over 8-beat spans, so the 20 ms rounding of detected beats washes out. 0 for fewer than two beats. */
export function gridBpm(beats: readonly number[]): number {
  if (beats.length < 2) return 0;
  const span = Math.min(8, beats.length - 1);
  const spans: number[] = [];
  for (let i = 0; i + span < beats.length; i++) spans.push((beats[i + span]! - beats[i]!) / span);
  return 60 / median(spans);
}

/** Beats per bar the detected downbeats imply (the median gap, in beats, between neighbouring downbeats); 4 when there is no evidence. */
export function inferBeatsPerBar(beats: readonly number[], downbeats: readonly number[]): number {
  const at = downbeats.map((d) => nearest(beats, d)).filter((i) => i >= 0);
  const gaps: number[] = [];
  for (let i = 1; i < at.length; i++) gaps.push(at[i]! - at[i - 1]!);
  const m = Math.round(median(gaps));
  return Number.isFinite(m) && m >= 1 && m <= 16 ? m : 4;
}

/** Index of the beat nearest to `time`, or -1 for an empty list. */
export function nearest(beats: readonly number[], time: number): number {
  let lo = 0;
  let hi = beats.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid]! < time) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && Math.abs(beats[lo - 1]! - time) <= Math.abs(beats[lo]! - time) ? lo - 1 : lo;
}

/** Downbeats at every `bpb`-th beat, counted from beat `anchor` in both directions. */
function barsFrom(beats: readonly number[], bpb: number, anchor: number): number[] {
  const out: number[] = [];
  for (let i = ((anchor % bpb) + bpb) % bpb; i < beats.length; i += bpb) out.push(beats[i]!);
  return out;
}

/** A grid from analysis output; the bar length comes from the detected downbeats. */
export function gridFromAnalysis(
  result: { beats: readonly number[]; downbeats?: readonly number[]; tempoCandidates?: readonly TempoCandidate[] },
  origin: number,
  hash: string,
): BeatGrid {
  const beats = result.beats.map((b) => b + origin);
  const downbeats = (result.downbeats ?? []).map((b) => b + origin);
  return {
    beats,
    downbeats,
    beatsPerBar: inferBeatsPerBar(beats, downbeats),
    candidates: (result.tempoCandidates ?? []).map((c) => ({ bpm: c.bpm, weight: c.weight })),
    hash,
  };
}

/**
 * Beat This! places beats on a 20 ms frame grid, so a beat can sit up to 10 ms from the hit it belongs to, which a warp would carry into the
 * audio. Each beat moves to the sharpest rise in loudness within `radius` seconds when that rise is clearly a hit (four times the window's
 * average rise); a beat with no clear hit near it (a pad, a swell) stays where the model put it.
 */
export function refineBeats(mono: Float32Array, sampleRate: number, beats: readonly number[], radius = 0.04): number[] {
  const block = Math.max(2, Math.round(sampleRate * 0.002));
  return beats.map((beat) => {
    const lo = Math.max(block, Math.round((beat - radius) * sampleRate));
    const hi = Math.min(mono.length - block, Math.round((beat + radius) * sampleRate));
    if (hi <= lo) return beat;
    // running sums of |x| make the two blocks around every candidate cheap
    const sums = new Float64Array(hi - lo + 2 * block + 1);
    for (let i = 0; i < sums.length - 1; i++) sums[i + 1] = sums[i]! + Math.abs(mono[lo - block + i]!);
    let best = -1;
    let bestRise = 0;
    let total = 0;
    for (let j = 0; j < hi - lo; j++) {
      const rise = (sums[j + 2 * block]! - sums[j + block]! - (sums[j + block]! - sums[j]!)) / block;
      if (rise > 0) total += rise;
      if (rise > bestRise) ((bestRise = rise), (best = j));
    }
    return best >= 0 && bestRise > (4 * total) / (hi - lo) ? (lo + best) / sampleRate : beat;
  });
}

/** Index of the beat the bars hang on: the first downbeat, else the first beat. */
const anchorIndex = (g: BeatGrid): number => (g.downbeats.length ? Math.max(0, nearest(g.beats, g.downbeats[0]!)) : 0);

/** Twice the tempo: a beat is added between every two beats. Bars keep their length in beats, so they get half as long in time. */
export function doubleGrid(g: BeatGrid): BeatGrid {
  if (g.beats.length < 2) return g;
  const first = g.downbeats[0] ?? g.beats[0]!;
  const beats: number[] = [];
  for (let i = 0; i < g.beats.length; i++) {
    beats.push(g.beats[i]!);
    if (i + 1 < g.beats.length) beats.push((g.beats[i]! + g.beats[i + 1]!) / 2);
  }
  return { ...g, beats, downbeats: barsFrom(beats, g.beatsPerBar, nearest(beats, first)) };
}

/** Half the tempo: every second beat is kept, starting with the one the bars hang on. */
export function halveGrid(g: BeatGrid): BeatGrid {
  if (g.beats.length < 2) return g;
  const keep = anchorIndex(g) % 2;
  const beats = g.beats.filter((_, i) => i % 2 === keep);
  return { ...g, beats, downbeats: barsFrom(beats, g.beatsPerBar, nearest(beats, g.downbeats[0] ?? g.beats[keep]!)) };
}

/** Bar 1 starts at beat `index`; the other bars follow in both directions. */
export function setBarOne(g: BeatGrid, index: number): BeatGrid {
  if (index < 0 || index >= g.beats.length) return g;
  return { ...g, downbeats: barsFrom(g.beats, g.beatsPerBar, index) };
}

/** Beats per bar, with the bars kept hanging on the current first downbeat. */
export function setBeatsPerBar(g: BeatGrid, beatsPerBar: number): BeatGrid {
  return { ...g, beatsPerBar, downbeats: barsFrom(g.beats, beatsPerBar, anchorIndex(g)) };
}

/**
 * An even grid at `bpm` over `[from, to]` seconds of the recording. Its phase is the circular mean of where the current beats fall in the
 * new period, so it lines up with the audio the model already found; bars hang on the beat nearest to the current first downbeat.
 */
export function uniformGrid(g: BeatGrid, bpm: number, from: number, to: number): BeatGrid {
  const period = 60 / bpm;
  let sx = 0;
  let sy = 0;
  for (const b of g.beats) {
    const a = (2 * Math.PI * b) / period;
    sx += Math.cos(a);
    sy += Math.sin(a);
  }
  const phase = g.beats.length ? ((Math.atan2(sy, sx) / (2 * Math.PI)) * period + period) % period : from % period;
  const beats: number[] = [];
  for (let t = from + ((((phase - from) % period) + period) % period); t <= to + 1e-9; t += period) beats.push(t);
  const first = g.downbeats[0] ?? g.beats[0] ?? from;
  return { ...g, beats, downbeats: barsFrom(beats, g.beatsPerBar, Math.max(0, nearest(beats, first))) };
}

/** Apply a tempo the person picked (a chip or taps): the x2 and /2 readings reuse the real beats, anything else is an even grid. */
export function withTempo(g: BeatGrid, bpm: number, from: number, to: number): BeatGrid {
  const now = gridBpm(g.beats);
  const ratio = now > 0 ? bpm / now : 0;
  if (Math.abs(ratio - 2) < 0.1) return doubleGrid(g);
  if (Math.abs(ratio - 0.5) < 0.03) return halveGrid(g);
  if (Math.abs(ratio - 1) < 0.01) return g;
  return uniformGrid(g, bpm, from, to);
}

/** Tempo from the times (ms) of taps: needs three; a pause over 2.5 s starts a new count. */
export function tapTempo(taps: readonly number[]): { bpm: number | null; taps: number[] } {
  let run = [...taps];
  for (let i = run.length - 1; i > 0; i--)
    if (run[i]! - run[i - 1]! > 2500) {
      run = run.slice(i);
      break;
    }
  run = run.slice(-9);
  if (run.length < 3) return { bpm: null, taps: run };
  const gaps = run.slice(1).map((t, i) => t - run[i]!);
  return { bpm: 60000 / median(gaps), taps: run }; // the median, so one late tap does not drag the tempo
}

// ---------------------------------------------------------------------------------------------------------------- warp plan

export interface WarpPlanInput {
  /** Beat (or downbeat) times in seconds of the source window, 0 = its first sample. */
  times: readonly number[];
  sampleRate: number;
  /** Frames of the source window. */
  sourceFrames: number;
  /** Where a source second plays now, in clip seconds. */
  outputOf(sourceSeconds: number): number;
  /** Project seconds of the clip's start. */
  clipStart: number;
  /** Project tempo map: quarter-note beats <-> seconds. */
  tempo: { beatToSeconds(beat: number): number; secondsToBeat(seconds: number): number };
  /** Quarter-note beats the grid lines are apart: 1 for every beat, a bar for every downbeat. */
  step: number;
}

export interface WarpPlan {
  ratio: number;
  anchors: { sourceFrame: number; outputFrame: number }[];
  /** Project seconds each anchor lands on, for tests. */
  targets: number[];
}

/**
 * Anchors that put each time on the project's grid: the first lands on the nearest grid line (pushed to the next one when that
 * would sit at or before the clip's start) and the rest on consecutive lines. The stretch before the first anchor and after the last
 * follows its neighbouring segment, so the clip changes length with the tempo. Returns null with fewer than two usable times.
 */
export function planWarp(input: WarpPlanInput): WarpPlan | null {
  const { sampleRate: sr, sourceFrames, step, tempo, clipStart } = input;
  const eps = 1 / sr;
  const times = input.times.filter((s) => s * sr < sourceFrames - 1);
  if (times.length < 2) return null;
  const p0 = clipStart + input.outputOf(times[0]!);
  let line = Math.round(tempo.secondsToBeat(p0) / step) * step;
  const out = (k: number) => tempo.beatToSeconds(line + k * step) - clipStart;
  const startsAtZero = times[0]! <= eps;
  if (!startsAtZero) while (out(0) <= eps) line += step;
  const anchors: { sourceFrame: number; outputFrame: number }[] = [];
  const targets: number[] = [];
  times.forEach((s, k) => {
    if (s <= eps) return; // the clip start is an implicit anchor
    const sourceFrame = Math.round(s * sr);
    const outputFrame = Math.round(out(k) * sr);
    const last = anchors.at(-1);
    if (outputFrame <= 0 || (last && (sourceFrame <= last.sourceFrame || outputFrame <= last.outputFrame))) return;
    anchors.push({ sourceFrame, outputFrame });
    targets.push(clipStart + out(k));
  });
  if (anchors.length < 2) return null;
  const a = anchors.at(-1)!;
  const b = anchors.at(-2)!;
  const slope = (a.outputFrame - b.outputFrame) / (a.sourceFrame - b.sourceFrame);
  const total = a.outputFrame + (sourceFrames - a.sourceFrame) * slope;
  return { ratio: total / sourceFrames, anchors, targets };
}
