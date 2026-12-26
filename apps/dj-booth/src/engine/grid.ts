// engine/grid.ts: time <-> beat arithmetic over the grid `fitBeatGrid` (@audiorective/analysis) fits, and the app's reading of it.
// The fit itself lives in the package; this file only scales a grid (x2 / ÷2) and does maths on it. Keep it free of app state.
//
// Interface
//   gridOf(result) -> BeatGrid | null      fitBeatGrid over a tracker result's beats and downbeats; null when there is no grid
//   scaleGrid(grid, 2 | 0.5)               the x2 and ÷2 readings of the same grid (÷2 keeps the beats on the downbeat parity)
//   gridBpm, beatAt, timeOfBeat, snapToBeat, snapToStep, barPhase     time <-> beat arithmetic
//   gridConfidence(grid)                   "steady" | "check-tempo" | "low"
import type { BeatsResult } from "@audiorective/analysis";
import { fitBeatGrid, type BeatGrid } from "@audiorective/analysis/beats";

export type { BeatGrid };

const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * The constant-tempo grid of a tracker result, or null when the beats are too few or too irregular to fit one. A result whose only tempo
 * reading has weight 1 states a known tempo (a song that ships with the app), so a slow or fast one is not marked as possibly half or double.
 */
export function gridOf(result: BeatsResult): BeatGrid | null {
  const known = result.tempoCandidates?.length === 1 && result.tempoCandidates[0]!.weight === 1;
  return fitBeatGrid(result.beats, { downbeats: result.downbeats, comfortableBpm: known ? [30, 300] : undefined });
}

/** The x2 / ÷2 readings of the same grid. ÷2 keeps the beats that sit on the downbeat parity. */
export function scaleGrid(g: BeatGrid, factor: 2 | 0.5): BeatGrid {
  const out =
    factor === 2
      ? { ...g, period: g.period / 2, barOffset: mod(g.barOffset * 2, g.beatsPerBar) }
      : (() => {
          const parity = mod(g.barOffset, 2);
          return {
            ...g,
            t0: g.t0 + parity * g.period,
            period: g.period * 2,
            barOffset: mod((g.barOffset - parity) / 2, g.beatsPerBar),
          };
        })();
  return { ...out, bpm: 60 / out.period, firstDownbeat: out.t0 + out.barOffset * out.period };
}

export const gridBpm = (g: BeatGrid) => 60 / g.period;
/** fractional beat index at source time `t` */
export const beatAt = (g: BeatGrid, t: number) => (t - g.t0) / g.period;
export const timeOfBeat = (g: BeatGrid, k: number) => g.t0 + k * g.period;
/** nearest beat time to `t` */
export const snapToBeat = (g: BeatGrid, t: number) => timeOfBeat(g, Math.round(beatAt(g, t)));
/** position inside the bar, 0..beatsPerBar (in beats) */
export const barPhase = (g: BeatGrid, t: number) => mod(beatAt(g, t) - g.barOffset, g.beatsPerBar);
/** nearest multiple of `step` beats (1 = beat, 0.25 = sixteenth, 4 = bar) */
export const snapToStep = (g: BeatGrid, t: number, step: number) => timeOfBeat(g, Math.round(beatAt(g, t) / step) * step);

export type GridConfidence = "steady" | "check-tempo" | "low";
/**
 * How far to trust a fitted grid, from the package's `confidence`: "low" below 0.5 (a quarter of the beats off the line, or an rms residual
 * past 15 ms), "check-tempo" when the line is fine but the tempo sits where the network often counts half or double
 * (`octaveAmbiguous`), so x2 / ÷2 may be needed. Otherwise "steady".
 */
export function gridConfidence(g: BeatGrid): GridConfidence {
  if (g.confidence < 0.5) return "low";
  return g.octaveAmbiguous ? "check-tempo" : "steady";
}
