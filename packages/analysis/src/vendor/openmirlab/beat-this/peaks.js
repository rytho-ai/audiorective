/** Reference numeric implementation extracted from audiorective, MIT.
 * Source: 399872077ae2800f98a53885e8662cb24c38da12; see THIRD_PARTY_NOTICES.md.
 */
import { FRAMES_PER_SECOND } from "./mel.js";
const POOL = 3;
function mergeAdjacent(peaks, width) {
  const merged = [];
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
function pickPeaks(logits) {
  const frames = [];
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
function beatsFromLogits(beat, downbeat) {
  const beats = pickPeaks(beat).map((frame) => frame / FRAMES_PER_SECOND);
  const raw = pickPeaks(downbeat).map((frame) => frame / FRAMES_PER_SECOND);
  const snapped = beats.length === 0 ? raw : raw.map((time) => beats.reduce((best, b) => Math.abs(b - time) < Math.abs(best - time) ? b : best, beats[0]));
  return { beats, downbeats: [...new Set(snapped)].sort((a, b) => a - b) };
}
export {
  beatsFromLogits
};
