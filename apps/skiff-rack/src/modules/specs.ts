/**
 * What the app knows of each module type. The knobs (range, default, scale, step, label) and the jacks (label, direction) are declared
 * once, with `defineModule` in `engine/defs.ts`; this file reads them from the types' `describe()` and adds what only the panel and the
 * patch need: the width and tint of the panel, each knob's display unit, how a cable moves a knob (the ring), and the ids MIDI·CV keeps from before the library's `MidiToCv`.
 * The processor, the panel (ui/panels.ts) and the patch refer to the same ids.
 */
import { createCatalog, type ModuleDescription, type ModulePath, type ModuleType as DefinedModule } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { Clock, Echo, Env, Lfo, Mixer, Noise, Out, Scope, Seq, Vca, Vcf, Vco } from "../engine/defs";
import { V } from "../engine/signal";
import { t } from "../i18n";

export type Unit = "hz" | "pct" | "sec" | "cent" | "count" | "bpm" | "ratio" | "note" | "ms" | "bool" | "volt" | "deg" | "semi";
export interface ParamDef {
  id: string;
  label: string;
  min: number;
  max: number;
  default: number;
  /** how the knob travels (core `ParamScale`): `"log"` for frequencies and times, default `"linear"`; `toNormalized` and `fromNormalized` read it */
  scale?: "linear" | "log";
  step?: number;
  /** how the readouts print the value (`formatValue`) */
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
  /** the jack carries one signal per voice (`voices: true` in the definition; an input that folds its voices is not one): an input reads channel v for voice v, an output has as many channels as the module has voices */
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
  /** which input jack reaches which output jack and whether the route holds a delay (the feedback rule reads them) */
  paths: ModulePath[];
}
/** the panel facts of a module type: everything in `ModuleSpec` that `defineModule` does not hold */
type PanelSpec = Omit<ModuleSpec, "title" | "params" | "jacks" | "paths">;

export const SEQ_SCALE = [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19, 20, 22, 24];

/** what the app adds to a knob: its display unit, whether it belongs to the global clock, and how a cable on a jack moves it */
type KnobExtra = Pick<ParamDef, "unit" | "global" | "cv">;
const k = (unit: Unit, extra: Partial<KnobExtra> = {}): KnobExtra => ({ unit, ...extra });
const KNOBS: Record<ModuleType, Record<string, KnobExtra>> = {
  seq: {
    s1: k("note"),
    s2: k("note"),
    s3: k("note"),
    s4: k("note"),
    s5: k("note"),
    s6: k("note"),
    s7: k("note"),
    s8: k("note"),
    tempo: k("bpm"),
    length: k("count"),
    run: k("bool"),
  },
  vco: {
    frequency: k("hz", { cv: { jack: "voct", apply: (b, cv) => b * Math.pow(2, cv / V) } }),
    fine: k("cent"),
    fm: k("pct"),
    pw: k("pct", { cv: { jack: "pwm", apply: (b, cv) => b + cv * 0.4 } }),
  },
  vcf: {
    cutoff: k("hz", { cv: { jack: "cutoff", apply: (b, cv, v) => b * Math.pow(2, (cv * (v.cvamt! * 0.4)) / V) } }),
    reso: k("ratio", { cv: { jack: "reso", apply: (b, cv) => b + cv * 5 } }),
    drive: k("pct"),
    cvamt: k("pct"),
  },
  env: { attack: k("sec"), decay: k("sec"), sustain: k("pct"), release: k("sec") },
  vca: { level: k("pct", { cv: { jack: "cv", apply: (b, cv, v) => b + cv * 0.5 * v.cv! } }), cv: k("pct") },
  echo: { time: k("sec", { cv: { jack: "time", apply: (b, cv) => b + cv * 0.25 } }), feedback: k("pct"), mix: k("pct") },
  out: { volume: k("pct") },
  clock: { tempo: k("bpm", { global: "tempo" }), run: k("bool", { global: "clockRun" }) },
  midicv: { voices: k("count"), glide: k("sec"), bend: k("semi"), cca: k("count"), ccb: k("count") },
  lfo: {
    rate: k("hz", { cv: { jack: "rate", apply: (b, cv) => b * Math.pow(2, cv / V) } }),
    level: k("pct"),
    phase: k("deg"),
    sync: k("bool"),
  },
  noise: { level: k("pct"), colour: k("pct") },
  mixer: { ch1: k("pct"), ch2: k("pct"), ch3: k("pct"), ch4: k("pct"), master: k("pct") },
  scope: { time: k("ms"), scalea: k("ratio"), scaleb: k("ratio"), trig: k("volt") },
};

/** the outputs the design draws with its double ring: the four per-voice outputs of MIDI·CV */
const POLY_RING: Partial<Record<ModuleType, readonly string[]>> = { midicv: ["voct", "gate", "vel", "trig"] };

/** the library's `MidiToCv` under the ids the patch files use (a saved patch and the panel name `voct`, `vel`, `cca` and `ccb`) */
const MIDICV_IDS: Readonly<Record<string, string>> = { pitch: "voct", velocity: "vel", ccA: "cca", ccB: "ccb" };
const idOf = (type: ModuleType, id: string) => (type === "midicv" ? (MIDICV_IDS[id] ?? id) : id);
const LIBRARY_IDS: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(MIDICV_IDS).map(([library, app]) => [app, library]));
/** the id the library (the rack, its tools and its catalog) uses for one of the app's jack or knob ids: only MIDI·CV's differ */
export const libraryId = (type: ModuleType, id: string) => (type === "midicv" ? (LIBRARY_IDS[id] ?? id) : id);
/** the name the library gives a module type (the patch files call MIDI·CV `midicv`, the library's module is `midi-to-cv`) and back */
export const libraryType = (type: ModuleType): string => (type === "midicv" ? "midi-to-cv" : type);
export const appType = (type: string): ModuleType => (type === "midi-to-cv" ? "midicv" : (type as ModuleType));
/** the app's id for a library jack or knob id */
export const appId = idOf;

export const TYPES: Record<ModuleType, DefinedModule> = {
  seq: Seq,
  vco: Vco,
  vcf: Vcf,
  env: Env,
  vca: Vca,
  echo: Echo,
  out: Out,
  clock: Clock,
  midicv: MidiToCv,
  lfo: Lfo,
  noise: Noise,
  mixer: Mixer,
  scope: Scope,
};

/** every type's description, for the checks that need no engine (a cable's loop rule over a saved patch): the rack's `checkCable` and `checkPatch` read it */
export const DESCRIBED = createCatalog(Object.values(TYPES));

/** the knobs of a type, as the panel and the patch know them: the definition's range and label with the app's extras */
function paramsOf(type: ModuleType, d: ModuleDescription): ParamDef[] {
  const list = Object.entries(d.params).map(([key, p]) => {
    const id = idOf(type, key);
    return {
      id,
      label: p.label,
      min: p.min!,
      max: p.max!,
      default: p.default as number,
      ...(p.scale === "log" ? { scale: "log" as const } : {}),
      ...(p.step !== undefined ? { step: p.step } : {}),
      ...KNOBS[type][id]!,
    };
  });
  // the Voices knob is the rack's own: it sets how many voices are live (`MidiToCv` has the voices it was built with)
  if (type === "midicv") list.unshift({ id: "voices", label: "Voices", min: 1, max: 8, default: 1, step: 1, ...KNOBS.midicv.voices! });
  return list;
}
/** the jacks of a type in definition order, with the ids of the patch; a voices input that folds its voices (`copy: false`) is a plain input to the patch */
function jacksOf(type: ModuleType, d: ModuleDescription): JackDef[] {
  return Object.entries(d.jacks).map(([key, j]) => {
    const id = idOf(type, key);
    const voices = j.voices === true && j.copy !== false;
    return { id, label: j.label, dir: j.direction, ...(POLY_RING[type]?.includes(id) ? { poly: true } : {}), ...(voices ? { voices: true } : {}) };
  });
}

const PANELS: Record<ModuleType, PanelSpec> = {
  seq: { type: "seq", cat: "Time", blurb: "eight step sequencer", sub: "eight step sequencer", width: 320, tint: 1 },
  vco: { type: "vco", cat: "Source", blurb: "analog oscillator", sub: "analog oscillator", width: 200, tint: 2 },
  vcf: { type: "vcf", cat: "Shape", blurb: "state variable filter", sub: "state variable filter", width: 220, tint: 3 },
  env: { type: "env", cat: "Modulate", blurb: "adsr envelope", sub: "adsr envelope", width: 180, tint: 4 },
  vca: { type: "vca", cat: "Shape", blurb: "linear / exp", sub: "linear / exp", width: 120, tint: 5 },
  echo: { type: "echo", cat: "Time", blurb: "tape delay", sub: "tape delay", width: 200, tint: 6 },
  out: { type: "out", cat: "Mix", blurb: "stereo output", sub: "stereo output", width: 120, tint: 1 },
  clock: { type: "clock", cat: "Time", blurb: "master clock", sub: "master clock", width: 160, tint: 2 },
  midicv: { type: "midicv", cat: "Play", blurb: "keyboard to voltage", sub: "keyboard to voltage", width: 220, tint: 3 },
  lfo: { type: "lfo", cat: "Modulate", blurb: "low frequency osc", sub: "low frequency osc", width: 180, tint: 4 },
  noise: { type: "noise", cat: "Source", blurb: "white / pink", sub: "white / pink", width: 120, tint: 5 },
  mixer: { type: "mixer", cat: "Mix", blurb: "four channel", sub: "four channel", width: 260, tint: 6 },
  scope: { type: "scope", cat: "View", blurb: "dual trace", sub: "dual trace", width: 300, tint: 1 },
};

export const SPECS = Object.fromEntries(
  (Object.keys(TYPES) as ModuleType[]).map((type) => {
    const d = TYPES[type].describe();
    const spec: ModuleSpec = {
      ...PANELS[type],
      // The panel shows the design's title; the library names its module "MIDI to CV".
      title: type === "midicv" ? "MIDI·CV" : d.title,
      params: paramsOf(type, d),
      jacks: jacksOf(type, d),
      paths: d.paths,
    };
    return [type, spec];
  }),
) as Record<ModuleType, ModuleSpec>;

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
      return v >= 0.5 ? t("value.on") : t("value.off");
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
