# @audiorective/mcp

Lets an AI agent drive an audiorective page. Your page serves a list of tools through the browser-side `@audiorective/mcp/page`. A stdio MCP server passes the agent's tool calls to that page over a local WebSocket. Use it to let an agent play, edit or inspect a running app.

## Install

Not on npm yet (only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are). Build the server from a checkout of the repository and register it with your agent:

```sh
pnpm --filter @audiorective/mcp build
claude mcp add audiorective -- node <repo>/packages/mcp/dist/cli.js --port 7777   # the server, for your agent
```

`<repo>` is the absolute path of your checkout. The page side (`@audiorective/mcp/page`) is imported from the same workspace package. Once the package is published, this becomes `claude mcp add audiorective -- npx -y @audiorective/mcp --port 7777` for the server and `npm install @audiorective/mcp` for the page side.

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

- The stdio server (`audiorective-mcp`, `dist/cli.js`): relays `tools/list` and `tools/call` to the connected page; holds no app logic.
- `/page`: `connectMcpBridge`, `paramTools` (serve params as tools) and `audioBlockedResult`.
- Ready-made tool lists: `mcpTools` from `@audiorective/daw/mcp` and `rackTools` from `@audiorective/rack/mcp`.
- Only loopback page origins are accepted by default; see the guide for `--allow-origin` and pairing tokens.

## Docs

- [MCP guide](https://audiorective-showroom.vercel.app/docs/mcp/)

Part of [audiorective](https://github.com/audiorective/audiorective).
