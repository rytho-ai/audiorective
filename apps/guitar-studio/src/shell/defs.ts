/** Static design data: the ten pedals, the amp, the input section. Ranges and units are documented in SHELL.md. */

export type PedalType = "compressor" | "overdrive" | "fuzz" | "chorus" | "echo" | "reverb" | "tremolo" | "autowah" | "vibrato" | "bitcrusher";
export type KnobTarget = string; // a pedal id, "amp" or "input"

export interface KnobSpec {
  /** Stable key used in events and `setKnob` (lower-case). */
  name: string;
  /** Printed legend on the gear. */
  legend: string;
  /** Display label used in the editor readout. */
  label: string;
  unit: string;
  min: number;
  max: number;
  /** Default position, 0..1. */
  def: number;
  digits: number;
  /** Shown as "off" when the knob sits at its minimum (noise gate). */
  offAtMin?: boolean;
}

export interface PedalDef {
  type: PedalType;
  label: string;
  en: string;
  color: string;
  ink: string;
  knobStyle: "blk" | "cream" | "chrome";
  /** The printed name's own typeface (CSS font declaration, sized from the pedal width). */
  type_css: string;
  knobs: KnobSpec[];
  about: string;
}

const k = (name: string, legend: string, label: string, unit: string, min: number, max: number, def: number, digits = 1): KnobSpec => ({
  name,
  legend,
  label,
  unit,
  min,
  max,
  def,
  digits,
});

export const PEDALS: Record<PedalType, PedalDef> = {
  compressor: {
    type: "compressor",
    label: "Compressor",
    en: "COMPRESSOR",
    color: "#2b5a8c",
    ink: "#f4ecda",
    knobStyle: "blk",
    type_css: "font: 800 calc(var(--w) * .145) Archivo; font-stretch: 68%; letter-spacing: .05em",
    knobs: [k("sustain", "SUSTAIN", "Threshold", "", 0, 10, 0.55), k("level", "LEVEL", "Makeup", "dB", 0, 12, 0.45)],
    about: "Even out strums and sustain notes.",
  },
  overdrive: {
    type: "overdrive",
    label: "Drive",
    en: "Overdrive",
    color: "#d9a326",
    ink: "#221a0c",
    knobStyle: "cream",
    type_css: "font: italic 900 calc(var(--w) * .15) Archivo; font-stretch: 112%; letter-spacing: -.01em",
    knobs: [k("drive", "DRIVE", "Gain", "", 0, 10, 0.55), k("tone", "TONE", "Tone", "", 0, 10, 0.5), k("level", "LEVEL", "Level", "", 0, 10, 0.6)],
    about: "Soft clipping for a gentle push into the amp.",
  },
  fuzz: {
    type: "fuzz",
    label: "Fuzz",
    en: "FUZZ",
    color: "#7b2f5e",
    ink: "#f6d9b8",
    knobStyle: "blk",
    type_css: "font: 400 calc(var(--w) * .25) Bungee; letter-spacing: .02em",
    knobs: [k("fuzz", "FUZZ", "Grit", "", 0, 10, 0.6), k("volume", "VOLUME", "Level", "", 0, 10, 0.5)],
    about: "Hard clipping for a rough, square sound.",
  },
  chorus: {
    type: "chorus",
    label: "Chorus",
    en: "CHORUS",
    color: "#86c2b6",
    ink: "#14302c",
    knobStyle: "chrome",
    type_css: "font: 700 calc(var(--w) * .1) Syncopate; letter-spacing: .14em",
    knobs: [
      k("rate", "RATE", "Rate", "Hz", 0.1, 4.1, 0.35, 2),
      k("depth", "DEPTH", "Depth", "ms", 0, 6, 0.5),
      k("mix", "MIX", "Mix", "%", 0, 100, 0.5, 0),
    ],
    about: "A detuned copy adds width and shimmer.",
  },
  echo: {
    type: "echo",
    label: "Delay",
    en: "Echo",
    color: "#3d3a7a",
    ink: "#efe4c8",
    knobStyle: "cream",
    type_css: "font: italic 600 calc(var(--w) * .24) Fraunces; letter-spacing: -.01em",
    knobs: [
      k("time", "TIME", "Time", "ms", 60, 800, 0.45, 0),
      k("repeats", "REPEATS", "Feedback", "%", 0, 85, 0.4, 0),
      k("mix", "MIX", "Mix", "%", 0, 100, 0.35, 0),
    ],
    about: "Time sets echo spacing. Feedback sets repeats.",
  },
  reverb: {
    type: "reverb",
    label: "Reverb",
    en: "REVERB",
    color: "#c9cdd2",
    ink: "#23272c",
    knobStyle: "blk",
    type_css: "font: 300 calc(var(--w) * .115) 'Josefin Sans'; letter-spacing: .34em; margin-right: -.34em",
    knobs: [k("decay", "DECAY", "Length", "s", 0.4, 4, 0.5, 2), k("mix", "MIX", "Mix", "%", 0, 100, 0.3, 0)],
    about: "Longer reverb creates a larger space.",
  },
  tremolo: {
    type: "tremolo",
    label: "Tremolo",
    en: "Tremolo",
    color: "#a8382d",
    ink: "#f6e7cf",
    knobStyle: "cream",
    type_css: "font: italic 700 calc(var(--w) * .2) 'Bodoni Moda'",
    knobs: [k("speed", "SPEED", "Rate", "Hz", 1, 12, 0.5), k("depth", "DEPTH", "Depth", "%", 0, 100, 0.5, 0)],
    about: "A regular pulse in volume, like a vintage amp.",
  },
  autowah: {
    type: "autowah",
    label: "Auto Wah",
    en: "Auto Wah",
    color: "#a6bd3f",
    ink: "#1d2a08",
    knobStyle: "blk",
    type_css: "font: 400 calc(var(--w) * .135) Shrikhand; letter-spacing: .01em",
    knobs: [
      k("sens", "SENS", "Sense", "", 0, 10, 0.55),
      k("range", "RANGE", "Range", "oct", 1, 5, 0.5),
      k("release", "RELEASE", "Release", "s", 0.05, 1, 0.26, 2),
    ],
    about: "Play harder to sweep the filter up. It falls back as the note fades.",
  },
  vibrato: {
    type: "vibrato",
    label: "Vibrato",
    en: "Vibrato",
    color: "#e68fa6",
    ink: "#4a1630",
    knobStyle: "blk",
    type_css: "font: 400 calc(var(--w) * .21) Pacifico; letter-spacing: 0",
    knobs: [k("rate", "RATE", "Rate", "Hz", 1, 10, 0.45, 1), k("depth", "DEPTH", "Depth", "¢", 0, 100, 0.3, 0)],
    about: "Pitch moves up and down. Depth is in cents.",
  },
  bitcrusher: {
    type: "bitcrusher",
    label: "Bitcrusher",
    en: "BIT CRUSH",
    color: "#22262e",
    ink: "#7ff0b4",
    knobStyle: "chrome",
    type_css: "font: 700 calc(var(--w) * .105) Silkscreen; letter-spacing: .02em",
    knobs: [
      k("bits", "BITS", "Bits", "bit", 1, 16, 0.4667, 0),
      k("down", "DOWN", "Rate", "×", 1, 24, 0.13, 1),
      k("mix", "MIX", "Mix", "%", 0, 100, 0.7, 0),
    ],
    about: "Lower resolution and sample rate for a gritty sound.",
  },
};

export const PEDAL_TYPES = Object.keys(PEDALS) as PedalType[];

export const AMP = {
  label: "Stereo amp",
  knobs: [
    k("gain", "GAIN", "Gain", "", 0, 10, 0.45),
    k("bass", "BASS", "Bass", "dB", -12, 12, 0.5),
    k("middle", "MIDDLE", "Mid", "dB", -10, 10, 0.55),
    k("treble", "TREBLE", "Treble", "dB", -10, 10, 0.55),
    k("master", "MASTER", "Level", "", 0, 10, 0.6),
  ],
};

export const INPUT_KNOBS: KnobSpec[] = [
  k("gain", "GAIN", "Input gain", "dB", -12, 24, 12 / 36),
  { ...k("gate", "GATE", "Gate", "dBFS", -90, -30, 0, 0), offAtMin: true },
];

/** The cab's two cone centres on the grille (0..1), and how far the mic reads "edge". */
export const CONES: [number, number][] = [
  [0.27, 0.5],
  [0.73, 0.5],
];
export const MIC_EDGE = 0.45;

export const knobValue = (s: KnobSpec, norm: number): number => s.min + norm * (s.max - s.min);
export const knobNorm = (s: KnobSpec, value: number): number => Math.max(0, Math.min(1, (value - s.min) / (s.max - s.min)));
export const formatKnob = (s: KnobSpec, norm: number): string => {
  if (s.offAtMin && norm <= 0) return "off";
  const v = knobValue(s, norm);
  const num = (s.min < 0 && v > 0 ? "+" : "") + v.toFixed(s.digits);
  return s.unit ? `${num} ${s.unit}` : num;
};

/** 0 at a cone centre .. 1 at the grille edge (the mockup's `micTone`). */
export function micPosition(x: number, y: number): number {
  const d = Math.min(...CONES.map(([cx, cy]) => Math.hypot((x - cx) * 1.6, y - cy)));
  return Math.min(1, d / MIC_EDGE);
}
