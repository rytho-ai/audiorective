import { cell, effect, untracked } from "@audiorective/core";
import { mcpTools, type McpTool, type McpToolResult } from "@audiorective/daw/mcp";
import { connectMcpBridge } from "@audiorective/mcp/page";
import { watchLocalAccess, type LocalAccess } from "../../../../agent-connect";
import type { App } from "../../app";
import { download } from "../../io/export";
import { settings } from "../../settings";
import { AGENT, recordToolResult, snapshotClips } from "../assistant/agent";
import { appTools } from "./app-tools";

/**
 * The door for an external agent (Claude Code, Codex): while 設定 > 外部 agent is on, this page serves its project tools to the local
 * `@audiorective/mcp` relay over a WebSocket on 127.0.0.1. The agent works under the assistant's writer id, so its edits render in the
 * agent colour, undo per author, and every call lands in the activity log.
 */
export type McpState = "off" | "connecting" | "connected" | "failed";
export interface McpStatus {
  state: McpState;
  /** Why it failed (a key of the mcp.reason.* messages), when `state` is "failed". */
  reason: "unreachable" | "lost" | "replaced" | null;
}

export const mcpStatus = cell<McpStatus>({ state: "off", reason: null });
/** Whether the browser holds the connection back: then "unreachable" says nothing about the relay. */
export const mcpAccess = cell<LocalAccess>(null);
/** The last tool the agent called, so a person sees it at work. */
export const mcpLast = cell<string | null>(null);
let reconnectNow: (() => void) | null = null;
/** Ask the bridge to try again at once (after a "replaced by another page" or a long back-off). */
export const mcpReconnect = () => reconnectNow?.();

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Every tool an agent may call: the library's tools plus the studio's own, each call written to the activity log (status reads aside). */
export function externalAgentTools(app: App): McpTool[] {
  const base = mcpTools(app.ws, {
    author: AGENT,
    save: (bytes, name) => download(name, new Blob([bytes], { type: "application/octet-stream" })),
  });
  return [...base, ...appTools(app)].map((tool) => ({
    ...tool,
    async call(args: unknown) {
      const before = snapshotClips(app);
      const result = await tool.call(args).catch(
        (error: unknown): McpToolResult => ({
          content: `${tool.name} failed: ${error instanceof Error ? error.message : String(error)}.`,
          isError: true,
        }),
      );
      mcpLast.value = tool.name;
      // The log keeps the last calls. An agent that plays along asks for the status every few seconds, which would push its edits out.
      if (tool.name !== "session_status" || result.isError)
        recordToolResult(app, tool.name, isRecord(args) ? args : {}, result.content, !!result.isError, before);
      return result;
    },
  }));
}

/** Follows the 設定 toggle and port: connects when on, closes when off, and closes when the page goes away. Returns dispose. */
export function installMcpBridge(app: App): () => void {
  let bridge: ReturnType<typeof connectMcpBridge> | null = null;
  let generation = 0;
  const close = () => {
    generation++;
    bridge?.close();
    bridge = null;
    reconnectNow = null;
  };
  const stop = effect(() => {
    const on = settings.mcpEnabled.value;
    const port = settings.mcpPort.value;
    untracked(() => {
      close();
      if (!on) {
        mcpStatus.value = { state: "off", reason: null };
        return;
      }
      const mine = generation;
      let everConnected = false;
      mcpStatus.value = { state: "connecting", reason: null };
      const handle = connectMcpBridge(externalAgentTools(app), `ws://127.0.0.1:${port}`, {
        // The person has just pasted the line and is watching: look again soon, not after a long back-off.
        maxReconnectMs: 1500,
        audio: app.ctx,
        onStatus: (connected) => {
          if (mine !== generation) return;
          if (connected) everConnected = true;
          mcpStatus.value = connected ? { state: "connected", reason: null } : { state: "failed", reason: everConnected ? "lost" : "unreachable" };
        },
        onReplaced: () => {
          if (mine === generation) mcpStatus.value = { state: "failed", reason: "replaced" };
        },
      });
      bridge = handle;
      reconnectNow = () => {
        if (mine !== generation) return;
        mcpStatus.value = { state: "connecting", reason: null };
        handle.connect();
      };
    });
  });
  const stopAccess = watchLocalAccess((access) => {
    const allowed = mcpAccess.value && !access;
    mcpAccess.value = access;
    // The person just allowed it: connect now instead of at the next retry.
    if (allowed && mcpStatus.value.state !== "connected") mcpReconnect();
  });
  const onUnload = () => close();
  window.addEventListener("pagehide", onUnload);
  return () => {
    stop();
    stopAccess();
    window.removeEventListener("pagehide", onUnload);
    close();
    mcpStatus.value = { state: "off", reason: null };
  };
}
