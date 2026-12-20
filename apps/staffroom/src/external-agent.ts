/**
 * The external agent's side of the UI that needs no DOM: the saved settings, the plain-words status, the connect commands, and the
 * activity log (what each tool call did, in words a person reads). The panel in ui/agent-panel.ts draws it; app/external-session.ts runs it.
 */
import type { AgentBridgeStatus } from "./agent-bridge/bridge";
import type { AgentCall } from "./agent-bridge/types";

export type ExternalSettings = { on: boolean; port: number };

export const DEFAULT_PORT = 7777;
export const SETTINGS_KEY = "staffroom.externalAgent";
export const DEFAULT_SETTINGS: ExternalSettings = { on: false, port: DEFAULT_PORT };

/** A port the relay can listen on (a user port, not a system one). */
export const validPort = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535;
export const relayUrl = (port: number) => `ws://127.0.0.1:${port}`;

type Store = Pick<Storage, "getItem" | "setItem">;
const browserStorage = (): Store | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

/** The saved settings; anything missing or wrong falls back to the default, and a blocked localStorage is not an error. */
export function loadSettings(storage: Store | undefined = browserStorage()): ExternalSettings {
  try {
    const raw = storage?.getItem(SETTINGS_KEY);
    const data = raw ? (JSON.parse(raw) as Partial<ExternalSettings> | null) : null;
    if (!data || typeof data !== "object") return { ...DEFAULT_SETTINGS };
    return {
      on: data.on === true,
      port: validPort(data.port) ? data.port : DEFAULT_PORT,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
export function saveSettings(settings: ExternalSettings, storage: Store | undefined = browserStorage()): void {
  try {
    storage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private mode or a full disk: the settings just do not persist.
  }
}

/** Connection status in plain words. */
export function statusText(status: AgentBridgeStatus, port: number): { label: string; detail: string } {
  switch (status.state) {
    case "off":
      return { label: "未連線", detail: "" };
    case "connecting":
      return { label: "連線中", detail: `正在連到 127.0.0.1:${port}` };
    case "connected":
      return { label: "已連線", detail: "Agent 可以開始讀譜、改譜了" };
    case "failed":
      return {
        label: "連線失敗",
        detail:
          status.reason === "replaced"
            ? "已被另一個頁面取代：同一時間只有一個頁面能連上，按「重新連線」搶回來"
            : status.reason === "lost"
              ? "連線中斷了，relay 可能已經關掉；頁面會自己重試"
              : `連不到 relay：127.0.0.1:${port} 沒有程式在聽，先在終端機啟動它；頁面會自己重試`,
      };
  }
}

const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * The two commands that put an agent on the page: build the relay once in a checkout, then register it with the agent host. The relay
 * only accepts loopback page origins by default, so a page served from anywhere else adds its own origin with `--allow-origin`.
 * The package is not on npm yet, so there is no `npx` form.
 */
export function connectCommands(port: number, origin: string = globalThis.location?.origin ?? ""): { build: string; register: string } {
  const allow = origin && origin !== "null" && !LOOPBACK_ORIGIN.test(origin) ? ` --allow-origin ${origin}` : "";
  return {
    build: "pnpm --filter @audiorective/mcp build",
    register: `claude mcp add staffroom -- node <repo 路徑>/packages/mcp/dist/cli.js --port ${port}${allow}`,
  };
}

const TOOL_WORDS: Record<string, string> = {
  score_guide: "讀使用說明",
  score_status: "查看狀態",
  read_project: "讀專案",
  find: "找片段",
  read_notes: "讀音符",
  apply_edits: "直接改音符",
  undo: "撤回自己的上一步",
  select: "移動選取指標",
  export_midi: "匯出 MIDI",
  propose_measures: "提議小節",
};
const OPERATION_WORDS: Record<string, string> = {
  "score.read": "讀樂譜",
  "score.writeRange": "改寫小節",
  "score.setMark": "設定記號",
  "score.setKey": "改調號",
  "score.setTimeSignature": "改拍號",
  "score.setTempo": "改速度",
  "score.setRepeat": "設定反覆記號",
  "score.exportMusicXml": "匯出 MusicXML",
  "score.proposeKeyAndMeter": "分析調號與拍號",
};

/** The tool call in plain words: "改寫小節" for run_operation score.writeRange. */
export function toolWords(call: Pick<AgentCall, "tool" | "summary">): string {
  if (call.tool === "run_operation") {
    const name = call.summary.split(/\s/, 1)[0];
    return OPERATION_WORDS[name] ?? (name ? `操作 ${name}` : "執行操作");
  }
  return TOOL_WORDS[call.tool] ?? call.tool;
}

/** `[1,2,3,5]` as "1–3、5". */
export function measureRanges(measures: readonly number[]): string {
  const sorted = [...new Set(measures)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    out.push(j > i ? `${sorted[i]}–${sorted[j]}` : String(sorted[i]));
    i = j + 1;
  }
  return out.join("、");
}

export type ActivityEntry = {
  at: number;
  title: string;
  /** One line of arguments. */
  summary: string;
  ok: boolean;
  /** "成功" or the error text. */
  outcome: string;
  /** Which part and measures an edit changed or a proposal covered. */
  where?: string;
};

/** What a person reads for one call. `partName` turns a clip ID into the part's name; `proposed` is what `propose_measures` offered. */
export function describeCall(
  call: AgentCall,
  partName: (clipId: string) => string,
  proposed?: readonly { clipId: string; measures: readonly number[] }[],
): ActivityEntry {
  const spans = (items: readonly { clipId: string; measures: readonly number[] }[]) =>
    items.map((i) => `${partName(i.clipId)} 第 ${measureRanges(i.measures)} 小節`).join("；");
  let where: string | undefined;
  if (call.ok && call.changed) {
    const parts = call.changed.clipIds.map(partName).join("、");
    where = `${parts} 第 ${measureRanges(call.changed.measures)} 小節`;
  } else if (call.ok && proposed?.length) where = `${spans(proposed)}（提議，還沒寫進譜）`;
  return {
    at: call.at,
    title: toolWords(call),
    summary: call.summary,
    ok: call.ok,
    outcome: call.ok ? "成功" : call.refused ? `被擋下：${call.error ?? ""}` : (call.error ?? "失敗"),
    ...(where ? { where } : {}),
  };
}

/** The newest entries, oldest first, capped. */
export class ActivityLog {
  readonly entries: ActivityEntry[] = [];
  constructor(readonly cap = 60) {}
  add(entry: ActivityEntry): void {
    this.entries.push(entry);
    if (this.entries.length > this.cap) this.entries.splice(0, this.entries.length - this.cap);
  }
  clear(): void {
    this.entries.length = 0;
  }
}
