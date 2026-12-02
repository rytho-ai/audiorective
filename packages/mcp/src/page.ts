/**
 * The page side of the MCP socket: serve a list of tools to an `@audiorective/mcp` server over a WebSocket. It knows nothing about a DAW,
 * so any app (a synth, a drum machine, a Workspace through `mcpTools`) uses it. Browser-safe: no `ws`, no MCP SDK, no `node:*`.
 */
import { REPLACED_CODE, bridgeProtocols } from "./protocol";

export { ParamToolsError, paramTools } from "./param-tools";
export type { ParamAction, ParamChange, ParamLike, ParamLikeRegistry, ParamToolsOptions, ParamValues } from "./param-tools";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** What a tool hands back: text the agent reads, whether it failed, and optional sound. */
export type McpToolResult = Readonly<{
  /** The text the agent reads. */
  content: string;
  /** `true` when the call did nothing useful: bad input, a conflict, a rejection or a failure. `content` says why. */
  isError?: boolean;
  /** The same facts as `content`, as a plain value, for code that calls the tool directly. Not sent to the agent. */
  data?: unknown;
  /** Sound for the agent to hear, sent next to `content` as an MCP audio block. */
  audio?: Readonly<{
    /** Media type of the encoded audio block, such as audio/wav. */
    mimeType: string;
    /** Base64-encoded audio bytes, without a data-URL prefix. */
    base64: string;
  }>;
}>;

/**
 * One thing an agent can do in the app. Transport-neutral: the bridge, a test or plain code calls it the same way.
 * `mcpTools` from `@audiorective/daw/mcp` returns a structurally identical type, so its tools pass straight to `connectMcpBridge`.
 */
export type McpTool = Readonly<{
  /** Unique tool identifier the agent calls; matched exactly. */
  name: string;
  /** Plain-language purpose and argument guidance exposed to the agent. */
  description: string;
  /** JSON Schema (type `"object"`) of the arguments. */
  inputSchema: Readonly<Record<string, unknown>>;
  /** Should not reject: report bad arguments and failures as `{ isError: true }` results the agent can read. A rejection is sent as an error frame. */
  call(args: unknown): Promise<McpToolResult>;
}>;

/** What `connectMcpBridge` accepts of a WebSocket: the browser's `WebSocket` or a compatible class. */
export type McpBridgeSocket = {
  /** Connection-open callback installed by the bridge; null when unset. */
  onopen: ((event: unknown) => void) | null;
  /** Incoming-frame callback installed by the bridge; null when unset. */
  onmessage:
    | ((event: {
        /** Incoming WebSocket payload; only string frames are handled. */
        data: unknown;
      }) => void)
    | null;
  /** Connection-close callback installed by the bridge; null when unset. */
  onclose:
    | ((event: {
        /** WebSocket close code; 4000 means another page replaced this one, and omission is an ordinary close. */
        code?: number;
        /** Optional peer-provided text explaining why the connection closed. */
        reason?: string;
      }) => void)
    | null;
  /** Socket-error callback installed by the bridge; null when unset. */
  onerror: ((event: unknown) => void) | null;
  /** Sends one JSON text frame to the agent server; may throw if the socket is closed. */
  send(data: string): void;
  /** Closes this socket; the bridge decides whether to reconnect. */
  close(): void;
};

export type McpBridgeOptions = Readonly<{
  /** Default: the global `WebSocket`. */
  WebSocket?: new (url: string, protocols?: string[]) => McpBridgeSocket;
  /** First reconnect delay in ms. Default 500; it doubles after each failure. */
  reconnectMs?: number;
  /** Longest reconnect delay in ms. Default 10000. */
  maxReconnectMs?: number;
  /** Called with `true` when the server connects and `false` when it goes away. */
  onStatus?: (connected: boolean) => void;
  /**
   * Called when the server closed this page because a newer page connected (close code 4000). The bridge then stays closed and does not
   * reconnect, so two open pages do not take turns replacing each other; call `connect()` on the handle to take the connection back.
   */
  onReplaced?: () => void;
  /**
   * The pairing token, only for a server that requires one (`--token`, `AUDIORECTIVE_MCP_TOKEN` or the `token` option; a default server
   * needs none). It travels as a WebSocket subprotocol, not in the URL. Without the right token such a server refuses the page with
   * HTTP 403 and the page only sees a failed connection (`onStatus(false)`, retried with backoff). Throws when it is not 22 or more
   * letters, digits, `_` or `-`.
   */
  token?: string;
}>;

/**
 * Serve `tools` to an agent server over a WebSocket, and keep the connection alive (it reconnects with backoff).
 * Frames are JSON. The server sends `{ id, method: "list" }` and `{ id, method: "call", name, args }`; the page answers
 * `{ id, result }` (`list`: `[{ name, description, inputSchema }]`; `call`: an `McpToolResult`) or `{ id, error: string }`.
 */
export function connectMcpBridge(tools: readonly McpTool[], url: string, options: McpBridgeOptions = {}): { close(): void; connect(): void } {
  const Socket = options.WebSocket ?? (globalThis as { WebSocket?: new (url: string, protocols?: string[]) => McpBridgeSocket }).WebSocket;
  const protocols = options.token === undefined ? undefined : bridgeProtocols(options.token);
  if (!Socket) return { close() {}, connect() {} };
  const first = options.reconnectMs ?? 500;
  const max = options.maxReconnectMs ?? 10_000;
  let delay = first;
  let socket: McpBridgeSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let replaced = false;

  const answer = async (current: McpBridgeSocket, text: string) => {
    let id: unknown;
    try {
      const message: unknown = JSON.parse(text);
      if (!isRecord(message)) return;
      id = message.id;
      if (message.method === "list")
        current.send(JSON.stringify({ id, result: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }));
      else if (message.method === "call") {
        const tool = tools.find((candidate) => candidate.name === message.name);
        if (!tool)
          current.send(
            JSON.stringify({
              id,
              error: `No tool named "${String(message.name)}". This page serves: ${tools.map(({ name }) => name).join(", ") || "none"}.`,
            }),
          );
        else current.send(JSON.stringify({ id, result: await tool.call(message.args) }));
      } else current.send(JSON.stringify({ id, error: `Unknown method "${String(message.method)}".` }));
    } catch (error) {
      try {
        current.send(JSON.stringify({ id, error: error instanceof Error ? error.message : String(error) }));
      } catch {
        // The socket closed while answering; the server's pending call times out.
      }
    }
  };

  const retry = () => {
    if (closed || replaced) return;
    timer = setTimeout(connect, delay);
    delay = Math.min(delay * 2, max);
  };

  const connect = () => {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = undefined;
    replaced = false;
    let current: McpBridgeSocket;
    try {
      current = protocols ? new Socket(url, protocols) : new Socket(url);
    } catch {
      // A bad URL throws here instead of failing later; report it and keep trying, like any other failed connection.
      options.onStatus?.(false);
      retry();
      return;
    }
    socket = current;
    current.onopen = () => {
      delay = first;
      options.onStatus?.(true);
    };
    current.onmessage = (event) => void answer(current, String(event.data));
    current.onerror = () => {};
    current.onclose = (event) => {
      if (socket === current) socket = undefined;
      options.onStatus?.(false);
      if (closed) return;
      if (event?.code === REPLACED_CODE) {
        replaced = true;
        options.onReplaced?.();
        return;
      }
      retry();
    };
  };
  connect();
  return {
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      socket?.close();
    },
    /** Opens a connection again after the server replaced this page; does nothing while one is open or after `close()`. */
    connect() {
      if (!socket && replaced) connect();
    },
  };
}
