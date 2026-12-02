/**
 * The wire protocol between a page and the relay: the constants and message types both ends share. The page entry (`page.ts`) and the
 * server entry (`index.ts`) import them from here, and this file imports nothing, so it is safe in a browser bundle.
 */

/**
 * The WebSocket subprotocol a page offers to say it speaks the bridge protocol. The server selects this one and never echoes the token
 * subprotocol back, so the token does not appear in the response.
 */
export const BRIDGE_PROTOCOL = "audiorective.v1";
/** The prefix of the subprotocol that carries the pairing token: `audiorective.token.<token>`. */
export const TOKEN_PROTOCOL_PREFIX = "audiorective.token.";
/** What a pairing token looks like: at least 22 (about 128 bits) of `A-Z a-z 0-9 _ -`, the characters a WebSocket subprotocol can carry. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22,}$/;
/** The WebSocket close code the server sends to a page that a newer page replaced. `connectMcpBridge` does not reconnect on it. */
export const REPLACED_CODE = 4000;

/** One tool as the page reports it. */
export type BridgeToolInfo = {
  /** Unique tool identifier used in bridge calls; matched exactly. */
  name: string;
  /** Human-readable usage guidance advertised to MCP clients. */
  description: string;
  /** JSON Schema describing accepted arguments; an object schema is expected. */
  inputSchema: Record<string, unknown>;
};
/** What the page returns for a call. */
export type BridgeToolResult = {
  /** Text returned to the MCP client; may encode structured data. */
  content: string;
  /** Whether the result represents a tool failure; defaults to false. */
  isError?: boolean;
  /** Optional inline audio payload; omitted for text-only results. */
  audio?: {
    /** Media type of the encoded audio, such as audio/wav. */
    mimeType: string;
    /** Base64-encoded audio bytes, without a data-URL prefix. */
    base64: string;
  };
};

/** A frame the server sends to the page: `list` asks for the tools, `call` runs one. `id` pairs the answer with the request. */
export type BridgeRequest = { id: number; method: "list" } | { id: number; method: "call"; name: string; args: unknown };
/** A frame the page answers with: `result` (`list`: the tools; `call`: a result) or `error` (a sentence the agent can read). */
export type BridgeResponse = { id: number; result: BridgeToolInfo[] | BridgeToolResult } | { id: number; error: string };

/**
 * The WebSocket subprotocols that carry `token` to the server: the bridge protocol and `audiorective.token.<token>`. Offered as
 * subprotocols rather than in the URL so the token stays out of request lines and server logs. Throws on a token the server would not accept.
 */
export function bridgeProtocols(token: string): string[] {
  if (!TOKEN_PATTERN.test(token))
    throw new Error("connectMcpBridge: token must be at least 22 characters of letters, digits, _ and - (use the one the server requires).");
  return [BRIDGE_PROTOCOL, `${TOKEN_PROTOCOL_PREFIX}${token}`];
}
