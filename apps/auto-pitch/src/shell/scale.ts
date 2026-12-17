// Pure display helpers (note names, scale membership, knob mapping). No audio.
import type { Scale } from "./types";

export const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const SCALE_LABEL: Record<Scale, string> = { major: "Major", minor: "Minor", chromatic: "Chromatic" };
const STEPS: Record<Scale, number[]> = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};

export const noteName = (m: number) => NAMES[((Math.round(m) % 12) + 12) % 12]! + (Math.floor(Math.round(m) / 12) - 1);

/** Pitch-class membership mask (12 entries) for a key and scale. */
export function scaleMask(key: number, scale: Scale): boolean[] {
  const set = new Set(STEPS[scale].map((d) => (d + key) % 12));
  return Array.from({ length: 12 }, (_, pc) => set.has(pc));
}

// Knob position 0..100 <-> ms. Position <= 2 is "instant" (0 ms); otherwise 12 * 40^(pos/100) ms (13..480).
export const posToMs = (pos: number) => (pos <= 2 ? 0 : Math.round(12 * Math.pow(40, pos / 100)));
export const msToPos = (ms: number) => (ms <= 0 ? 0 : Math.max(0, Math.min(100, (100 * Math.log(ms / 12)) / Math.log(40))));
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const signedText = (c: number) => `${c > 0.5 ? "+" : c < -0.5 ? "−" : ""}${Math.abs(c).toFixed(0)}`;
