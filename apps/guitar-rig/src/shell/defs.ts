/** Static design data: the ten pedals, the amp, the input section. Ranges and units are documented in SHELL.md. */

export type PedalType = "compressor" | "overdrive" | "fuzz" | "chorus" | "echo" | "reverb" | "tremolo" | "autowah" | "vibrato" | "bitcrusher";
export type KnobTarget = string; // a pedal id, "amp" or "input"

export interface KnobSpec {
  /** Stable key used in events and `setKnob` (lower-case). */
  name: string;
  /** Printed legend on the gear. */
  legend: string;
  /** Chinese label used in the editor readout. */
  zh: string;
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
  zh: string;
  en: string;
  color: string;
  ink: string;
  knobStyle: "blk" | "cream" | "chrome";
  /** The printed name's own typeface (CSS font declaration, sized from the pedal width). */
  type_css: string;
  knobs: KnobSpec[];
  about: string;
}

const k = (name: string, legend: string, zh: string, unit: string, min: number, max: number, def: number, digits = 1): KnobSpec => ({
  name,
  legend,
  zh,
  unit,
  min,
  max,
  def,
  digits,
});

export const PEDALS: Record<PedalType, PedalDef> = {
  compressor: {
    type: "compressor",
    zh: "壓縮",
    en: "COMPRESSOR",
    color: "#2b5a8c",
    ink: "#f4ecda",
    knobStyle: "blk",
    type_css: "font: 800 calc(var(--w) * .145) Archivo; font-stretch: 68%; letter-spacing: .05em",
    knobs: [k("sustain", "SUSTAIN", "門檻", "", 0, 10, 0.55), k("level", "LEVEL", "補償", "dB", 0, 12, 0.45)],
    about: "把大小聲拉近，刷弦更整齊、延音更長。",
  },
  overdrive: {
    type: "overdrive",
    zh: "破音",
    en: "Overdrive",
    color: "#d9a326",
    ink: "#221a0c",
    knobStyle: "cream",
    type_css: "font: italic 900 calc(var(--w) * .15) Archivo; font-stretch: 112%; letter-spacing: -.01em",
    knobs: [k("drive", "DRIVE", "增益", "", 0, 10, 0.55), k("tone", "TONE", "音色", "", 0, 10, 0.5), k("level", "LEVEL", "音量", "", 0, 10, 0.6)],
    about: "溫和的削峰破音，推音箱或單獨用都可以。",
  },
  fuzz: {
    type: "fuzz",
    zh: "法茲",
    en: "FUZZ",
    color: "#7b2f5e",
    ink: "#f6d9b8",
    knobStyle: "blk",
    type_css: "font: 400 calc(var(--w) * .25) Bungee; letter-spacing: .02em",
    knobs: [k("fuzz", "FUZZ", "毛邊", "", 0, 10, 0.6), k("volume", "VOLUME", "音量", "", 0, 10, 0.5)],
    about: "硬削成方波的毛茸茸破音，最粗最髒。",
  },
  chorus: {
    type: "chorus",
    zh: "合唱",
    en: "CHORUS",
    color: "#86c2b6",
    ink: "#14302c",
    knobStyle: "chrome",
    type_css: "font: 700 calc(var(--w) * .1) Syncopate; letter-spacing: .14em",
    knobs: [
      k("rate", "RATE", "速度", "Hz", 0.1, 4.1, 0.35, 2),
      k("depth", "DEPTH", "深度", "ms", 0, 6, 0.5),
      k("mix", "MIX", "混合", "%", 0, 100, 0.5, 0),
    ],
    about: "疊一個微微走音的副本，聲音變寬、變亮。",
  },
  echo: {
    type: "echo",
    zh: "延遲",
    en: "Echo",
    color: "#3d3a7a",
    ink: "#efe4c8",
    knobStyle: "cream",
    type_css: "font: italic 600 calc(var(--w) * .24) Fraunces; letter-spacing: -.01em",
    knobs: [
      k("time", "TIME", "時間", "ms", 60, 800, 0.45, 0),
      k("repeats", "REPEATS", "回授", "%", 0, 85, 0.4, 0),
      k("mix", "MIX", "混合", "%", 0, 100, 0.35, 0),
    ],
    about: "回音：時間決定間隔，回授決定回幾次。",
  },
  reverb: {
    type: "reverb",
    zh: "殘響",
    en: "REVERB",
    color: "#c9cdd2",
    ink: "#23272c",
    knobStyle: "blk",
    type_css: "font: 300 calc(var(--w) * .115) 'Josefin Sans'; letter-spacing: .34em; margin-right: -.34em",
    knobs: [k("decay", "DECAY", "長度", "s", 0.4, 4, 0.5, 2), k("mix", "MIX", "混合", "%", 0, 100, 0.3, 0)],
    about: "把聲音放進一個房間，長度越長房間越大。",
  },
  tremolo: {
    type: "tremolo",
    zh: "顫音",
    en: "Tremolo",
    color: "#a8382d",
    ink: "#f6e7cf",
    knobStyle: "cream",
    type_css: "font: italic 700 calc(var(--w) * .2) 'Bodoni Moda'",
    knobs: [k("speed", "SPEED", "速度", "Hz", 1, 12, 0.5), k("depth", "DEPTH", "深度", "%", 0, 100, 0.5, 0)],
    about: "音量規律地起伏，像老音箱的顫音電路。",
  },
  autowah: {
    type: "autowah",
    zh: "自動哇音",
    en: "Auto Wah",
    color: "#a6bd3f",
    ink: "#1d2a08",
    knobStyle: "blk",
    type_css: "font: 400 calc(var(--w) * .135) Shrikhand; letter-spacing: .01em",
    knobs: [
      k("sens", "SENS", "靈敏", "", 0, 10, 0.55),
      k("range", "RANGE", "範圍", "oct", 1, 5, 0.5),
      k("release", "RELEASE", "釋放", "s", 0.05, 1, 0.26, 2),
    ],
    about: "彈得越用力，濾波越往高處掃開；放鬆後慢慢收回，像腳踩哇音踏板。",
  },
  vibrato: {
    type: "vibrato",
    zh: "揉音",
    en: "Vibrato",
    color: "#e68fa6",
    ink: "#4a1630",
    knobStyle: "blk",
    type_css: "font: 400 calc(var(--w) * .21) Pacifico; letter-spacing: 0",
    knobs: [k("rate", "RATE", "速度", "Hz", 1, 10, 0.45, 1), k("depth", "DEPTH", "深度", "¢", 0, 100, 0.3, 0)],
    about: "音高規律地上下搖擺（深度以音分計），像手指揉弦。",
  },
  bitcrusher: {
    type: "bitcrusher",
    zh: "位元破碎",
    en: "BIT CRUSH",
    color: "#22262e",
    ink: "#7ff0b4",
    knobStyle: "chrome",
    type_css: "font: 700 calc(var(--w) * .105) Silkscreen; letter-spacing: .02em",
    knobs: [
      k("bits", "BITS", "位元", "bit", 1, 16, 0.4667, 0),
      k("down", "DOWN", "降頻", "×", 1, 24, 0.13, 1),
      k("mix", "MIX", "混合", "%", 0, 100, 0.7, 0),
    ],
    about: "砍掉音量的解析度和取樣率，變成老遊戲機的顆粒感。",
  },
};

export const PEDAL_TYPES = Object.keys(PEDALS) as PedalType[];

export const AMP = {
  zh: "雙聲道音箱",
  knobs: [
    k("gain", "GAIN", "增益", "", 0, 10, 0.45),
    k("bass", "BASS", "低", "dB", -12, 12, 0.5),
    k("middle", "MIDDLE", "中", "dB", -10, 10, 0.55),
    k("treble", "TREBLE", "高", "dB", -10, 10, 0.55),
    k("master", "MASTER", "音量", "", 0, 10, 0.6),
  ],
};

export const INPUT_KNOBS: KnobSpec[] = [
  k("gain", "GAIN", "輸入增益", "dB", -12, 24, 12 / 36),
  { ...k("gate", "GATE", "雜訊閘", "dBFS", -90, -30, 0, 0), offAtMin: true },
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
