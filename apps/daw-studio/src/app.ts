import { cell, type Cell } from "@audiorective/core";
import type { Workspace } from "@audiorective/daw/runtime";
import type { Project } from "@audiorective/daw/project";
import { createCommands, type Commands } from "./commands";
import { settings, type Settings } from "./settings";

export interface UiState {
  view: Cell<"arrange" | "session" | "mixer">;
  dock: Cell<"none" | "piano" | "steps" | "pads" | "devices" | "wave">;
  side: Cell<"none" | "assistant" | "browser" | "settings">;
  /** A request to scroll the settings panel to one section: a new object each time. The panel clears it when it closes. */
  settingsSection: Cell<{ id: string } | null>;
  /** Horizontal zoom of the arrangement, pixels per quarter-note beat. */
  pxPerBeat: Cell<number>;
  /** Snap grid in beats; 0 = off. */
  snap: Cell<number>;
  tool: Cell<"select" | "draw" | "erase">;
  selectedTrackId: Cell<string | null>;
  follow: Cell<boolean>;
  metronome: Cell<boolean>;
  /** trackId -> automation lanes shown */
  automationOpen: Cell<Record<string, boolean>>;
}

export interface App {
  ctx: AudioContext;
  /** The one Workspace for the whole session; use ws.open(...) for New/Open. */
  ws: Workspace;
  /** Getter: ws.project (changes on New/Open). Tracked inside core effects. */
  readonly project: Project;
  ui: UiState;
  commands: Commands;
  /** The person using the app. */
  author: string;
  /** Browser-side preferences (see settings.ts); each field is a cell other code can read. */
  settings: Settings;
}

export function createApp(ctx: AudioContext, ws: Workspace): App {
  return {
    ctx,
    ws,
    get project() {
      return ws.project;
    },
    ui: {
      view: cell<"arrange" | "session" | "mixer">("arrange"),
      dock: cell<"none" | "piano" | "steps" | "pads" | "devices" | "wave">("none"),
      side: cell<"none" | "assistant" | "browser" | "settings">("none"),
      settingsSection: cell<{ id: string } | null>(null),
      pxPerBeat: cell(9),
      snap: settings.defaultSnap, // one cell with 設定 > 編輯 > 預設吸附: the snap pill and the setting never drift apart
      tool: cell<"select" | "draw" | "erase">("select"),
      selectedTrackId: cell<string | null>(null),
      follow: settings.followPlayhead, // same for 跟隨播放頭
      metronome: cell(false),
      automationOpen: cell<Record<string, boolean>>({}),
    },
    commands: createCommands(),
    author: "Paul",
    settings,
  };
}
