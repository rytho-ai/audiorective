// Persisted settings. Every setting is a `cell` backed by one JSON object in localStorage ("dj-booth:settings"), written on change.
// `defineSetting` is the only way to add one: a feature calls it from its own file (use a key prefix such as "midi.map"), so adding a
// setting never edits this file. The cells below are the ones the engine and the shared shell read.
import { catalog, defaultAnalyzerId } from "@audiorective/analysis";
import { cell, type Cell } from "@audiorective/core";

const STORAGE_KEY = "dj-booth:settings";
let saved: Record<string, unknown> = {};
try {
  saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {};
} catch {
  saved = {};
}
let writeTimer = 0;
const flush = () => {
  window.clearTimeout(writeTimer);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    /* private mode or full: settings last for this tab only */
  }
};

// a change made just before a reload or tab close would miss the 120 ms debounce: write it when the page goes away
window.addEventListener("pagehide", flush);

/**
 * A persisted setting. `valid` rejects a stored value that no longer fits (a removed option): the default is used instead.
 * Call it once per key, at module level.
 */
export function defineSetting<T>(key: string, fallback: T, valid: (v: unknown) => boolean = () => true): Cell<T> {
  const stored = saved[key];
  const c = cell<T>(stored !== undefined && valid(stored) ? (stored as T) : fallback);
  c.subscribe((v) => {
    saved[key] = v;
    window.clearTimeout(writeTimer);
    writeTimer = window.setTimeout(flush, 120);
  });
  return c;
}

const oneOf =
  <T>(...options: readonly T[]) =>
  (v: unknown) =>
    options.includes(v as T);

/** the analyzers of a category the app offers: the package catalog without what the licence forbids commercially */
export const offered = (kind: "beats" | "key") => catalog(kind).filter((info) => info.commercialUse && !info.copyleft);
const catalogId = (kind: "beats" | "key") => (v: unknown) => offered(kind).some((info) => info.id === v);

export type LayoutId = string;
export type SkinId = "dark" | "paper";
export type Lang = "en" | "zh-Hant";

export const settings = {
  // appearance
  lang: defineSetting<Lang>("language.v2", "en", oneOf("en", "zh-Hant")),
  layout: defineSetting<LayoutId>("layout", "console"),
  skin: defineSetting<SkinId>("skin", "dark", oneOf("dark", "paper")),
  /** Console waveforms: two parallel columns in the centre, or strips stacked above the decks */
  waveOrientation: defineSetting<"vertical" | "horizontal">("waveOrientation", "vertical", oneOf("vertical", "horizontal")),
  /** waveform colour: by frequency band (bass blue, mids amber, highs white) or one colour per deck */
  waveColour: defineSetting<"bands" | "deck">("waveColour", "bands", oneOf("bands", "deck")),
  shortcutHints: defineSetting("shortcutHints", false),
  /** interface motion: follow the system's reduced-motion preference, always reduce, or always animate (core/motion.ts) */
  motion: defineSetting<"system" | "reduce" | "full">("motion", "system", oneOf("system", "reduce", "full")),
  // decks
  tempoRange: defineSetting<0.08 | 0.16>("tempoRange", 0.08, oneOf(0.08, 0.16)),
  /** quantize step in beats: hot cues, loops and cue points snap to a multiple of this when Q is on */
  quantizeBeats: defineSetting<number>("quantizeBeats", 1, oneOf(0.25, 0.5, 1, 2, 4)),
  keylockOnLoad: defineSetting("keylockOnLoad", true),
  onLoad: defineSetting<"start" | "cue">("onLoad", "cue", oneOf("start", "cue")),
  endWarning: defineSetting<"off" | "30" | "60">("endWarning", "30", oneOf("off", "30", "60")),
  // sync
  syncMode: defineSetting<"tempo" | "phase">("syncMode", "phase", oneOf("tempo", "phase")),
  snapToGrid: defineSetting("snapToGrid", true),
  keepSyncOnLoad: defineSetting("keepSyncOnLoad", true),
  // mixer
  xfCurve: defineSetting<"linear" | "power" | "cut">("xfCurve", "power", oneOf("linear", "power", "cut")),
  autoGain: defineSetting("autoGain", true),
  // audio
  phonesMode: defineSetting<"off" | "split" | "device">("phonesMode", "off", oneOf("off", "split", "device")),
  /** main output device (AudioContext.setSinkId); "" = system default */
  outputDeviceId: defineSetting("outputDeviceId", ""),
  /** the second device the headphone cue plays on in "device" mode */
  phonesDeviceId: defineSetting("phonesDeviceId", ""),
  // library
  /** the beat analyzer: a `catalog("beats")` id (a model that is not allowed commercially is not offered) */
  analysisModel: defineSetting<string>("analysisModel", defaultAnalyzerId("beats"), catalogId("beats")),
  /** the key analyzer: a `catalog("key")` id */
  keyModel: defineSetting<string>("keyModel", defaultAnalyzerId("key"), catalogId("key")),
  /** how the beat model's output becomes beats: "dbn" (steady bars, madmom's DBN) or "peaks" (every beat the model heard) */
  beatCleanup: defineSetting<"dbn" | "peaks">("beatCleanup", "dbn", oneOf("dbn", "peaks")),
  analyzeOnImport: defineSetting("analyzeOnImport", true),
  /** name what a track sounds like (vocals, drums, synth, genre) with EfficientAT while a track is analysed; off skips the model and the library shows no tags */
  tagAnalysis: defineSetting("tagAnalysis", true),
  /** read the chords of a track with LV-Chordia while it is analysed; the decks show the chord under the playhead. Off skips the model and the decks show no chord */
  chordAnalysis: defineSetting("chordAnalysis", true),
};
// "analysisModel" used to hold the Beat This! model name; those values are the catalog ids of the same models
const legacyBeatModel: Record<string, string> = { small0: "beats/beat-this-small0", final0: "beats/beat-this-final0" };
try {
  const old = legacyBeatModel[String(saved.analysisModel)];
  if (old) settings.analysisModel.value = old;
} catch {
  /* a stored value that cannot be read: the default stays */
}
export type Settings = typeof settings;
