// features/mcp/link.ts: the page side of the MCP socket for this app. One `McpLink` owns the `connectMcpBridge` handle, the connection
// status (a cell the indicator and the Settings card read) and the settings that turn it on. Loopback only: the URL is always
// ws://127.0.0.1:<port>; the port setting is validated, so no hostname can be typed in.
import { cell } from "@audiorective/core";
import { connectMcpBridge, type McpAudioContext, type McpTool } from "@audiorective/mcp/page";
import { watchLocalAccess, type LocalAccess } from "../../../../agent-connect";
import { defineSetting } from "../../core/settings";

export type McpStatus = "off" | "waiting" | "connected" | "replaced";

export const DEFAULT_PORT = 7777;
const validPort = (v: unknown) => Number.isInteger(v) && (v as number) >= 1024 && (v as number) <= 65535;

/** off by default: an unrequested socket to localhost would be an open door; `?mcp` (or `?mcp=<port>`) in the URL enables it for that tab only */
export const mcpEnabled = defineSetting<boolean>("mcp.enabled", false, (v) => typeof v === "boolean");
export const mcpPort = defineSetting<number>("mcp.port", DEFAULT_PORT, validPort);

export function urlOverride(): { port: number | null } | null {
  const q = new URLSearchParams(location.search);
  if (!q.has("mcp")) return null;
  const n = Number(q.get("mcp"));
  return { port: validPort(n) ? n : null };
}

export class McpLink {
  readonly status = cell<McpStatus>("off");
  /** the last tool the agent called, with the epoch ms; the indicator shows it so a person sees the agent working */
  readonly last = cell<{ tool: string; at: number } | null>(null);
  /** whether the browser holds the connection back: then "waiting" says nothing about the server */
  readonly access = cell<LocalAccess>(null);
  private readonly stopAccess = watchLocalAccess((access) => {
    const allowed = this.access.value && !access;
    this.access.value = access;
    // the person just allowed it: connect now instead of at the next retry
    if (allowed && this.status.value === "waiting") this.bridge?.connect();
  });
  private bridge: { close(): void; connect(): void } | null = null;
  private port = DEFAULT_PORT;

  /** `audio` is the booth's AudioContext: the socket tells the agent whether the page can sound (the status tool) and keeps it current */
  constructor(
    private readonly tools: readonly McpTool[],
    private readonly audio: McpAudioContext,
  ) {}

  /** (re)connect to ws://127.0.0.1:<port>; closes an existing connection first */
  open(port: number) {
    this.close();
    if (!validPort(port)) return;
    this.port = port;
    this.status.value = "waiting";
    this.bridge = connectMcpBridge(this.tools, `ws://127.0.0.1:${port}`, {
      audio: this.audio,
      // the person has just pasted the line and is watching: look again soon, not after a long back-off
      maxReconnectMs: 1500,
      onStatus: (up) => {
        // a close after "replaced" also reports false: keep the replaced state
        if (up) this.status.value = "connected";
        else if (this.status.value !== "replaced" && this.bridge) this.status.value = "waiting";
      },
      onReplaced: () => (this.status.value = "replaced"),
    });
  }
  /** take the connection back after another page replaced this one */
  takeBack() {
    if (this.status.value === "replaced") {
      this.status.value = "waiting";
      this.bridge?.connect();
    }
  }
  close() {
    this.bridge?.close();
    this.bridge = null;
    this.status.value = "off";
  }
  /** close for good and stop following the browser's permission */
  dispose() {
    this.close();
    this.stopAccess();
  }
  get currentPort() {
    return this.port;
  }
}
