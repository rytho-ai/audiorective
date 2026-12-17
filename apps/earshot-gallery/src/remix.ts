/** Shared keys for the four sound sources, their landing pads and the HUD. */
export const layers = ["drums", "bass", "keys", "voice"] as const;
export type Layer = (typeof layers)[number];
export type Mix = Record<Layer, boolean>;
export const initialMix = (): Mix => ({ drums: true, bass: false, keys: true, voice: false });

export interface Ambience {
  owl: boolean;
  surf: boolean;
  muted: boolean;
}
export const galleryAmbience: Ambience = { owl: false, surf: false, muted: false };
