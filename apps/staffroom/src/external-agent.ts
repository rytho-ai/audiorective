/**
 * The external agent's side of the UI that needs no DOM: the saved settings, the plain-words status, the connect commands, and the
 * activity log (what each tool call did, in words a person reads). The panel in ui/agent-panel.ts draws it; app/external-session.ts runs it.
 */
import type { AgentBridgeStatus } from "./agent-bridge/bridge";
import type { AgentCall } from "./agent-bridge/types";
import { t, type MsgId } from "./i18n";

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

/** Whether the browser still has to ask (`prompt`) or refuses (`denied`) to let this page reach programs on this computer; null when that is not in the way. */
export type LocalAccess = "prompt" | "denied" | null;

/** Connection status in plain words. A connection the browser itself holds back looks like a relay that is not there, so `access` names the real reason. */
export function statusText(status: AgentBridgeStatus, port: number, access: LocalAccess = null): { label: string; detail: string } {
  const held = access && (access === "denied" ? t("agent.status.browserBlocked") : t("agent.status.browserAsks"));
  switch (status.state) {
    case "off":
      return { label: t("agent.status.off"), detail: "" };
    case "connecting":
      return { label: t("agent.status.connecting"), detail: held || t("agent.status.connectingTo", { port }) };
    case "connected":
      return { label: t("agent.status.connected"), detail: t("agent.status.connectedDetail") };
    case "failed":
      return {
        label: t("agent.status.failed"),
        detail:
          status.reason === "replaced"
            ? t("agent.status.replaced")
            : status.reason === "lost"
              ? t("agent.status.lost")
              : held || t("agent.status.unreachable", { port }),
      };
  }
}

const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** Whether a page of this origin is served from this computer. */
export const isLocalOrigin = (origin: string): boolean => LOOPBACK_ORIGIN.test(origin);

/**
 * The command that adds the relay to each agent host; the host then runs it from npm by itself. The relay only accepts loopback page
 * origins by default, so a page served from anywhere else adds its own origin with `--allow-origin`.
 */
export function connectCommands(port: number, origin: string = globalThis.location?.origin ?? ""): { claude: string; codex: string } {
  const allow = origin && origin !== "null" && !isLocalOrigin(origin) ? ` --allow-origin ${origin}` : "";
  const relay = `npx -y @audiorective/mcp@next --port ${port}${allow}`;
  return { claude: `claude mcp add staffroom -- ${relay}`, codex: `codex mcp add staffroom -- ${relay}` };
}

/**
 * Follow the browser's permission for a public page to reach programs on this computer (Chrome's local network access). Calls `changed` with
 * the state now and at every change. A local page needs no permission and a browser without it cannot be asked: both report null.
 */
export async function watchLocalAccess(
  changed: (access: LocalAccess) => void,
  origin: string = globalThis.location?.origin ?? "",
  permissions: Pick<Permissions, "query"> | undefined = globalThis.navigator?.permissions,
): Promise<void> {
  if (!permissions || isLocalOrigin(origin)) return changed(null);
  // Newer Chrome splits the permission; the page connects to 127.0.0.1, which is the loopback one.
  for (const name of ["loopback-network", "local-network-access"]) {
    try {
      const status = await permissions.query({ name: name as PermissionName });
      const report = () => changed(status.state === "granted" ? null : status.state);
      status.onchange = report;
      return report();
    } catch {
      // This browser does not know the name.
    }
  }
  changed(null);
}

const TOOL_WORDS: Record<string, MsgId> = {
  score_guide: "agent.tool.score_guide",
  score_status: "agent.tool.score_status",
  read_project: "agent.tool.read_project",
  find: "agent.tool.find",
  read_notes: "agent.tool.read_notes",
  apply_edits: "agent.tool.apply_edits",
  undo: "agent.tool.undo",
  select: "agent.tool.select",
  export_midi: "agent.tool.export_midi",
  propose_measures: "agent.tool.propose_measures",
};
const OPERATION_WORDS: Record<string, MsgId> = {
  "score.read": "agent.op.read",
  "score.writeRange": "agent.op.writeRange",
  "score.setMark": "agent.op.setMark",
  "score.setKey": "agent.op.setKey",
  "score.setTimeSignature": "agent.op.setTimeSignature",
  "score.setTempo": "agent.op.setTempo",
  "score.setRepeat": "agent.op.setRepeat",
  "score.exportMusicXml": "agent.op.exportMusicXml",
  "score.setNotation": "agent.op.setNotation",
  "score.proposeKeyAndMeter": "agent.op.proposeKeyAndMeter",
};

/** The tool call in plain words: "Rewrite measures" for run_operation score.writeRange. */
export function toolWords(call: Pick<AgentCall, "tool" | "summary">): string {
  if (call.tool === "run_operation") {
    const name = call.summary.split(/\s/, 1)[0];
    return OPERATION_WORDS[name] ? t(OPERATION_WORDS[name]) : name ? t("agent.op.other", { name }) : t("agent.op.run");
  }
  return TOOL_WORDS[call.tool] ? t(TOOL_WORDS[call.tool]) : call.tool;
}

/** `[1,2,3,5]` as "1–3, 5". */
export function measureRanges(measures: readonly number[]): string {
  const sorted = [...new Set(measures)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    out.push(j > i ? `${sorted[i]}–${sorted[j]}` : String(sorted[i]));
    i = j + 1;
  }
  return out.join(t("list.sep"));
}

export type ActivityEntry = {
  at: number;
  title: string;
  /** One line of arguments. */
  summary: string;
  ok: boolean;
  /** "Done" or the error text. */
  outcome: string;
  /** Which part and measures an edit changed or a proposal covered. */
  where?: string;
  /** The same entry worded in the language in use now (set by `describeCall`, not enumerable). */
  refresh?: () => ActivityEntry;
};

/** What a person reads for one call. `partName` turns a clip ID into the part's name; `proposed` is what `propose_measures` offered. */
export function describeCall(
  call: AgentCall,
  partName: (clipId: string) => string,
  proposed?: readonly { clipId: string; measures: readonly number[] }[],
): ActivityEntry {
  const spans = (items: readonly { clipId: string; measures: readonly number[] }[]) =>
    items.map((i) => t("agent.where", { name: partName(i.clipId), measures: measureRanges(i.measures) })).join(t("export.sep"));
  let where: string | undefined;
  if (call.ok && call.changed) {
    const parts = call.changed.clipIds.map(partName).join(t("list.sep"));
    where = t("agent.where", { name: parts, measures: measureRanges(call.changed.measures) });
  } else if (call.ok && proposed?.length) where = t("agent.whereProposed", { spans: spans(proposed) });
  const entry: ActivityEntry = {
    at: call.at,
    title: toolWords(call),
    summary: call.summary,
    ok: call.ok,
    outcome: call.ok
      ? t("agent.outcome.ok")
      : call.refused
        ? t("agent.outcome.refused", { why: call.error ?? "" })
        : (call.error ?? t("agent.outcome.failed")),
    ...(where ? { where } : {}),
  };
  // How to say the same thing again in another language, for a language switch (not part of the entry's data).
  Object.defineProperty(entry, "refresh", { value: () => describeCall(call, partName, proposed) });
  return entry;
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
  /** Word every entry again in the language in use. */
  refresh(): void {
    this.entries.forEach((e, i) => {
      if (e.refresh) this.entries[i] = e.refresh();
    });
  }
}
