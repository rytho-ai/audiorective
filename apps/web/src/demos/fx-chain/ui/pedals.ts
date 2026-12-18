import type { FxKey } from "../audio/fxParams";

export const GROUPS = ["Tone", "Drive", "Motion", "Space", "Dynamics"] as const;
export type Group = (typeof GROUPS)[number];

export interface Axis {
  label: string;
  min: number;
  max: number;
  /** Log mapping for frequencies, times and ratios: equal knob travel is an equal ratio. */
  log?: boolean;
  format: (v: number) => string;
}
export interface PedalSpec {
  name: string;
  group: Group;
  a: Axis;
  b: Axis;
}

const hz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`);
const rate = (v: number) => `${v.toFixed(1)} Hz`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const ms = (v: number) => `${Math.round(v * 1000)} ms`;
const db = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
const mix: Axis = { label: "Mix", min: 0.05, max: 1, format: pct };

export const PEDALS: Record<FxKey, PedalSpec> = {
  filter: {
    name: "Filter",
    group: "Tone",
    a: { label: "Cutoff", min: 60, max: 16000, log: true, format: hz },
    b: { label: "Reso", min: 0, max: 20, format: (v) => `${v.toFixed(1)} dB` },
  },
  equalizer: {
    name: "EQ",
    group: "Tone",
    a: { label: "Mid freq", min: 150, max: 8000, log: true, format: hz },
    b: { label: "Mid gain", min: -18, max: 18, format: db },
  },
  distortion: { name: "Distortion", group: "Drive", a: { label: "Drive", min: 0, max: 1, format: pct }, b: mix },
  bitCrusher: {
    name: "Bit crusher",
    group: "Drive",
    a: { label: "Bits", min: 2, max: 12, format: (v) => `${v.toFixed(1)} bit` },
    b: { label: "Rate ÷", min: 1, max: 64, log: true, format: (v) => `÷${v.toFixed(1)}` },
  },
  autoWah: {
    name: "Auto-wah",
    group: "Motion",
    a: { label: "Base", min: 100, max: 2000, log: true, format: hz },
    b: { label: "Sens", min: 0, max: 1, format: pct },
  },
  vibrato: {
    name: "Vibrato",
    group: "Motion",
    a: { label: "Rate", min: 0.5, max: 20, log: true, format: rate },
    b: { label: "Depth", min: 0, max: 100, format: (v) => `${Math.round(v)} ct` },
  },
  phaser: {
    name: "Phaser",
    group: "Motion",
    a: { label: "Rate", min: 0.1, max: 12, log: true, format: rate },
    b: { label: "Depth", min: 0.5, max: 6, format: (v) => `${v.toFixed(1)} oct` },
  },
  pitchShift: {
    name: "Pitch shift",
    group: "Motion",
    a: { label: "Pitch", min: -12, max: 12, format: (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)} st` },
    b: mix,
  },
  frequencyShifter: {
    name: "Freq shift",
    group: "Motion",
    a: { label: "Shift", min: -1000, max: 1000, format: (v) => `${Math.round(v)} Hz` },
    b: mix,
  },
  delay: {
    name: "Delay",
    group: "Space",
    a: { label: "Time", min: 0.08, max: 0.8, log: true, format: ms },
    b: { label: "Feedback", min: 0, max: 0.9, format: pct },
  },
  feedbackDelay: {
    name: "Echo",
    group: "Space",
    a: { label: "Time", min: 0.05, max: 0.9, log: true, format: ms },
    b: { label: "Feedback", min: 0, max: 0.95, format: pct },
  },
  reverb: {
    name: "Reverb",
    group: "Space",
    a: { label: "Tone", min: 800, max: 16000, log: true, format: hz },
    b: { label: "Level", min: 0.05, max: 1, format: pct },
  },
  compressor: {
    name: "Compressor",
    group: "Dynamics",
    a: { label: "Thresh", min: -60, max: -3, format: (v) => `${v.toFixed(0)} dB` },
    b: { label: "Ratio", min: 1.5, max: 20, log: true, format: (v) => `${v.toFixed(1)}:1` },
  },
};

export const norm = (a: Axis, v: number) => {
  const p = a.log ? Math.log(v / a.min) / Math.log(a.max / a.min) : (v - a.min) / (a.max - a.min);
  return Math.min(1, Math.max(0, p));
};
export const denorm = (a: Axis, p: number) => (a.log ? a.min * (a.max / a.min) ** p : a.min + p * (a.max - a.min));
