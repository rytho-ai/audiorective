import { connectMcpBridge } from "@audiorective/mcp/page";
import { rackTools, type RackMcpContext } from "./tools";

/**
 * Connects the page to an `@audiorective/mcp` relay when the URL says `?mcp=<port>` (for example `?mcp=7792`).
 * Without the query nothing connects, so a person's own session never opens a socket by itself.
 */
export function mountMcp(cx: RackMcpContext, port: string) {
  const tools = rackTools(cx);
  const bridge = connectMcpBridge(tools, `ws://127.0.0.1:${port}`, {
    // a new sample rate makes a new AudioContext, so the bridge asks for the current one each time
    audio: () => cx.engine.ctx,
    onStatus: (connected) => console.info(`[rack] MCP relay ${connected ? "connected" : "not reachable"} on port ${port}`),
  });
  return { bridge, tools };
}
