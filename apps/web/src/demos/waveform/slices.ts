/** Slice math for the chop sampler: contiguous slices described by `count + 1` boundaries in seconds, first 0 and last the duration. */

export const SLICE_COUNT = 8;
const MIN_SLICE = 0.02;

/** `count` equal slices. */
export function evenBoundaries(duration: number, count = SLICE_COUNT): number[] {
  return Array.from({ length: count + 1 }, (_, i) => (duration * i) / count);
}

/**
 * Cuts at the strongest attacks: the loudness rise (spectral-flux style, on a 10 ms energy envelope) is peak-picked with a minimum spacing,
 * the `count - 1` strongest peaks become cuts, and any still missing are filled from even slicing so the result always has `count` slices.
 */
export function transientBoundaries(data: Float32Array, sampleRate: number, count = SLICE_COUNT): number[] {
  const duration = data.length / sampleRate;
  const hop = Math.max(1, Math.round(sampleRate * 0.01));
  const frames = Math.floor(data.length / hop);
  if (frames < count * 2) return evenBoundaries(duration, count);
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) sum += data[i] * data[i];
    energy[f] = Math.sqrt(sum / hop);
  }
  const rise = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    // Compare against the loudest of the last few frames so a decaying tail does not look like a fresh attack.
    let before = 0;
    for (let k = Math.max(0, f - 4); k < f; k++) before = Math.max(before, energy[k]);
    rise[f] = Math.max(0, energy[f] - before);
  }
  const spacing = Math.max(3, Math.floor(frames / (count * 2)));
  const peaks: number[] = [];
  for (let f = 1; f < frames - 1; f++) {
    if (rise[f] > 0 && rise[f] >= rise[f - 1] && rise[f] > rise[f + 1]) peaks.push(f);
  }
  peaks.sort((a, b) => rise[b] - rise[a]);
  const cuts: number[] = [];
  const far = (f: number) => cuts.every((c) => Math.abs(c - f) >= spacing) && f >= spacing && f <= frames - spacing;
  for (const f of peaks) {
    if (cuts.length >= count - 1) break;
    if (far(f)) cuts.push(f);
  }
  const times = cuts.map((f) => (f * hop) / sampleRate);
  // Fill any gap with the midpoint of the longest slice so we always end with `count` slices.
  while (times.length < count - 1) {
    const edges = [0, ...times.sort((a, b) => a - b), duration];
    let longest = 0;
    for (let i = 0; i < edges.length - 1; i++) if (edges[i + 1] - edges[i] > edges[longest + 1] - edges[longest]) longest = i;
    times.push((edges[longest] + edges[longest + 1]) / 2);
  }
  return [0, ...times.sort((a, b) => a - b), duration];
}

/** Moves inner boundary `index` (1..count-1) to `time`, kept between its neighbours. Returns a new array; the ends never move. */
export function moveBoundary(boundaries: readonly number[], index: number, time: number, minSlice = MIN_SLICE): number[] {
  if (index <= 0 || index >= boundaries.length - 1) return [...boundaries];
  const lo = boundaries[index - 1] + minSlice;
  const hi = boundaries[index + 1] - minSlice;
  const next = [...boundaries];
  next[index] = Math.max(lo, Math.min(hi, time));
  return next;
}

/** The playable region of slice `index`. */
export function sliceRange(boundaries: readonly number[], index: number): { offset: number; duration: number } {
  return { offset: boundaries[index], duration: boundaries[index + 1] - boundaries[index] };
}
