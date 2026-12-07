// The studio's Ducker insert: an app-defined effect (defineEffect) over the library's Ducker, whose `sidechain` input another track keys.
import { Ducker } from "@audiorective/effects";
import { defineEffect, type EffectSlot } from "@audiorective/daw/project";

const DEFAULTS = { depth: 12, attack: 0.01, release: 0.18, threshold: -30 } as const;

export const DUCKER_ID = "ducker";

/** Pass it in `WorkspaceOptions.effects`; put it on a track with `duckerEffect.slot({ id })`. */
export const duckerEffect = defineEffect({
  id: DUCKER_ID,
  name: "Ducker",
  parameters: [
    { id: "depth", name: "Depth", min: 0, max: 24, default: DEFAULTS.depth, unit: "decibel" },
    { id: "attack", name: "Attack", min: 0.001, max: 0.2, default: DEFAULTS.attack, unit: "seconds" },
    { id: "release", name: "Release", min: 0.02, max: 1.5, default: DEFAULTS.release, unit: "seconds" },
    { id: "threshold", name: "Threshold", min: -60, max: 0, default: DEFAULTS.threshold, unit: "decibel" },
  ],
  create: (context, slot) => {
    const value = (id: keyof typeof DEFAULTS) => slot.parameters.find((row) => row.id === id)?.value ?? DEFAULTS[id];
    return new Ducker(context, {
      depth: value("depth"),
      attack: value("attack"),
      release: value("release"),
      threshold: value("threshold"),
      wet: slot.enabled ? slot.wet : 0,
    }) as never;
  },
});

export const isDucker = (slot: EffectSlot) => slot.type === "custom" && slot.effect === DUCKER_ID;
