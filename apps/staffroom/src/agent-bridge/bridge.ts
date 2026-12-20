/** The socket side: connect the tools to the local `@audiorective/mcp` relay, keep a status, and report every call. */
import { untracked } from "@audiorective/core";
import { connectMcpBridge, type McpBridgeOptions, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import type { Project } from "@audiorective/daw/project";
import { measureAtBeat } from "@audiorective/score";
import { measureMapOf, type MidiProjectClip } from "@audiorective/daw/score";
import type { AgentCall } from "./types";

export const DEFAULT_RELAY_URL = "ws://127.0.0.1:7777";

export type AgentBridgeStatus = Readonly<{
  state: "off" | "connecting" | "connected" | "failed";
  /** Why it failed, when `state` is "failed". */
  reason: "unreachable" | "lost" | "replaced" | null;
}>;

export interface AgentBridgeOptions {
  /** From `agentTools`. */
  tools: readonly McpTool[];
  /** The relay's WebSocket address. Default `ws://127.0.0.1:7777`. */
  url?: string;
  /** The written Project; with it `onCall` also says which notes and measures a call changed. */
  project?: Project;
  onStatus?: (status: AgentBridgeStatus) => void;
  onCall?: (call: AgentCall) => void;
  /** For tests and non-browser hosts: passed to `connectMcpBridge`. */
  WebSocket?: McpBridgeOptions["WebSocket"];
  reconnectMs?: number;
  maxReconnectMs?: number;
  token?: string;
  audio?: McpBridgeOptions["audio"];
  info?: McpBridgeOptions["info"];
}

export interface AgentBridge {
  status(): AgentBridgeStatus;
  /** Connect again at once: after "replaced" by another page, after a long back-off, or after `close()`. */
  reconnect(): void;
  /** Disconnect and stop retrying. Status becomes "off". */
  close(): void;
}

const midiClips = (project: Project): MidiProjectClip[] =>
  project.tracks.flatMap((t) => t.clips.filter((c): c is MidiProjectClip => c.kind === "midi"));

type Snapshot = Map<string, Map<string, string>>;
/** clip ID to note ID to the note's pitch, start, duration and velocity. */
function snapshot(project: Project): Snapshot {
  return untracked(
    () =>
      new Map(
        midiClips(project).map((clip) => [
          clip.id,
          new Map(clip.midi.notes.value.map((n) => [n.id, `${n.pitch}|${n.start}|${n.duration}|${n.velocity}`])),
        ]),
      ),
  );
}

function diff(project: Project, before: Snapshot, after: Snapshot): AgentCall["changed"] {
  const clipIds = new Set<string>();
  const added: string[] = [];
  const changed: string[] = [];
  const removed: string[] = [];
  const starts: number[] = [];
  const start = (key: string) => Number(key.split("|")[1]);
  for (const [clipId, now] of after) {
    const was = before.get(clipId) ?? new Map<string, string>();
    for (const [id, key] of now) {
      if (!was.has(id)) (added.push(id), clipIds.add(clipId), starts.push(start(key)));
      else if (was.get(id) !== key) (changed.push(id), clipIds.add(clipId), starts.push(start(key), start(was.get(id)!)));
    }
    for (const [id, key] of was) if (!now.has(id)) (removed.push(id), clipIds.add(clipId), starts.push(start(key)));
  }
  for (const [clipId, was] of before)
    if (!after.has(clipId) && was.size) {
      clipIds.add(clipId);
      for (const [id, key] of was) (removed.push(id), starts.push(start(key)));
    }
  if (!clipIds.size) return undefined;
  const map = untracked(() => measureMapOf(project));
  const measures = [...new Set(starts.map((beat) => (measureAtBeat(map, beat)?.index ?? 0) + 1))].sort((a, b) => a - b);
  return { clipIds: [...clipIds], addedNoteIds: added, changedNoteIds: changed, removedNoteIds: removed, measures };
}

const short = (value: unknown, max = 160): string => {
  let text: string;
  try {
    text = JSON.stringify(value) ?? "";
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** The same tools, each call reported to `onCall` once it finishes. A tool that throws is reported and answered as an error result. */
export function observeCalls(tools: readonly McpTool[], onCall: (call: AgentCall) => void, project?: Project): McpTool[] {
  return tools.map((tool) => ({
    ...tool,
    async call(args: unknown): Promise<McpToolResult> {
      const before = project ? snapshot(project) : undefined;
      let result: McpToolResult;
      try {
        result = await tool.call(args);
      } catch (error) {
        result = { content: error instanceof Error ? error.message : String(error), isError: true };
      }
      const record = args !== null && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
      const summary =
        tool.name === "run_operation" && typeof record.name === "string" ? `${record.name} ${short(record.args ?? {})}` : short(args ?? {});
      const changed = project && before ? diff(project, before, snapshot(project)) : undefined;
      const data = (result as { data?: { status?: string } }).data;
      try {
        onCall({
          at: Date.now(),
          tool: tool.name,
          summary,
          ok: !result.isError,
          ...(result.isError ? { error: result.content.slice(0, 240) } : {}),
          ...(data?.status === "refused" ? { refused: true } : {}),
          ...(changed ? { changed } : {}),
        });
      } catch {
        // A UI callback that throws must not turn a finished call into a failed one.
      }
      return result;
    },
  }));
}

/** Serve `tools` to the relay and keep the connection (it reconnects on its own with back-off). */
export function installAgentBridge(options: AgentBridgeOptions): AgentBridge {
  const url = options.url ?? DEFAULT_RELAY_URL;
  const tools = options.onCall ? observeCalls(options.tools, options.onCall, options.project) : options.tools;
  let status: AgentBridgeStatus = { state: "off", reason: null };
  let handle: ReturnType<typeof connectMcpBridge> | undefined;
  let generation = 0;
  const set = (next: AgentBridgeStatus) => {
    status = next;
    options.onStatus?.(next);
  };
  const stop = () => {
    generation++;
    handle?.close();
    handle = undefined;
  };
  const start = () => {
    stop();
    const mine = generation;
    let everConnected = false;
    set({ state: "connecting", reason: null });
    handle = connectMcpBridge(tools, url, {
      ...(options.WebSocket ? { WebSocket: options.WebSocket } : {}),
      ...(options.reconnectMs !== undefined ? { reconnectMs: options.reconnectMs } : {}),
      ...(options.maxReconnectMs !== undefined ? { maxReconnectMs: options.maxReconnectMs } : {}),
      ...(options.token !== undefined ? { token: options.token } : {}),
      ...(options.audio ? { audio: options.audio } : {}),
      ...(options.info ? { info: options.info } : {}),
      onStatus: (connected) => {
        if (mine !== generation) return;
        if (connected) everConnected = true;
        set(connected ? { state: "connected", reason: null } : { state: "failed", reason: everConnected ? "lost" : "unreachable" });
      },
      onReplaced: () => {
        if (mine === generation) set({ state: "failed", reason: "replaced" });
      },
    });
    // Without a WebSocket in this environment the bridge never reports; say so rather than wait forever.
    if (!options.WebSocket && typeof (globalThis as { WebSocket?: unknown }).WebSocket === "undefined")
      set({ state: "failed", reason: "unreachable" });
  };
  start();
  return {
    status: () => status,
    reconnect: start,
    close() {
      stop();
      set({ state: "off", reason: null });
    },
  };
}
