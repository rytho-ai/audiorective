/**
 * One declaration per module type: its knobs and its jacks. The processor builds its params from it,
 * the panel (ui/panels.ts) draws the design markup against the same ids, and the patch refers to the same ids.
 */
import type { ParamScale } from "@audiorective/core";
import { V } from "../engine/signal";

export type Unit = "hz" | "pct" | "sec" | "cent" | "count" | "bpm" | "ratio" | "note" | "ms" | "bool" | "volt" | "deg" | "semi";
export interface ParamDef {
  id: string;
  label: string;
  min: number;
  max: number;
  default: number;
  /** how the knob travels (core `ParamScale`): `"log"` for frequencies and times, default `"linear"`; `toNormalized` and `fromNormalized` read it */
  scale?: ParamScale;
  step?: number;
  unit: Unit;
  /** this knob is one of the settings of the global clock, not a value of its own module */
  global?: "tempo" | "clockRun";
  /**
   * What a cable on an input jack does to this knob. `apply` is the same arithmetic the module's DSP runs, so the ring
   * on the knob (ui/rack.ts) shows the real modulation: `base` is the knob value, `cv` a sample value of the jack,
   * `v` the other knobs of the module.
   */
  cv?: { jack: string; apply: (base: number, cv: number, v: Record<string, number>) => number };
}
export interface JackDef {
  id: string;
  label: string;
  dir: "in" | "out";
  /** a polyphonic jack drawn with the design's double ring (only the four MIDI·CV outputs have it) */
  poly?: boolean;
  /** the jack carries one signal per voice: an input reads channel v for voice v, an output has as many channels as the module has voices */
  voices?: boolean;
}
/** the case: two rows, each as wide as the design's case (px) */
export const ROWS = 2;
export const ROW_CAPACITY = 1360;
export type Category = "Source" | "Shape" | "Modulate" | "Time" | "Play" | "Mix" | "View";
export const CATEGORIES: Category[] = ["Source", "Shape", "Modulate", "Time", "Play", "Mix", "View"];
export type ModuleType = "seq" | "vco" | "vcf" | "env" | "vca" | "echo" | "out" | "clock" | "midicv" | "lfo" | "noise" | "mixer" | "scope";
export interface ModuleSpec {
  type: ModuleType;
  title: string;
  sub: string;
  width: number;
  /** which of the design's six panel tints the module takes (the canvas cycles m1..m6) */
  tint: 1 | 2 | 3 | 4 | 5 | 6;
  /** module browser: category chip and the one-line description of AppEdit.dc.html */
  cat: Category;
  blurb: string;
  params: ParamDef[];
  jacks: JackDef[];
}

const p = (id: string, label: string, min: number, max: number, def: number, unit: Unit, extra: Partial<ParamDef> = {}): ParamDef => ({
  id,
  label,
  min,
  max,
  default: def,
  unit,
  ...extra,
});
const i = (id: string, label: string, voices = false): JackDef => ({ id, label, dir: "in", ...(voices ? { voices } : {}) });
const o = (id: string, label: string, poly = false, voices = poly): JackDef => ({
  id,
  label,
  dir: "out",
  ...(poly ? { poly } : {}),
  ...(voices ? { voices } : {}),
});

export const SEQ_SCALE = [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19, 20, 22, 24];
const SEQ_DEFAULT_STEPS = [3, 5, 7, 5, 9, 7, 11, 6];

export const SPECS: Record<ModuleType, ModuleSpec> = {
  seq: {
    type: "seq",
    cat: "Time",
    blurb: "eight step sequencer",
    title: "SEQ·8",
    sub: "eight step sequencer",
    width: 320,
    tint: 1,
    params: [
      ...SEQ_DEFAULT_STEPS.map((d, n) => p(`s${n + 1}`, `Step ${n + 1} pitch`, 0, 14, d, "note", { step: 1 })),
      p("tempo", "Clock", 60, 180, 112, "bpm"),
      p("length", "Length", 1, 8, 8, "count", { step: 1 }),
      p("run", "Run", 0, 1, 1, "bool", { step: 1 }),
    ],
    jacks: [i("clock", "Clock"), i("reset", "Reset"), o("cv", "CV"), o("gate", "Gate"), o("trig", "Trig"), o("eoc", "EOC")],
  },
  vco: {
    type: "vco",
    cat: "Source",
    blurb: "analog oscillator",
    title: "VCO",
    sub: "analog oscillator",
    width: 200,
    tint: 2,
    params: [
      p("frequency", "Frequency", 27.5, 880, 110, "hz", { scale: "log", cv: { jack: "voct", apply: (b, cv) => b * Math.pow(2, cv / V) } }),
      p("fine", "Fine", -100, 100, 0, "cent"),
      p("fm", "FM", 0, 1, 0.15, "pct"),
      p("pw", "PW", 0.05, 0.95, 0.5, "pct", { cv: { jack: "pwm", apply: (b, cv) => b + cv * 0.4 } }),
    ],
    jacks: [
      i("voct", "V/Oct", true),
      i("fm", "FM", true),
      i("pwm", "PWM", true),
      o("sin", "Sin", false, true),
      o("tri", "Tri", false, true),
      o("saw", "Saw", false, true),
      o("sqr", "Sqr", false, true),
    ],
  },
  vcf: {
    type: "vcf",
    cat: "Shape",
    blurb: "state variable filter",
    title: "VCF",
    sub: "state variable filter",
    width: 220,
    tint: 3,
    params: [
      p("cutoff", "Cutoff", 60, 12000, 1100, "hz", {
        scale: "log",
        cv: { jack: "cutoff", apply: (b, cv, v) => b * Math.pow(2, (cv * (v.cvamt! * 0.4)) / V) },
      }),
      p("reso", "Reso", 0.5, 22, 6, "ratio", { cv: { jack: "reso", apply: (b, cv) => b + cv * 5 } }),
      p("drive", "Drive", 0, 2, 1, "pct"),
      p("cvamt", "CV Amt", 0, 1, 0.5, "pct"),
    ],
    jacks: [
      i("in", "In", true),
      i("cutoff", "Cutoff", true),
      i("reso", "Reso", true),
      o("lp", "LP", false, true),
      o("bp", "BP", false, true),
      o("hp", "HP", false, true),
    ],
  },
  env: {
    type: "env",
    cat: "Modulate",
    blurb: "adsr envelope",
    title: "ENV",
    sub: "adsr envelope",
    width: 180,
    tint: 4,
    params: [
      p("attack", "A", 0.002, 1, 0.03, "sec", { scale: "log" }),
      p("decay", "D", 0.02, 1.5, 0.45, "sec", { scale: "log" }),
      p("sustain", "S", 0, 1, 0.75, "pct"),
      p("release", "R", 0.02, 2, 0.35, "sec", { scale: "log" }),
    ],
    jacks: [i("gate", "Gate", true), i("retrig", "Retrig", true), o("env", "Env", false, true), o("inv", "Inv", false, true)],
  },
  vca: {
    type: "vca",
    cat: "Shape",
    blurb: "linear / exp",
    title: "VCA",
    sub: "linear / exp",
    width: 120,
    tint: 5,
    params: [p("level", "Level", 0, 1, 0, "pct", { cv: { jack: "cv", apply: (b, cv, v) => b + cv * 0.5 * v.cv! } }), p("cv", "CV", 0, 1, 0.9, "pct")],
    jacks: [i("cv", "CV", true), i("in", "In", true), o("out", "Out", false, true)],
  },
  echo: {
    type: "echo",
    cat: "Time",
    blurb: "tape delay",
    title: "ECHO",
    sub: "tape delay",
    width: 200,
    tint: 6,
    params: [
      p("time", "Time", 0.02, 1, 0.27, "sec", { scale: "log", cv: { jack: "time", apply: (b, cv) => b + cv * 0.25 } }),
      p("feedback", "Feedback", 0, 0.92, 0.38, "pct"),
      p("mix", "Mix", 0, 1, 0.32, "pct"),
    ],
    jacks: [i("in", "In"), i("time", "Time"), o("outl", "Out L"), o("outr", "Out R")],
  },
  out: {
    type: "out",
    cat: "Mix",
    blurb: "stereo output",
    title: "OUT",
    sub: "stereo output",
    width: 120,
    tint: 1,
    params: [p("volume", "Volume", 0, 1, 0.6, "pct")],
    jacks: [i("l", "L"), i("r", "R"), o("phones", "Phones")],
  },
  clock: {
    type: "clock",
    cat: "Time",
    blurb: "master clock",
    title: "CLOCK",
    sub: "master clock",
    width: 160,
    tint: 2,
    params: [
      p("tempo", "Tempo", 40, 240, 120, "bpm", { step: 1, global: "tempo" }),
      p("run", "Run", 0, 1, 1, "bool", { step: 1, global: "clockRun" }),
    ],
    jacks: [i("run", "Run"), i("reset", "Reset"), o("x1", "×1"), o("x2", "×2"), o("d2", "÷2"), o("d4", "÷4")],
  },
  midicv: {
    type: "midicv",
    cat: "Play",
    blurb: "keyboard to voltage",
    title: "MIDI·CV",
    sub: "keyboard to voltage",
    width: 220,
    tint: 3,
    params: [
      p("voices", "Voices", 1, 8, 1, "count", { step: 1 }),
      p("glide", "Glide", 0, 1, 0, "sec"),
      p("bend", "Bend", 0, 12, 2, "semi", { step: 1 }),
      // the two controller numbers behind the CC A and CC B jacks: not on a knob, chosen from the jack's menu
      p("cca", "CC A number", 0, 127, 74, "count", { step: 1 }),
      p("ccb", "CC B number", 0, 127, 71, "count", { step: 1 }),
    ],
    jacks: [
      o("voct", "V/Oct", true),
      o("gate", "Gate", true),
      o("vel", "Vel", true),
      o("trig", "Trig", true),
      o("bend", "Bend"),
      o("mod", "Mod"),
      o("cca", "CC A"),
      o("ccb", "CC B"),
    ],
  },
  lfo: {
    type: "lfo",
    cat: "Modulate",
    blurb: "low frequency osc",
    title: "LFO",
    sub: "low frequency osc",
    width: 180,
    tint: 4,
    params: [
      p("rate", "Rate", 0.05, 40, 2, "hz", { scale: "log", cv: { jack: "rate", apply: (b, cv) => b * Math.pow(2, cv / V) } }),
      p("level", "Level", 0, 1, 0.8, "pct"),
      p("phase", "Phase", 0, 360, 0, "deg"),
      p("sync", "Free / Sync", 0, 1, 0, "bool", { step: 1 }),
    ],
    jacks: [i("rate", "Rate"), i("reset", "Reset"), i("clock", "Clock"), o("sin", "Sin"), o("tri", "Tri"), o("saw", "Saw"), o("sqr", "Sqr")],
  },
  noise: {
    type: "noise",
    cat: "Source",
    blurb: "white / pink",
    title: "NOISE",
    sub: "white / pink",
    width: 120,
    tint: 5,
    params: [p("level", "Level", 0, 1, 0.5, "pct"), p("colour", "Colour", 0, 1, 0.3, "pct")],
    jacks: [o("white", "White"), o("pink", "Pink")],
  },
  mixer: {
    type: "mixer",
    cat: "Mix",
    blurb: "four channel",
    title: "MIXER",
    sub: "four channel",
    width: 260,
    tint: 6,
    params: [
      p("ch1", "Level 1", 0, 1, 0.7, "pct"),
      p("ch2", "Level 2", 0, 1, 0.7, "pct"),
      p("ch3", "Level 3", 0, 1, 0.7, "pct"),
      p("ch4", "Level 4", 0, 1, 0.7, "pct"),
      p("master", "Master", 0, 1, 0.8, "pct"),
    ],
    jacks: [i("in1", "In 1"), i("in2", "In 2"), i("in3", "In 3"), i("in4", "In 4"), o("mix", "Mix"), o("inv", "Inv")],
  },
  scope: {
    type: "scope",
    cat: "View",
    blurb: "dual trace",
    title: "SCOPE",
    sub: "dual trace",
    width: 300,
    tint: 1,
    params: [
      p("time", "Time", 1, 200, 20, "ms", { scale: "log" }),
      p("scalea", "Scale A", 0.2, 5, 1, "ratio", { scale: "log" }),
      p("scaleb", "Scale B", 0.2, 5, 1, "ratio", { scale: "log" }),
      p("trig", "Trig", -1, 1, 0, "volt"),
    ],
    jacks: [i("ina", "In A"), i("inb", "In B"), i("trig", "Trig"), o("thrua", "Thru A"), o("thrub", "Thru B")],
  },
};

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** the values a module keeps in the patch: every knob except the ones that belong to the global clock (those live in `settings`) */
export function defaultValues(type: ModuleType): Record<string, number> {
  return Object.fromEntries(SPECS[type].params.filter((d) => !d.global).map((d) => [d.id, d.default]));
}

/** Display text for a knob value; the same strings feed aria, titles and the readouts. */
export function formatValue(def: ParamDef, v: number): string {
  switch (def.unit) {
    case "hz":
      return v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`;
    case "pct":
      return `${Math.round(v * 100)}%`;
    case "sec":
      return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
    case "ms":
      return v < 10 ? `${v.toFixed(1)} ms` : `${Math.round(v)} ms`;
    case "cent":
      return `${Math.round(v)} cent`;
    case "bpm":
      return `${Math.round(v)} BPM`;
    case "count":
      return `${Math.round(v)}`;
    case "ratio":
      return v.toFixed(1);
    case "bool":
      return v >= 0.5 ? "on" : "off";
    case "volt":
      return `${(v / V).toFixed(1)} V`;
    case "deg":
      return `${Math.round(v)}°`;
    case "semi":
      return `±${Math.round(v)} st`;
    case "note": {
      const semi = SEQ_SCALE[Math.round(v)] ?? 0;
      return `${NOTE_NAMES[semi % 12]}${3 + Math.floor(semi / 12)}`;
    }
  }
}

/** The `Param.unit` text of a knob's unit, for the params the engine builds; the app's own readouts (`formatValue`) cover every unit, including the ones with no text here. */
export const PARAM_UNIT: Partial<Record<Unit, string>> = {
  hz: "Hz",
  sec: "s",
  ms: "ms",
  pct: "normalized",
  cent: "cent",
  bpm: "bpm",
  deg: "°",
  semi: "st",
};
