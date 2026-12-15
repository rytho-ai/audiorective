# @audiorective/mcp

Lets an AI agent drive an audiorective page. A stdio MCP server relays the agent's tool calls over a local WebSocket to tools your page serves, through the browser-side `@audiorective/mcp/page`. Reach for it to let an agent play, edit or inspect a running app.

## Install

```sh
claude mcp add audiorective -- npx -y @audiorective/mcp --port 7777   # the server, for your agent
npm install @audiorective/mcp                                          # the page side
```

## Example

```ts
import { connectMcpBridge, type McpTool } from "@audiorective/mcp/page"; // browser-safe

declare const transport: { play(): void };

const play: McpTool = {
  name: "play",
  description: "Start playback.",
  inputSchema: { type: "object", properties: {} },
  call: async () => (transport.play(), { content: "playing" }),
};
const bridge = connectMcpBridge([play], "ws://127.0.0.1:7777"); // reconnects until the server is up
// bridge.close() when the page unmounts
```

## What's inside

- The stdio server (`audiorective-mcp`, run with `npx`): relays `tools/list` and `tools/call` to the connected page; holds no app logic.
- `/page`: `connectMcpBridge`, `paramTools` (serve params as tools) and `audioBlockedResult`.
- Ready-made tool lists: `mcpTools` from `@audiorective/daw/mcp` and `rackTools` from `@audiorective/rack/mcp`.
- Only loopback page origins are accepted by default; see the guide for `--allow-origin` and pairing tokens.

## Docs

- [MCP guide](https://audiorective-showroom.vercel.app/docs/mcp/)

Part of [audiorective](https://github.com/audiorective/audiorective).
