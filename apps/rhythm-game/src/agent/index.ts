// ?mcp: serve the game's tools to an agent over @audiorective/mcp (ws://127.0.0.1:<port>, default 7777).
// The page only connects out; the agent's MCP server (stdio) must be running on that port. See MCP.md.
import { connectMcpBridge } from "@audiorective/mcp/page";
import type { GameEngine } from "../engine/engine";
import type { Play } from "../engine/play";
import type { AutoPlayer } from "../engine/autoplayer";
import type { Shell } from "../shell";
import { gameTools } from "./tools";

export function installAgentTools(engine: GameEngine, shell: Shell, play: Play, player: AutoPlayer, port: number) {
  const tools = gameTools(engine, shell, play, player);
  const bridge = connectMcpBridge(tools, `ws://127.0.0.1:${port}`, {
    audio: () => engine.ctx, // lets audiorective_status say whether the page can make sound
    onStatus: (connected) => console.info(`[mcp] ${connected ? "connected to" : "no server at"} ws://127.0.0.1:${port}`),
    onReplaced: () => console.warn("[mcp] another page took over the agent connection; reload or call __agent.bridge.connect()"),
  });
  (window as unknown as { __agent: unknown }).__agent = {
    tools,
    bridge,
    call: (name: string, args = {}) => tools.find((t) => t.name === name)!.call(args),
  };
}
