/**
 * Turning `PlaybackEvent`s into what a playback copy plays: the tempo steps and a controller's points. Pure.
 *
 * How the written tempo and the tempo words combine: the written tempo (the starting tempo and its changes) is the base.
 * A `rit.` or `accel.` scales the tempo in force in a straight line from its first beat to its last and holds that scale until an
 * `a tempo` mark or the next written tempo change, which both bring the written tempo back at once (a written change that falls
 * inside a ramp ends the ramp there). A fermata's dip is a temporary slowdown on top of that, and overlapping dips do not stack:
 * the slowest wins. The result is a step function, fine enough that a ramp's total time differs from the exact straight-line
 * ramp by far less than a millisecond.
 */
import type { PlaybackEvent } from "./marks";
import type { TempoPoint } from "./tempo";

/** The beats between the steps of a ramp. A quarter note keeps a two-bar ramp within a millisecond of the exact one. */
export const RAMP_STEP_BEATS = 0.25;

const EPS = 1e-9;

type Sticky = { at: number; kind: "reset" } | { at: number; kind: "ramp"; to: number; factor: number };

/**
 * The tempo a playback copy plays: `written` (the tempo in force from each beat, the first at beat 0, in the beats of the playback)
 * shaped by the tempo events. With no tempo event the written points come back unchanged. Steps equal to their neighbour are merged.
 */
export function playedTempo(
  written: readonly TempoPoint[],
  events: readonly PlaybackEvent[],
  totalBeats: number,
  stepBeats = RAMP_STEP_BEATS,
): TempoPoint[] {
  const base = [...written].sort((a, b) => a.beat - b.beat);
  const shaped = events.filter((e) => e.kind !== "controller");
  if (!shaped.length || !base.length || !(totalBeats > 0)) return base;
  const dips = shaped.filter((e): e is Extract<PlaybackEvent, { kind: "tempo-dip" }> => e.kind === "tempo-dip");
  const sticky: Sticky[] = [
    ...base.filter((p) => p.beat > EPS).map((p): Sticky => ({ at: p.beat, kind: "reset" })),
    ...shaped.flatMap((e): Sticky[] =>
      e.kind === "tempo-reset"
        ? [{ at: e.beat, kind: "reset" }]
        : e.kind === "tempo-ramp"
          ? [{ at: e.from, kind: "ramp", to: e.to, factor: e.factor }]
          : [],
    ),
  ].sort((a, b) => a.at - b.at || (a.kind === "reset" ? -1 : 1) - (b.kind === "reset" ? -1 : 1));

  const stickyAt = (beat: number): number => {
    let s = 1;
    for (let i = 0; i < sticky.length; i++) {
      const ev = sticky[i];
      if (ev.at > beat + EPS) break;
      if (ev.kind === "reset") {
        s = 1;
        continue;
      }
      const next = sticky[i + 1];
      const end = Math.min(ev.to, next ? next.at : Infinity);
      const upto = Math.min(beat, end);
      const there = s * (1 + (ev.factor - 1) * Math.max(0, Math.min(1, (upto - ev.at) / (ev.to - ev.at))));
      if (beat < end - EPS) return there;
      s = there;
    }
    return s;
  };
  const dipAt = (beat: number): number => dips.filter((d) => d.from <= beat + EPS && beat < d.to - EPS).reduce((f, d) => Math.min(f, d.factor), 1);
  const baseAt = (beat: number): number => {
    let bpm = base[0].bpm;
    for (const p of base) if (p.beat <= beat + EPS) bpm = p.bpm;
    return bpm;
  };

  const cuts = new Set<number>([0, totalBeats]);
  for (const p of base) if (p.beat > 0 && p.beat < totalBeats) cuts.add(p.beat);
  for (const e of shaped) {
    if (e.kind === "tempo-reset") cuts.add(e.beat);
    else {
      cuts.add(e.from);
      cuts.add(e.to);
      if (e.kind === "tempo-ramp") for (let b = e.from + stepBeats; b < e.to - EPS; b += stepBeats) cuts.add(Math.round(b * 1e9) / 1e9);
    }
  }
  const edges = [...cuts].filter((b) => b >= 0 && b <= totalBeats).sort((a, b) => a - b);
  const out: TempoPoint[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    if (edges[i + 1] - edges[i] < EPS) continue;
    const mid = (edges[i] + edges[i + 1]) / 2;
    const bpm = Math.round(baseAt(mid) * stickyAt(mid) * dipAt(mid) * 1e9) / 1e9;
    if (!out.length || Math.abs(bpm - out[out.length - 1].bpm) > 1e-9) out.push({ beat: out.length ? edges[i] : 0, bpm });
  }
  return out.length ? out : base;
}

/** One move of a controller: its `value` from `beat` on. */
export type ControllerPoint = Readonly<{ beat: number; value: number }>;

/** The moves of one controller among `events`, in time order; at one beat a lower value comes first (a lift before a new press). */
export function controllerPoints(events: readonly PlaybackEvent[], controller: number): ControllerPoint[] {
  return events
    .flatMap((e) => (e.kind === "controller" && e.controller === controller ? [{ beat: e.beat, value: e.value }] : []))
    .sort((a, b) => a.beat - b.beat || a.value - b.value);
}
