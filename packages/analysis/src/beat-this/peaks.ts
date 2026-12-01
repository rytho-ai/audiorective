/** Peak picking on the model's logits, as `beat_this.model.postprocessor.Postprocessor(type="minimal")`. */

import { FRAMES_PER_SECOND } from "./mel";

/** Half-width of the local-maximum window: 3 frames, 60 ms either side. */
const POOL = 3;

/** Merges runs of peaks that are at most `width` frames apart into their mean position (`deduplicate_peaks`). */
function mergeAdjacent(peaks: readonly number[], width: number): number[] {
  const merged: number[] = [];
  if (peaks.length === 0) return merged;
  let mean = peaks[0];
  let count = 1;
  for (let i = 1; i < peaks.length; i++) {
    const peak = peaks[i];
    if (peak - mean <= width) {
      count++;
      mean += (peak - mean) / count;
    } else {
      merged.push(mean);
      mean = peak;
      count = 1;
    }
  }
  merged.push(mean);
  return merged;
}

/** Frames whose logit is above 0 (probability above one half) and not exceeded by any frame within 3 frames either side. */
function pickPeaks(logits: ArrayLike<number>): number[] {
  const frames: number[] = [];
  for (let t = 0; t < logits.length; t++) {
    const value = logits[t];
    if (!(value > 0)) continue;
    let isMax = true;
    for (let d = -POOL; d <= POOL && isMax; d++) {
      const j = t + d;
      if (j >= 0 && j < logits.length && logits[j] > value) isMax = false;
    }
    if (isMax) frames.push(t);
  }
  return mergeAdjacent(frames, 1);
}

/**
 * Beat and downbeat times in seconds from the per-frame logits. A beat is a logit above 0 that is the maximum of its +-60 ms
 * neighbourhood; neighbouring peaks (at most one frame apart, from a flat top) merge to their mean. Each downbeat moves to the nearest beat
 * (the earlier one on a tie) and duplicates are dropped, so every downbeat is one of the beats.
 */
export function beatsFromLogits(beat: ArrayLike<number>, downbeat: ArrayLike<number>): { beats: number[]; downbeats: number[] } {
  const beats = pickPeaks(beat).map((frame) => frame / FRAMES_PER_SECOND);
  const raw = pickPeaks(downbeat).map((frame) => frame / FRAMES_PER_SECOND);
  const snapped =
    beats.length === 0 ? raw : raw.map((time) => beats.reduce((best, b) => (Math.abs(b - time) < Math.abs(best - time) ? b : best), beats[0]));
  return { beats, downbeats: [...new Set(snapped)].sort((a, b) => a - b) };
}
