// Pure pitch helpers shared by the engine and the checks. No audio.
import type { Scale } from "../shell/types";

const STEPS: Record<Scale, readonly number[]> = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};

export const hzToMidi = (hz: number): number => 69 + 12 * Math.log2(hz / 440);
export const midiToHz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** The integer MIDI note of the key and scale that is nearest to a fractional MIDI pitch. */
export function nearestScaleNote(midi: number, key: number, scale: Scale): number {
  const pcs = STEPS[scale].map((d) => (d + key) % 12);
  const base = Math.round(midi);
  let best = base;
  let bestDist = Infinity;
  for (let m = base - 7; m <= base + 7; m++) {
    if (!pcs.includes(((m % 12) + 12) % 12)) continue;
    const d = Math.abs(m - midi);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

export const median = (xs: readonly number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

export const percentile = (xs: readonly number[], p: number): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};
