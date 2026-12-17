/** Shared keys for the four sound sources, their landing pads and the HUD. */
export const layers = ["drums", "bass", "keys", "voice"] as const;
export type Layer = (typeof layers)[number];
export type Mix = Record<Layer, boolean>;
export const initialMix = (): Mix => ({ drums: true, bass: true, keys: true, voice: false });

export interface Ambience {
  owl: boolean;
  surf: boolean;
  muted: boolean;
}
export const galleryAmbience: Ambience = { owl: false, surf: false, muted: false };

// C minor pentatonic in the octave above the synth.
export const notes = [72, 75, 77, 79, 82] as const;
export const loopSeconds = (4 * 4 * 60) / 82;
export const maxNotes = 12;

/** Positions within the repeating audio buffer, relative to the first recorded strike. */
export interface LoopDisplay {
  phase: number;
  notes: { index: number; phase: number; level: number }[];
}
