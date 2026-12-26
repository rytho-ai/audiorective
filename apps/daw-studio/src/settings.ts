/**
 * The settings store: the single source of truth for every preference of the studio.
 * Settings live in this browser's localStorage (one JSON entry, every access wrapped in try/catch) and never in the
 * song file. Each one is a cell, so a change takes effect immediately wherever it is read; other places that show the
 * same value (the record popover, the snap pill, the follow button) alias these cells instead of keeping a copy.
 */
import { catalog, defaultAnalyzerId } from "@audiorective/analysis";
import { cell, effect, untracked, type Cell } from "@audiorective/core";

export type Language = "zh-Hant" | "en";
export type ThemeChoice = "midnight" | "slate" | "canvas" | "orchid" | "gold" | "system";
export type ReduceMotion = "system" | "on" | "off";
export type VelocityCurve = "linear" | "soft" | "hard";
export type InputSource = "mic" | "test";
/** "jump": a learned CC sets the control at once; "pickup": it takes over only after the hardware value passes the control's current value. */
export type MidiPickup = "jump" | "pickup";

/** One MIDI Learn binding: a hardware CC drives a control. `key` names the control (see midi/targets.ts). */
export interface MidiBinding {
  cc: number;
  /** Zero-based MIDI channel the CC arrived on. */
  channel: number;
  key: string;
  label: string;
}

const KEY = "studio-settings-v1";
const OLD_LATENCY_KEY = "studio-record-latency-ms";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num =
  (lo: number, hi: number) =>
  (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : undefined;
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const oneOf =
  <T extends string>(...allowed: T[]) =>
  (v: unknown): T | undefined =>
    allowed.includes(v as T) ? (v as T) : undefined;
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const stringList = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : undefined);
const bindings = (v: unknown): MidiBinding[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  return v.filter(
    (b): b is MidiBinding =>
      !!b && typeof b.cc === "number" && typeof b.channel === "number" && typeof b.key === "string" && typeof b.label === "string",
  );
};

/** Default values and validators. A stored value that fails its validator falls back to the default. */
const SCHEMA = {
  // 一般
  language: ["en" as Language, oneOf<Language>("zh-Hant", "en")],
  theme: ["midnight" as ThemeChoice, oneOf<ThemeChoice>("midnight", "slate", "canvas", "orchid", "gold", "system")],
  reduceMotion: ["system" as ReduceMotion, oneOf<ReduceMotion>("system", "on", "off")],
  // 音訊
  audioOutputId: ["", str],
  // 錄音
  recordLatencyMs: [0, num(0, 500)],
  countInBars: [1, num(0, 4)],
  keepLoopTakes: [true, bool],
  defaultInput: ["mic" as InputSource, oneOf<InputSource>("mic", "test")],
  // MIDI
  midiAllowed: [false, bool],
  midiDisabledPorts: [[] as string[], stringList],
  /** 0 = every channel, 1-16 = only that channel. */
  midiChannel: [0, num(0, 16)],
  /** "follow" = the selected track, else a fixed track id. */
  midiRoute: ["follow", str],
  velocityCurve: ["linear" as VelocityCurve, oneOf<VelocityCurve>("linear", "soft", "hard")],
  midiBindings: [[] as MidiBinding[], bindings],
  midiPickup: ["pickup" as MidiPickup, oneOf<MidiPickup>("jump", "pickup")],
  // 節拍器
  metronomeVolume: [1, num(0, 1)],
  metronomeAccent: [true, bool],
  metronomeOnlyRecording: [false, bool],
  // 編輯
  defaultSnap: [1, num(0, 4)],
  followPlayhead: [true, bool],
  defaultRowHeight: [52, num(36, 320)],
  /** Height of the lower dock panel in px set by dragging its handle; 0 = each tab's own default. */
  dockHeight: [0, num(0, 1600)],
  /** Whether the modulator strip under the device row is open. */
  modStripOpen: [true, bool],
  confirmDelete: [false, bool],
  // 檔案
  autosaveOn: [true, bool],
  /** Seconds after the last change before the song is autosaved. */
  autosaveSeconds: [0.3, num(0.3, 600)],
  // 匯出
  exportBitDepth: [24, num(16, 32)],
  /** 0 = the audio device's rate. */
  exportSampleRate: [0, num(0, 192000)],
  exportTailSeconds: [2, num(0, 30)],
  // 節拍分析
  /** The beats analyzer of Analyze beats: a `catalog("beats")` id. */
  analysisModel: [
    defaultAnalyzerId("beats"),
    (v: unknown) => catalog("beats").find((info) => info.commercialUse && !info.copyleft && info.id === v)?.id,
  ],
  /** The model file of that analyzer (the default path means: the copy beside the app for the small model, its pinned download otherwise). Beat This! ONNX model of Analyze beats: a URL relative to the page (the model that ships beside the app) or any URL the page can fetch. */
  analysisModelUrl: ["models/beat_this_small0.onnx", str],
  /** The salience a peak needs to count as a transient marker in the Waveform tab (DDC): lower finds more, fainter hits. */
  onsetThreshold: [0.2, num(0.05, 0.9)],
  /** Draw the transient markers over the waveform once they have been found. */
  showOnsets: [true, bool],
  /** Draw the chord lane over the waveform once the chords have been found. */
  showChords: [true, bool],
  // 外部 agent（MCP）
  /** Let an external agent (Claude Code, Codex) drive the open song through the local relay. Off until the person turns it on. */
  mcpEnabled: [false, bool],
  /** Port of the relay on 127.0.0.1 (`node packages/mcp/dist/cli.js --port <n>`). */
  mcpPort: [7777, num(1024, 65535)],
} as const;

type Schema = typeof SCHEMA;
export type Settings = { [K in keyof Schema]: Cell<NonNullable<ReturnType<Schema[K][1]>>> } & {
  /** Put every setting back to its default. */
  reset(): void;
};

function readStored(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
  } catch {
    /* storage disabled or corrupt: defaults */
  }
  const out: Record<string, unknown> = {};
  try {
    // the record latency used to live under its own key
    const old = localStorage.getItem(OLD_LATENCY_KEY);
    if (old !== null && Number.isFinite(Number(old))) out.recordLatencyMs = Number(old);
  } catch {
    /* ignore */
  }
  return out;
}

function build(): Settings {
  const stored = readStored();
  // Older builds persisted the Chinese default even when no language was selected.
  if (!stored.languageVersion) delete stored.language;
  const cells: Record<string, Cell<unknown>> = {};
  for (const [name, [def, validate]] of Object.entries(SCHEMA) as Array<[string, readonly [unknown, (v: unknown) => unknown]]>) {
    const v = validate(stored[name]);
    cells[name] = cell(v === undefined ? def : v) as Cell<unknown>;
  }
  const settings = cells as unknown as Settings;
  settings.reset = () => {
    for (const [name, [def]] of Object.entries(SCHEMA)) cells[name]!.value = Array.isArray(def) ? [...def] : def;
  };
  effect(() => {
    const out: Record<string, unknown> = { languageVersion: 1 };
    for (const name of Object.keys(SCHEMA)) out[name] = cells[name]!.value;
    untracked(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(out));
      } catch {
        /* keep the session value */
      }
    });
  });
  return settings;
}

export const settings: Settings = build();

/** The view of `document` that reflects the language and motion settings. Call once at boot. */
export function installSettingsEffects(): () => void {
  const root = document.documentElement;
  const stopLang = effect(() => {
    root.lang = settings.language.value;
  });
  const stopMotion = effect(() => {
    const m = settings.reduceMotion.value;
    if (m === "on") root.dataset.motion = "reduce";
    else if (m === "off") root.dataset.motion = "full";
    else delete root.dataset.motion;
  });
  return () => {
    stopLang();
    stopMotion();
  };
}

/** Clamp helpers used by editors of numeric settings. */
export const clampSetting = clamp;
