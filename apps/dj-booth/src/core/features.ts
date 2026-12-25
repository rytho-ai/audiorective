// What a feature folder exports. `main.ts` finds `src/features/*/index.ts` with import.meta.glob and merges what they export, so a
// layout, a route, a Settings section, or a command is added by adding a folder (or a field in your own folder), never
// by editing a shared file.
import type { App } from "./app";
import type { CommandDef } from "./commands";
import type { StringTable } from "../i18n";

export type Dispose = () => void;

/** a view over the app state: build DOM into `root`, return a dispose that removes every listener and frame callback */
export type Mount = (root: HTMLElement, app: App) => Dispose;

/** Perform screen: Console, Simple or Platter. `id` is what the layout setting stores. */
export interface LayoutDef {
  id: string;
  /** i18n keys */
  label: string;
  blurb: string;
  /** sort order in the Settings picker */
  order: number;
  mount: Mount;
}

/** a screen besides Perform and Settings (Library): the shell adds a tab for it */
export interface RouteDef {
  id: string;
  label: string;
  order: number;
  mount: Mount;
}

/** the Settings pages: the eight of the Settings design, and the one that connects an AI agent */
export const SETTINGS_TABS = ["appearance", "decks", "sync", "mixer", "audio", "library", "keyboard", "midi", "agent"] as const;
export type SettingsTabId = (typeof SETTINGS_TABS)[number];

/** One card on a Settings page. `mount` fills `el`; build rows with `ui/rows.ts`. */
export interface SettingsSection {
  id: string;
  tab: SettingsTabId;
  order?: number;
  mount: (el: HTMLElement, app: App) => Dispose;
}

/** a small control in the top bar, before the MASTER meter, on every screen (the mix recorder) */
export interface IndicatorDef {
  id: string;
  order: number;
  mount: Mount;
}

export interface Feature {
  layouts?: LayoutDef[];
  indicators?: IndicatorDef[];
  routes?: RouteDef[];
  settings?: SettingsSection[];
  /** commands to register; called once at start */
  commands?: (app: App) => CommandDef[];
  /** i18n keys, both languages */
  strings?: StringTable;
  /** runs once at start, after commands are registered (key listeners, MIDI, background work); the returned function undoes it */
  install?(app: App): Dispose | void;
}
