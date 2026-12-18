import type { Param, SchedulableParam } from "@audiorective/core";
import type { FxChain, InsertKey, SendKey } from "./FxChain";

export type NumParam = Param<number> | SchedulableParam;
export type FxKey = InsertKey | SendKey | "compressor";

/** Where a pedal's on/off and two main params live on the chain. `on` is the wet (or send level) a footswitch writes. */
export interface FxBinding {
  /** Insert: reorderable. Send: parallel, rejoins before the compressor. Master: the fixed stage after the sends' return. */
  kind: "insert" | "send" | "master";
  wet: (c: FxChain) => NumParam;
  a: (c: FxChain) => NumParam;
  b: (c: FxChain) => NumParam;
  on: number;
}

export const FX: Record<FxKey, FxBinding> = {
  pitchShift: {
    kind: "insert",
    wet: (c) => c.inserts.pitchShift.params.wet,
    a: (c) => c.inserts.pitchShift.params.pitch,
    b: (c) => c.inserts.pitchShift.params.wet,
    on: 1,
  },
  filter: {
    kind: "insert",
    wet: (c) => c.inserts.filter.params.wet,
    a: (c) => c.inserts.filter.params.frequency,
    b: (c) => c.inserts.filter.params.Q,
    on: 1,
  },
  equalizer: {
    kind: "insert",
    wet: (c) => c.inserts.equalizer.params.wet,
    a: (c) => c.inserts.equalizer.bands[1]!.frequency,
    b: (c) => c.inserts.equalizer.bands[1]!.gain,
    on: 1,
  },
  frequencyShifter: {
    kind: "insert",
    wet: (c) => c.inserts.frequencyShifter.params.wet,
    a: (c) => c.inserts.frequencyShifter.params.frequency,
    b: (c) => c.inserts.frequencyShifter.params.wet,
    on: 1,
  },
  distortion: {
    kind: "insert",
    wet: (c) => c.inserts.distortion.params.wet,
    a: (c) => c.inserts.distortion.params.distortion,
    b: (c) => c.inserts.distortion.params.wet,
    on: 1,
  },
  bitCrusher: {
    kind: "insert",
    wet: (c) => c.inserts.bitCrusher.params.wet,
    a: (c) => c.inserts.bitCrusher.params.bits,
    b: (c) => c.inserts.bitCrusher.params.downsample,
    on: 1,
  },
  autoWah: {
    kind: "insert",
    wet: (c) => c.inserts.autoWah.params.wet,
    a: (c) => c.inserts.autoWah.params.baseFrequency,
    b: (c) => c.inserts.autoWah.params.sensitivity,
    on: 1,
  },
  vibrato: {
    kind: "insert",
    wet: (c) => c.inserts.vibrato.params.wet,
    a: (c) => c.inserts.vibrato.params.rate,
    b: (c) => c.inserts.vibrato.params.depth,
    on: 1,
  },
  phaser: {
    kind: "insert",
    wet: (c) => c.inserts.phaser.params.wet,
    a: (c) => c.inserts.phaser.params.frequency,
    b: (c) => c.inserts.phaser.params.octaves,
    on: 1,
  },
  feedbackDelay: {
    kind: "insert",
    wet: (c) => c.inserts.feedbackDelay.params.wet,
    a: (c) => c.inserts.feedbackDelay.params.delayTime,
    b: (c) => c.inserts.feedbackDelay.params.feedback,
    on: 1,
  },
  delay: {
    kind: "send",
    wet: (c) => c.sends.delay.send.params.gain,
    a: (c) => c.sends.delay.effect.params.delayTime,
    b: (c) => c.sends.delay.effect.params.feedback,
    on: 0.5,
  },
  reverb: {
    kind: "send",
    wet: (c) => c.sends.reverb.send.params.gain,
    a: (c) => c.reverbTone.params.frequency,
    b: (c) => c.sends.reverb.send.params.gain,
    on: 0.5,
  },
  compressor: {
    kind: "master",
    wet: (c) => c.compressor.params.wet,
    a: (c) => c.compressor.params.threshold,
    b: (c) => c.compressor.params.ratio,
    on: 1,
  },
};

export const FX_KEYS = Object.keys(FX) as FxKey[];
export const INSERT_KEYS = FX_KEYS.filter((k) => FX[k].kind === "insert") as InsertKey[];
