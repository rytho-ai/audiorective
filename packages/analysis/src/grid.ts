/**
 * `fitBeatGrid`: a constant-tempo beat grid fitted to a tracker's beat times. Pure and synchronous, like `measureLoudness`.
 *
 * A tracker such as Beat This! reports beats on a coarse frame grid, with runs of irregular beats in breakdowns, so a beat's index is
 * not its beat number and any index-based tempo or phase maths drifts. The fit finds the longest steady run, fits `t0 + k * period`
 * by least squares, then refits on every beat within a shrinking tolerance (the survivors are the inliers, the rest are `outliers`).
 */

/** Options of `fitBeatGrid`. */
export interface BeatGridOptions {
  /** Beats per bar; default 4. Must be a whole number from 1 to 16 (anything else uses 4). */
  readonly beatsPerBar?: number;
  /** The tracker's downbeat times in seconds; the most common bar position among them becomes `barOffset`. Without them `barOffset` is 0. */
  readonly downbeats?: readonly number[];
  /** BPM range outside which a tempo is flagged `octaveAmbiguous` (a tracker often counts it at half or double). Default `[80, 135]`. */
  readonly comfortableBpm?: readonly [number, number];
}

/** A constant-tempo beat grid: beat `k` is at `t0 + k * period`. */
export interface BeatGrid {
  /** Tempo in beats per minute: `60 / period`; finite. */
  readonly bpm: number;
  /** Seconds per beat; finite, from 0.2 to 2 (30 to 300 BPM). */
  readonly period: number;
  /** Time of beat 0 in seconds: the first grid line at or after time 0 (from 0 up to, not including, `period`). */
  readonly t0: number;
  /** Time of the first downbeat in seconds: `t0 + barOffset * period`. */
  readonly firstDownbeat: number;
  readonly beatsPerBar: number;
  /** Which beat number (from 0 to `beatsPerBar - 1`, counted from beat 0) starts a bar. */
  readonly barOffset: number;
  /**
   * How far to trust the grid, from 0 to 1. The smaller of `1 - 2 * outlierShare` and `1 - (rmsResidual * 1000 - 5) / 20` (so an outlier share
   * of 25 % or an `rmsResidual` of 15 ms (0.015) gives 0.5 and a clean fit gives 1), and at most 0.75 when `octaveAmbiguous`. Below 0.5 is low:
   * do not trust a sync, loop or quantize against it without a check.
   */
  readonly confidence: number;
  /** The tempo is outside `comfortableBpm`, where a tracker often counts half or double: check it, or offer x2 / ÷2. */
  readonly octaveAmbiguous: boolean;
  /** Input beats the fit used. */
  readonly beatCount: number;
  /** Input beats further than 35 ms from the fitted line (tempo drift, missed or extra beats). */
  readonly outliers: number;
  /** `outliers / beatCount`, from 0 to 1. */
  readonly outlierShare: number;
  /** Root-mean-square distance in seconds between the line and the beats it was fitted on. */
  readonly rmsResidual: number;
  /** Largest such distance in seconds. */
  readonly maxResidual: number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};
const mod = (a: number, n: number) => ((a % n) + n) % n;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function lsq(points: { k: number; t: number }[]): { period: number; t0: number } {
  const n = points.length;
  let sk = 0;
  let st = 0;
  let skk = 0;
  let skt = 0;
  for (const { k, t } of points) {
    sk += k;
    st += t;
    skk += k * k;
    skt += k * t;
  }
  const period = (n * skt - sk * st) / (n * skk - sk * sk);
  return { period, t0: (st - period * sk) / n };
}

/**
 * Fits a constant-tempo grid to beat times. Returns `null`, never throws and never returns NaN, when there is no grid to find:
 * fewer than 8 usable beats (silence, a pure tone, a track with no pulse), fewer than 8 beats that survive the fit, or a tempo outside
 * 30 to 300 BPM. Non-finite and negative times are ignored; the input need not be sorted. The work is a fixed number of passes over the
 * beats, so it always ends.
 *
 * Read `confidence` before trusting the grid; see the "Beat grid" section of `docs/analysis.md` for when to offer a slower, more
 * accurate model and how to cross-check the tempo.
 */
export function fitBeatGrid(beats: readonly number[], options: BeatGridOptions = {}): BeatGrid | null {
  const b = beats.filter((t) => Number.isFinite(t) && t >= 0).sort((x, y) => x - y);
  if (b.length < 8) return null;
  const perBar = Number.isInteger(options.beatsPerBar) && options.beatsPerBar! >= 1 && options.beatsPerBar! <= 16 ? options.beatsPerBar! : 4;
  const [lowBpm, highBpm] = options.comfortableBpm ?? [80, 135];
  const gaps = b.slice(1).map((t, i) => t - b[i]!);
  const mg = median(gaps);
  const period0 = median(gaps.filter((g) => g > mg * 0.8 && g < mg * 1.2));
  if (!(period0 > 0.05 && period0 < 5)) return null;
  // the longest run of beats whose gaps all sit within 10 % of the typical gap: the stable part of the track
  let bestStart = 0;
  let bestLen = 0;
  let runStart = 0;
  for (let i = 0; i <= gaps.length; i++) {
    const ok = i < gaps.length && Math.abs(gaps[i]! - period0) < period0 * 0.1;
    if (!ok) {
      if (i - runStart > bestLen) {
        bestLen = i - runStart;
        bestStart = runStart;
      }
      runStart = i + 1;
    }
  }
  if (bestLen < 2) return null;
  let { period, t0 } = lsq(Array.from({ length: bestLen + 1 }, (_, i) => ({ k: i, t: b[bestStart + i]! })));
  let kept: { k: number; t: number }[] = [];
  for (const tol of [0.06, 0.05, 0.04, 0.035, 0.035, 0.035]) {
    if (!(period > 0)) return null;
    const byK = new Map<number, number>();
    for (const t of b) {
      const k = Math.round((t - t0) / period);
      const err = Math.abs(t - (t0 + k * period));
      if (err < tol && err < Math.abs((byK.get(k) ?? Infinity) - (t0 + k * period))) byK.set(k, t);
    }
    kept = [...byK].map(([k, t]) => ({ k, t }));
    if (kept.length < 8) return null;
    ({ period, t0 } = lsq(kept));
  }
  // a fit that is not a believable tempo (30-300 BPM) is no grid: reject it rather than hand NaN to the callers
  if (!Number.isFinite(period) || !Number.isFinite(t0) || period < 0.2 || period > 2) return null;
  const residuals = kept.map(({ k, t }) => Math.abs(t - (t0 + k * period)));
  const rmsResidual = Math.sqrt(residuals.reduce((a, r) => a + r * r, 0) / residuals.length);
  const maxResidual = Math.max(...residuals);
  // bar position: the most common (beat number mod beatsPerBar) among the tracker's downbeats that sit on the line
  const counts = new Map<number, number>();
  for (const d of options.downbeats ?? []) {
    if (!Number.isFinite(d)) continue;
    const k = Math.round((d - t0) / period);
    if (Math.abs(d - (t0 + k * period)) > 0.05) continue;
    counts.set(mod(k, perBar), (counts.get(mod(k, perBar)) ?? 0) + 1);
  }
  let barOffset = 0;
  let best = -1;
  for (const [k, n] of counts)
    if (n > best) {
      best = n;
      barOffset = k;
    }
  // move beat 0 to the first grid line at or after time 0, keeping the bar position
  const shift = Math.ceil(-t0 / period - 1e-9);
  if (shift !== 0) {
    t0 += shift * period;
    barOffset = mod(barOffset - shift, perBar);
  }
  const outliers = b.length - kept.length;
  const outlierShare = outliers / b.length;
  const bpm = 60 / period;
  const octaveAmbiguous = bpm < lowBpm || bpm > highBpm;
  const confidence = clamp01(Math.min(1 - 2 * outlierShare, 1 - (rmsResidual * 1000 - 5) / 20, octaveAmbiguous ? 0.75 : 1));
  return {
    bpm,
    period,
    t0,
    firstDownbeat: t0 + barOffset * period,
    beatsPerBar: perBar,
    barOffset,
    confidence,
    octaveAmbiguous,
    beatCount: b.length,
    outliers,
    outlierShare,
    rmsResidual,
    maxResidual,
  };
}
