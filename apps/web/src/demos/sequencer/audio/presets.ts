import type { DrumVoiceId } from "./drumKit";

/** Velocity of a "soft" hit — clearly quieter than full (1) but still plainly audible. */
export const SOFT_VELOCITY = 0.4;

/** Per-track hits: `full` and `soft` list step indices; anything unlisted is off. */
export interface PresetTrack {
  full?: readonly number[];
  soft?: readonly number[];
}

export interface PatternPreset {
  id: string;
  label: string;
  tracks: Partial<Record<DrumVoiceId, PresetTrack>>;
}

export const PATTERN_PRESETS: readonly PatternPreset[] = [
  {
    id: "four",
    label: "Four on the floor",
    tracks: { kick: { full: [0, 4, 8, 12] }, snare: { full: [4, 12] }, hat: { full: [2, 6, 10, 14] } },
  },
  {
    id: "break",
    label: "Breakbeat",
    tracks: {
      kick: { full: [0, 10], soft: [7] },
      snare: { full: [4, 12], soft: [15] },
      hat: { full: [0, 2, 4, 6, 8, 10, 12, 14], soft: [1, 9] },
    },
  },
  {
    id: "half",
    label: "Half-time",
    tracks: { kick: { full: [0], soft: [10] }, snare: { full: [8] }, hat: { full: [0, 4, 8, 12], soft: [2, 6, 10, 14] }, clap: { soft: [8] } },
  },
  { id: "clear", label: "Clear", tracks: {} },
];
