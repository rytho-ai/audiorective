// Preset data (the whole rig as plain JSON, in the shell's knob units) and its browser storage. No audio here.
import { AMP, INPUT_KNOBS, PEDALS, PEDAL_TYPES, knobValue, type PedalType } from "../shell/defs";

export type SceneMap = Record<string, boolean>; // pedal id -> engaged
export interface PresetData {
  name: string;
  chain: PedalType[];
  pedals: Record<string, { on: boolean; knobs: Record<string, number> }>;
  amp: Record<string, number>;
  mic: { x: number; y: number };
  input: { gain: number; gate: number };
  /** Four slots; null = empty. A scene says which pedals are on. */
  scenes: (SceneMap | null)[];
  /** The scene last switched to, or null when the pedals were set by hand. */
  scene: number | null;
}
export interface PresetStore {
  version: 1;
  current: number;
  presets: PresetData[];
}
export interface Session {
  version: 1;
  index: number;
  rig: PresetData;
}

// Keep the original keys so existing Classic Rig presets and sessions survive the rename.
const STORE_KEY = "guitar-rig/v1/presets";
const SESSION_KEY = "guitar-rig/v1/session";

const defaults = (type: PedalType) => Object.fromEntries(PEDALS[type].knobs.map((k) => [k.name, knobValue(k, k.def)]));
const ampDefaults = () => Object.fromEntries(AMP.knobs.map((k) => [k.name, knobValue(k, k.def)]));

interface Make {
  name: string;
  chain: PedalType[];
  on?: PedalType[];
  knobs?: Partial<Record<PedalType, Record<string, number>>>;
  amp?: Record<string, number>;
  mic?: { x: number; y: number };
  scenes?: (PedalType[] | null)[];
}
function make(m: Make): PresetData {
  const on = new Set(m.on ?? m.chain);
  const pedals: PresetData["pedals"] = {};
  for (const t of PEDAL_TYPES) pedals[t] = { on: m.chain.includes(t) && on.has(t), knobs: { ...defaults(t), ...(m.knobs?.[t] ?? {}) } };
  const scenes = (m.scenes ?? [null, null, null, null]).map((s) => (s ? Object.fromEntries(m.chain.map((t) => [t, s.includes(t)])) : null));
  return {
    name: m.name,
    chain: m.chain,
    pedals,
    amp: { ...ampDefaults(), ...(m.amp ?? {}) },
    mic: m.mic ?? { x: 0.27, y: 0.5 },
    input: { gain: knobValue(INPUT_KNOBS[0]!, INPUT_KNOBS[0]!.def), gate: -90 },
    scenes: [...scenes, null, null, null, null].slice(0, 4),
    scene: null,
  };
}

/** What a first visit gets: three presets, the second and third with scenes. */
export function factoryPresets(): PresetData[] {
  return [
    make({
      name: "Clean",
      chain: ["compressor", "chorus", "echo", "reverb"],
      on: ["compressor", "chorus", "reverb"],
      amp: { gain: 2.5, master: 6 },
    }),
    make({
      name: "Blues",
      chain: ["compressor", "overdrive", "echo", "reverb"],
      on: ["compressor", "overdrive", "reverb"],
      knobs: { overdrive: { drive: 4, tone: 5.5, level: 6.5 }, echo: { time: 360, repeats: 28, mix: 24 } },
      amp: { gain: 4, middle: 3, master: 6 },
      mic: { x: 0.34, y: 0.5 },
      scenes: [
        ["compressor", "reverb"],
        ["compressor", "overdrive", "echo", "reverb"],
      ],
    }),
    make({
      name: "Lead",
      chain: ["compressor", "fuzz", "chorus", "echo", "reverb"],
      on: ["compressor", "fuzz", "echo", "reverb"],
      knobs: { fuzz: { fuzz: 7, volume: 4.5 }, echo: { time: 420, repeats: 42, mix: 32 } },
      amp: { gain: 6.5, treble: 2, master: 5.5 },
      scenes: [
        ["compressor", "chorus", "reverb"],
        ["compressor", "fuzz", "echo", "reverb"],
        ["compressor", "fuzz", "chorus", "echo", "reverb"],
      ],
    }),
  ];
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const valid = (p: unknown): p is PresetData => {
  const q = p as PresetData;
  return (
    !!q &&
    typeof q.name === "string" &&
    Array.isArray(q.chain) &&
    q.chain.every((t) => PEDAL_TYPES.includes(t)) &&
    !!q.pedals &&
    !!q.amp &&
    Array.isArray(q.scenes)
  );
};

export function loadStore(): PresetStore {
  const s = read<PresetStore>(STORE_KEY);
  if (s && s.version === 1 && Array.isArray(s.presets) && s.presets.length && s.presets.every(valid)) return s;
  return { version: 1, current: 0, presets: factoryPresets() };
}
export const saveStore = (s: PresetStore): boolean => write(STORE_KEY, s);
export function loadSession(): Session | null {
  const s = read<Session>(SESSION_KEY);
  return s && s.version === 1 && valid(s.rig) ? s : null;
}
export const saveSession = (s: Session): boolean => write(SESSION_KEY, s);
