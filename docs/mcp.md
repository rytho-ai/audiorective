---
title: MCP
---

`@audiorective/mcp` connects an AI agent (Claude Code, Codex) to an audiorective app running in a browser, and `@audiorective/daw/mcp` gives that agent the same project a person has open: it reads what the person selected, queries the song, applies one compound edit the person can undo in one step, listens to the result and saves. The agent never rewrites the `.dawproject` file; it reads a compact text summary and sends JSON operations.

```
 agent (Claude Code, Codex)
   │  MCP over stdio
   ▼
 server side   @audiorective/mcp          Node process the agent starts; relays tools/list and tools/call
   │  WebSocket (127.0.0.1:7777)
   ▼
 page side     @audiorective/mcp/page     connectMcpBridge(tools, url); runs in the browser, serves any list of tools
                @audiorective/daw/mcp      mcpTools(workspace): the DAW's tools, for an app that has a Workspace
```

`connectMcpBridge` serves any list of `{ name, description, inputSchema, call }`. A synth, a drum machine or a visualizer writes its own tools or serves its params with `paramTools` (see [MCP for an app without the DAW](#mcp-for-an-app-without-the-daw)); a user-patched graph gets its tools from `rackTools` in `@audiorective/rack/mcp` (see [Rack](./rack.md#agent-tools)); a DAW app gets a ready list from `mcpTools`. `@audiorective/mcp/page` is browser-safe.

The DAW tools an agent gets from `mcpTools(workspace)` are on [MCP: DAW Tools](./mcp-daw.md).

## Wire it up

```ts
import { mcpTools } from "@audiorective/daw/mcp";
import { audioBlockedResult, connectMcpBridge, type McpTool } from "@audiorective/mcp/page";

declare const ctx: AudioContext; // the page's context
declare const transport: { play(): void };

const play: McpTool = {
  name: "play",
  description: "Start playback.",
  inputSchema: { type: "object", properties: {} },
  // a tool that makes sound: never hand-write a ctx.state check, audioBlockedResult(ctx) does it
  call: async () => (await audioBlockedResult(ctx)) ?? (transport.play(), { content: "playing" }),
};
const tools = [
  ...mcpTools(workspace, {
    save: (bytes, name) => download(new Blob([bytes]), name), // the page decides where a saved file goes
  }),
  play,
];
const bridge = connectMcpBridge(tools, "ws://127.0.0.1:7777", { audio: ctx }); // reconnects with backoff
// bridge.close() when the page unmounts
```

Pass `audio: ctx` so the agent can tell whether the page can sound, and return `audioBlockedResult(ctx)` from a tool that makes sound (see [Page status](#page-status)).

Run the server and register it with the agent (see `packages/mcp/README.md`). `@audiorective/mcp` is not published to npm yet, so build it from a checkout of this repository (there is no `dist` until you do) and point the agent at the built file; this is what the Staffroom panel shows:

```sh
pnpm --filter @audiorective/mcp build
claude mcp add audiorective -- node <repo>/packages/mcp/dist/cli.js --port 7777
# Codex, in ~/.codex/config.toml:
# [mcp_servers.audiorective]
# command = "node"
# args = ["<repo>/packages/mcp/dist/cli.js", "--port", "7777"]
```

`<repo>` is the absolute path of your checkout. Once the package is published, `npx -y @audiorective/mcp --port 7777` will start the same server without a checkout; until then it fails with a 404 from npm.

Run `node <repo>/packages/mcp/dist/cli.js --help` (`audiorective-mcp --help` once installed) for the command line options. The server reads its command line strictly: an unknown flag or a stray argument prints the usage to stderr and exits with status 2.

`mcpTools(workspace, options?)` returns `readonly McpTool[]` that passes straight to `connectMcpBridge`. A `mcpTools` tool never rejects: bad input, a conflict or a failure comes back as `{ content, isError: true }`. **`McpToolResult.data` never reaches the agent**: put every number or fact the agent must see in `content`, as JSON text.

## MCP for an app without the DAW

`paramTools(params, options?)` turns a processor's params into tools, so an agent can turn any knob of a synth, an effect or a sampler built on `@audiorective/core`. It returns plain `McpTool`s; pass them to `connectMcpBridge`, next to your own tools if you have any.

```ts
import { audioBlockedResult, connectMcpBridge, paramTools, type McpTool, type ParamChange } from "@audiorective/mcp/page";

declare const ctx: AudioContext; // the page's context
declare const transport: { play(): void };

const log: { tool: string; changes: readonly ParamChange[] }[] = []; // your own history list

const play: McpTool = {
  name: "play",
  description: "Start playback.",
  inputSchema: { type: "object", properties: {} },
  // a sound-making tool: `audioBlockedResult(ctx)` is null when the context runs, else the "ask the person to click" error; never hand-write a ctx.state check
  call: async () => (await audioBlockedResult(ctx)) ?? (transport.play(), { content: "playing" }),
};

const tools = paramTools(synth.params, {
  exclude: ["volume"], // the agent can neither read nor write it, not even inside an action
  actions: {
    make_darker: {
      description: "Lower the cutoff by a third.",
      // `current` and the returned patch are typed from synth.params: here cutoff is a number (and `volume` is not there, it is excluded).
      update: (current) => ({ cutoff: Math.max(20, current.cutoff * 0.7) }),
    },
  },
  onChange: (tool, changes) => log.push({ tool, changes }), // [{ name, before, after }]: keep `before` for your own Undo
});
const bridge = connectMcpBridge([...tools, play], "ws://127.0.0.1:7777", { audio: ctx }); // `audio: ctx` is what lets `audiorective_status` report whether the page can sound
// bridge.close() when the page unmounts
```

The agent calls `audiorective_status` first (see [Page status](#page-status)). It gets:

| Tool                  | Input                              | What it does                                                                                                                                            |
| --------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `describe_params`     | none                               | Every readable param: `name`, `label`, current `value`, `min`, `max`, `step`, `unit`, `scale`, `kind` and, for a param with a fixed list, its `choices` |
| `set_params`          | `{ values: { name: value, ... } }` | Writes several params in one call, after checking the whole batch                                                                                       |
| one per `actions` key | none                               | Runs the action's `update` and writes its patch                                                                                                         |

**Validation.** `set_params` checks the whole batch before it writes any value and never clamps; the message names the allowed range or choices so the agent can retry. On a core `Param`, `min` and `max` are metadata that code can write past, so `paramTools` enforces them for the agent. An action's patch is validated the same way, so clamp inside `update`.

**Your own tools.** `paramTools` returns a plain array, so extend it with any `McpTool`:

```ts
const ping: McpTool = {
  name: "ping",
  description: "Check the page is alive.",
  inputSchema: { type: "object", properties: {} },
  call: async () => ({ content: "pong" }),
};
connectMcpBridge([...paramTools(synth.params), ping], "ws://127.0.0.1:7777");
```

Any `call` the page can answer is a tool. Start the server as in [Wire it up](#wire-it-up).

## Bridge protocol

Frames are JSON text. The server sends, the page answers with the same `id`:

| Server to page                                  | Page to server                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `{ "id": 1, "method": "list" }`                 | `{ "id": 1, "result": [{ "name", "description", "inputSchema" }] }`                                             |
| `{ "id": 2, "method": "call", "name", "args" }` | `{ "id": 2, "result": { "content", "isError?", "data?" } }`                                                     |
| `{ "id": 3, "method": "status" }`               | `{ "id": 3, "result": { "v": 1, "page": { "id", "url", "title" }, "audio" } }`                                  |
| anything it cannot serve                        | `{ "id": 2, "error": "message" }`                                                                               |
|                                                 | unsolicited, no `id`: `{ "type": "status", "v": 1, "page", "audio" }` on connect and on each audio state change |

The status frame and the `status` request are additive to the `audiorective.v1` subprotocol: a page that does not send them is still served (the status tool says it is an older page that reports nothing), and a server that does not know them ignores the frame (it has no `id`). Their version is the `v` field.

`connectMcpBridge(tools, url, options?)` from `@audiorective/mcp/page` reconnects by itself. `@audiorective/mcp` accepts one page at a time.

## Page status

The agent has to know which page it drives and whether that page can make sound. The socket answers both, so no app writes it:

- **Identity.** The page sends its `url`, `title` and a random page `id` on connect. Pass `info: () => ({ url, title })` only outside a browser.
- **Audio.** Pass `audio: ctx` and the page reports the context state, and a new status on every `statechange`. A browser keeps a new context `suspended` until the person clicks the page; an agent cannot do that.
- **Status tool.** The server adds `audiorective_status` to the tool list. The agent calls it first, and again when a result looks wrong. URL and title are chosen by the page, so the agent treats them as data.
- **Tools that need sound.** Return `audioBlockedResult(ctx)` when it is not `null`: `const blocked = await audioBlockedResult(engine.ctx); if (blocked) return blocked;`.

```ts
import { audioBlockedResult, connectMcpBridge } from "@audiorective/mcp/page";

declare const ctx: AudioContext;
declare const transport: { play(): void };
const tools = [
  {
    name: "play",
    description: "Start playback.",
    inputSchema: { type: "object", properties: {} },
    call: async () => (await audioBlockedResult(ctx)) ?? (transport.play(), { content: "playing" }),
  },
];
connectMcpBridge(tools, "ws://127.0.0.1:7777", { audio: ctx });
```

**Two pages: the newest wins.** When a second page connects, the server closes the first and the bridge does not reconnect by itself. Show the person a "taken over by another page" state with a button for `bridge.connect()`, and handle it in `options.onReplaced()`.

**Listing before the page connects.** `tools/list` waits up to `--wait-ms` (default 10000) for a page, then answers with an empty list. An empty list means no page is connected yet.

## Security and permissions

The server refuses any page whose **origin** is not allowed, so another web page in the same browser cannot take the DAW page's place. A **pairing token** is optional extra protection, and the app limits what the agent may do with **permissions**.

**Origins.** The server accepts only loopback origins by default (`http://localhost:*`, `http://127.0.0.1:*`, `http://[::1]:*`). Name any other origin of your app with `--allow-origin` (repeatable) or `allowedOrigins` in `PageBridge.listen`. A rejected page sees only a failed connection, so check the server's stderr for the reason.

```sh
claude mcp add audiorective -- node <repo>/packages/mcp/dist/cli.js --port 7777 --allow-origin https://app.example.com
```

**Pairing token (optional, off by default).** Add one when the page is served from a non-loopback origin (a LAN address or a tunnel) or the machine is shared: start the server with `--token <token>`, `AUDIORECTIVE_MCP_TOKEN=<token>` or `--token auto`, then pass the same token to the page:

```ts
declare const token: string; // for example from your bundler's environment variables
connectMcpBridge(tools, "ws://192.168.1.20:7777", { token });
```

**Permissions.** `mcpTools(workspace, { allow })` limits the tools by category. Disallowed tools are not in the tool list; a call for one anyway gets `No tool named "…". This page serves: …`.

| Category     | Tools                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `read`       | `read_project`, `find`, `read_notes`, `read_automation`, `read_device_params`, `listen` (numbers), and an operation marked `readOnly` |
| `edit`       | `apply_edits`, and with `author` also `undo` and `select`                                                                             |
| `export`     | `save_as`, `export_midi`, `export_stems`, and the audio of `listen` (`audio: true`, when the app also passes `listenAudio`)           |
| `operations` | `run_operation` for the app's operations that change the project                                                                      |

`listen` with `audio: true` sends the song itself to the agent's model, so it returns sound only when `allow` has both `read` and `export` and the app passed `listenAudio`. The default is all four categories. `allow: ["read"]` lets the agent look and run `readOnly` operations, nothing else: `run_operation` stays listed and refuses an operation that changes the project with a plain sentence. An unknown category name throws.

| Message or result                                                                    | Cause                                                                    | Fix                                                                                |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `allowedOrigins entry "…" is not an origin. Use …`                                   | An `allowedOrigins` or `--allow-origin` value is a path, `*` or a host   | Use `scheme://host`, `scheme://host:port` or `scheme://host:*`                     |
| `The pairing token must be at least 22 characters…`                                  | `--token`, `token` or `AUDIORECTIVE_MCP_TOKEN` is too short or malformed | Use `--token auto`, or 22 or more of `A-Za-z0-9_-`                                 |
| `connectMcpBridge: token must be at least 22 characters…`                            | The page's `token` option is malformed                                   | Pass the token the server requires                                                 |
| `mcpTools: unknown permission "…" in allow. Use …`                                   | `allow` holds a name that is not a category                              | Use `read`, `edit`, `export` or `operations`                                       |
| `mcpTools: author must be a non-empty string.`                                       | `author` is empty, blank or not a string                                 | Pass a name such as `"drums-agent"`, or leave it out                               |
| `mcpTools: listenAudio.maxSeconds must be a finite number greater than 0.`           | `listenAudio.maxSeconds` is missing, zero, negative, NaN or infinite     | Pass the longest audio, in seconds, that `listen` may return                       |
| `This app does not let the agent run operation "…" because it changes the project …` | `run_operation` with `allow` lacking `operations`                        | Tell the person; the app owner adds `operations` to `allow` if the agent may do it |
| `This app does not let the agent read through operation "…" …`                       | A `readOnly` operation with `allow` lacking `read`                       | Tell the person; the app owner adds `read`                                         |
| `No tool named "…". This page serves: …`                                             | The tool is outside `allow`, or does not exist                           | Use a listed tool; ask the person if the action needs a wider `allow`              |

## Reference

### Server

<!-- api: mcp createMcpServer PageBridge AudiorectiveMcpOptions createToken STATUS_TOOL REPLACED_CODE BridgeStatus PageSnapshot PreviousPage BridgeToolInfo BridgeToolResult -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/mcp. Edit the JSDoc in packages/mcp/src, not this block. -->

An MCP server whose tools are whatever the connected page serves. It holds no DAW logic and only relays `tools/list` and `tools/call`. Connect it to a transport. `tools/list` waits up to `bridge.waitMs` for a page, then answers with an empty list; a page that is connected but fails to answer makes it fail with that message. The server declares `tools.listChanged` and sends `notifications/tools/list_changed` when a page connects or disconnects. It adds the `audiorective_status` tool (`STATUS_TOOL`) to the list, first, and hides a page tool of that name; it answers when no page is connected too. The status result is text plus `structuredContent`: `{ statusVersion, connected, current, connections, previous, changedSinceLastCheck }`, where `changedSinceLastCheck` is true when the page connection differs from the one the agent last read. `tools/call` without a page returns an error at once.

```typescript fragment: generated from the declarations
function createMcpServer(bridge: PageBridge): Server;
```

The WebSocket side: accepts one page at a time (the newest) and relays `list` and `call` frames to it. A second page closes the first with `REPLACED_CODE`. A request that is not a WebSocket upgrade (a browser tab, `curl`) gets `426 Upgrade Required` and the connection closes. The server listens on `127.0.0.1` only unless `host` says otherwise.

```typescript fragment: generated from the declarations
class PageBridge {
  readonly token: string | undefined;
  readonly waitMs: number;
  static listen(
    options?: Pick<AudiorectiveMcpOptions, "port" | "host" | "timeoutMs" | "waitMs" | "allowedOrigins" | "allowMissingOrigin" | "token" | "log">,
  ): Promise<PageBridge>;
  get port(): number;
  get connected(): boolean;
  onChange(listener: () => void): () => void;
  waitForPage(ms: number): Promise<boolean>;
  status(fresh?: boolean): Promise<BridgeStatus>;
  list(): Promise<BridgeToolInfo[]>;
  call(name: string, args: unknown): Promise<BridgeToolResult>;
  close(): Promise<void>;
}
```

| Member          | What it does                                                                                                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`         | The pairing token a page must offer to connect, or undefined when the server does not require one.                                                                                                                                                |
| `waitMs`        | How long `tools/list` waits for a page, in ms.                                                                                                                                                                                                    |
| `listen()`      | Starts the WebSocket server on `options.port` (default 7777) bound to `options.host` (default `127.0.0.1`); rejects when the port is taken or when `allowedOrigins` holds an entry that is not an origin or `token` is not a valid pairing token. |
| `port`          | The port the server listens on (useful when `port: 0` picked a free one).                                                                                                                                                                         |
| `connected`     | True while a page is connected.                                                                                                                                                                                                                   |
| `onChange()`    | Calls `listener` whenever a page connects or the current page disconnects. Returns an unsubscribe function.                                                                                                                                       |
| `waitForPage()` | Resolves true once a page is connected, or false after `ms`.                                                                                                                                                                                      |
| `status()`      | What is known of the current and the previous page. With `fresh`, first asks a page that speaks status for its live state (2 s at most).                                                                                                          |
| `list()`        | Asks the connected page for its tool list; rejects when no page is connected or it does not answer within `timeoutMs` ms.                                                                                                                         |
| `call()`        | Calls tool `name` on the connected page with `args`; rejects when no page is connected or it does not answer within `timeoutMs` ms.                                                                                                               |
| `close()`       | Terminates the page socket and closes the server; resolves once the server is closed.                                                                                                                                                             |

```typescript fragment: generated from the declarations
type AudiorectiveMcpOptions = {
  port?: number;
  host?: string;
  timeoutMs?: number;
  waitMs?: number;
  allowedOrigins?: readonly string[];
  allowMissingOrigin?: boolean;
  token?: string;
  log?: (line: string) => void;
};
```

| Member               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `port`               | WebSocket port the page connects to. Default 7777; 0 picks a free one (see `port`).                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `host`               | Interface to listen on. Default 127.0.0.1: only pages on this machine can connect.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `timeoutMs`          | How long to wait for the page to answer one call, in ms. Default 120000 (renders are slow).                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `waitMs`             | How long `tools/list` waits for a page to connect before answering with an empty list, in ms. Default 10000.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `allowedOrigins`     | Origins a page may connect from: exact origins (`https://app.example.com`) or `scheme://host:*` for any port. A handshake from any other origin gets HTTP 403 before a frame is exchanged, so a web page the person happens to have open cannot take the DAW page's place or read the agent's tool arguments. Default `DEFAULT_ALLOWED_ORIGINS`: `http`, on `localhost`, `127.0.0.1` and `[::1]`, any port. That is the safest default an app on a dev server can use without configuration; an app served from another origin names it here. |
| `allowMissingOrigin` | Accept a handshake that has no `Origin` header. Default false: browsers always send one, so a missing one means a script or tool, which the origin check cannot judge. Turn it on only for a non-browser client you started yourself.                                                                                                                                                                                                                                                                                                         |
| `token`              | An optional pairing token (defence in depth on top of the origin check). Default: none, and a page from an allowed origin connects without one. When set (22 or more characters of letters, digits, `_` and `-`; `createToken()` makes one), a page must offer it as `connectMcpBridge(tools, url, { token })`. Use it when the page is served from a non-loopback origin or the machine is shared.                                                                                                                                           |
| `log`                | Receives one line for each rejected handshake (it names the rejected origin, never the token). Default: `console.error`.                                                                                                                                                                                                                                                                                                                                                                                                                      |

A new random pairing token: 256 bits from the system's secure random source, as 43 URL-safe characters.

```typescript fragment: generated from the declarations
function createToken(): string;
```

The name of the status tool the server itself adds to the page's tool list. A page tool with the same name is hidden by it.

```typescript fragment: generated from the declarations
STATUS_TOOL = "audiorective_status";
```

The WebSocket close code the server sends to a page that a newer page replaced. `connectMcpBridge` does not reconnect on it.

```typescript fragment: generated from the declarations
REPLACED_CODE = 4000;
```

The status tool's data: the current page, how many pages have connected, and the page it replaced, if any.

```typescript fragment: generated from the declarations
type BridgeStatus = {
  connected: boolean;
  current: PageSnapshot | null;
  connections: number;
  previous: PreviousPage | null;
};
```

| Member        | What it does                                                                       |
| ------------- | ---------------------------------------------------------------------------------- |
| `connected`   | Whether a page is connected now.                                                   |
| `current`     | The current page, or null.                                                         |
| `connections` | How many page connections this server has seen (a reload or a second tab counts).  |
| `previous`    | The page that was current before this one (replaced, reloaded or closed), or null. |

What the server knows of one connected page: who it is (as the page said), when it connected and its audio state.

```typescript fragment: generated from the declarations
type PageSnapshot = {
  page: BridgePageInfo;
  reported: boolean;
  audio: BridgeAudioState;
  connectedAt: number;
};
```

| Member        | What it does                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `page`        | Page-reported identity; `reported` is false for a page that never sent a status (an older `connectMcpBridge`), and id/url/title are empty. |
| `reported`    | Whether the page has reported a status.                                                                                                    |
| `audio`       | The page's audio state; `unknown` until it reports one.                                                                                    |
| `connectedAt` | Epoch ms when this page's socket connected.                                                                                                |

A page that is no longer current, with when and why it ended.

```typescript fragment: generated from the declarations
type PreviousPage = PageSnapshot & {
  endedAt: number;
  endedBy: "replaced" | "disconnected";
};
```

| Member        | What it does                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `page`        | Page-reported identity; `reported` is false for a page that never sent a status (an older `connectMcpBridge`), and id/url/title are empty. |
| `reported`    | Whether the page has reported a status.                                                                                                    |
| `audio`       | The page's audio state; `unknown` until it reports one.                                                                                    |
| `connectedAt` | Epoch ms when this page's socket connected.                                                                                                |
| `endedAt`     | Epoch ms when it stopped being current.                                                                                                    |
| `endedBy`     | `replaced` when a newer page took over, `disconnected` when it closed.                                                                     |

One tool as the page reports it.

```typescript fragment: generated from the declarations
type BridgeToolInfo = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};
```

| Member        | What it does                                                             |
| ------------- | ------------------------------------------------------------------------ |
| `name`        | Unique tool identifier used in bridge calls; matched exactly.            |
| `description` | Human-readable usage guidance advertised to MCP clients.                 |
| `inputSchema` | JSON Schema describing accepted arguments; an object schema is expected. |

What the page returns for a call.

```typescript fragment: generated from the declarations
type BridgeToolResult = {
  content: string;
  isError?: boolean;
  audio?: {
    mimeType: string;
    base64: string;
  };
};
```

| Member    | What it does                                                     |
| --------- | ---------------------------------------------------------------- |
| `content` | Text returned to the MCP client; may encode structured data.     |
| `isError` | Whether the result represents a tool failure; defaults to false. |
| `audio`   | Optional inline audio payload; omitted for text-only results.    |

<!-- /api -->

### Page bridge

<!-- api: mcp/page connectMcpBridge McpBridgeOptions McpBridgeSocket McpAudioContext McpPageInfo McpTool McpToolResult audioBlockedResult BridgeAudioState BridgePageInfo BridgePageStatus -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/mcp. Edit the JSDoc in packages/mcp/src, not this block. -->

Serve `tools` to an agent server over a WebSocket, and keep the connection alive (it reconnects with backoff). Returns `{ close(), connect() }`: call `close()` when the page unmounts, and `connect()` to take the connection back after the server replaced this page (`onReplaced`). A `WebSocket` constructor that throws (a bad URL) is reported as `onStatus(false)` and retried like any failed connection. Frames are JSON. The page also sends `{ type: "status", v, page, audio }` on connect and when its audio state changes. The server sends `{ id, method: "list" }` and `{ id, method: "call", name, args }`; the page answers `{ id, result }` (`list`: `[{ name, description, inputSchema }]`; `call`: an `McpToolResult`) or `{ id, error: string }`.

```typescript fragment: generated from the declarations
function connectMcpBridge(
  tools: readonly McpTool[],
  url: string,
  options?: McpBridgeOptions,
): {
  close(): void;
  connect(): void;
};
```

```typescript fragment: generated from the declarations
type McpBridgeOptions = Readonly<{
  WebSocket?: new (url: string, protocols?: string[]) => McpBridgeSocket;
  reconnectMs?: number;
  maxReconnectMs?: number;
  onStatus?: (connected: boolean) => void;
  onReplaced?: () => void;
  token?: string;
  audio?: McpAudioContext | (() => McpAudioContext | undefined);
  info?: () => McpPageInfo;
}>;
```

| Member           | What it does                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WebSocket`      | Default: the global `WebSocket`.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `reconnectMs`    | First reconnect delay in ms. Default 500; it doubles after each failure.                                                                                                                                                                                                                                                                                                                                                         |
| `maxReconnectMs` | Longest reconnect delay in ms. Default 10000.                                                                                                                                                                                                                                                                                                                                                                                    |
| `onStatus`       | Called with `true` when the server connects and `false` when it goes away.                                                                                                                                                                                                                                                                                                                                                       |
| `onReplaced`     | Called when the server closed this page because a newer page connected (close code 4000). The bridge then stays closed and does not reconnect, so two open pages do not take turns replacing each other; call `connect()` on the handle to take the connection back.                                                                                                                                                             |
| `token`          | The pairing token, only for a server that requires one (`--token`, `AUDIORECTIVE_MCP_TOKEN` or the `token` option; a default server needs none). It travels as a WebSocket subprotocol, not in the URL. Without the right token such a server refuses the page with HTTP 403 and the page only sees a failed connection (`onStatus(false)`, retried with backoff). Throws when it is not 22 or more letters, digits, `_` or `-`. |
| `audio`          | The page's `AudioContext`, or a function that returns it (when it is created later; return `undefined` until then). The bridge tells the server whether it is `running` or `suspended` and keeps that current, so the agent can see that the page cannot sound yet. Without it the audio state is `unknown`.                                                                                                                     |
| `info`           | Where the page's URL and title come from. Default: `location.href` and `document.title` when those globals exist. For tests and non-browser hosts.                                                                                                                                                                                                                                                                               |

What `connectMcpBridge` accepts of a WebSocket: the browser's `WebSocket` or a compatible class.

```typescript fragment: generated from the declarations
type McpBridgeSocket = {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
};
```

| Member      | What it does                                                                      |
| ----------- | --------------------------------------------------------------------------------- |
| `onopen`    | Connection-open callback installed by the bridge; null when unset.                |
| `onmessage` | Incoming-frame callback installed by the bridge; null when unset.                 |
| `onclose`   | Connection-close callback installed by the bridge; null when unset.               |
| `onerror`   | Socket-error callback installed by the bridge; null when unset.                   |
| `send`      | Sends one JSON text frame to the agent server; may throw if the socket is closed. |
| `close`     | Closes this socket; the bridge decides whether to reconnect.                      |

What the bridge needs of an `AudioContext`: its `state`, and `statechange` events when it has them. A real `AudioContext` fits.

```typescript fragment: generated from the declarations
type McpAudioContext = {
  readonly state: string;
  addEventListener?(type: "statechange", listener: () => void): void;
  removeEventListener?(type: "statechange", listener: () => void): void;
  resume?(): Promise<void>;
};
```

| Member                | What it does                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `state`               | `running`, `suspended`, `closed` or (Safari) `interrupted`.                                       |
| `addEventListener`    | Lets the bridge hear the state change; without it the state is read when the status is asked for. |
| `removeEventListener` | Stops listening when the bridge closes.                                                           |
| `resume`              | Used by `audioBlockedResult` to try once before it reports the audio as blocked.                  |

What `McpBridgeOptions.info` returns.

```typescript fragment: generated from the declarations
type McpPageInfo = {
  url?: string;
  title?: string;
};
```

| Member  | What it does      |
| ------- | ----------------- |
| `url`   | The page's URL.   |
| `title` | The page's title. |

One thing an agent can do in the app. Transport-neutral: the bridge, a test or plain code calls it the same way. `mcpTools` from `@audiorective/daw/mcp` returns a structurally identical type, so its tools pass straight to `connectMcpBridge`.

```typescript fragment: generated from the declarations
type McpTool = Readonly<{
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
  call(args: unknown): Promise<McpToolResult>;
}>;
```

| Member        | What it does                                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | Unique tool identifier the agent calls; matched exactly.                                                                                       |
| `description` | Plain-language purpose and argument guidance exposed to the agent.                                                                             |
| `inputSchema` | JSON Schema (type `"object"`) of the arguments.                                                                                                |
| `call`        | Should not reject: report bad arguments and failures as `{ isError: true }` results the agent can read. A rejection is sent as an error frame. |

What a tool hands back: text the agent reads, whether it failed, and optional sound.

```typescript fragment: generated from the declarations
type McpToolResult = Readonly<{
  content: string;
  isError?: boolean;
  data?: unknown;
  audio?: Readonly<{
    mimeType: string;
    base64: string;
  }>;
}>;
```

| Member    | What it does                                                                                                                                                                                                |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content` | The only text the agent receives. Put every number or fact the agent must see here, as JSON text; `data` does not reach it.                                                                                 |
| `isError` | `true` when the call did nothing useful: bad input, a conflict, a rejection or a failure. `content` says why.                                                                                               |
| `data`    | The same facts as `content`, as a plain value, for in-page code that calls the tool directly (a test, a UI). Never sent to the agent: the server drops it, so a number only here is invisible to the agent. |
| `audio`   | Sound for the agent to hear, sent next to `content` as an MCP audio block.                                                                                                                                  |

The standard answer for a tool that needs sound: `null` when the context is running, otherwise an `isError` result that says the browser holds audio paused until the person clicks the page, and tells the agent to ask them. It tries `resume()` once and waits `waitMs` (default 250) first, because a page that already had a gesture resumes at once. An agent cannot make the click itself.

```typescript fragment: generated from the declarations
function audioBlockedResult(
  ctx: McpAudioContext | undefined,
  options?: {
    waitMs?: number;
  },
): Promise<{
  content: string;
  isError: true;
  data: {
    audio: BridgeAudioState;
  };
} | null>;
```

What the page's `AudioContext` is doing, as the page reports it. `unknown` means the app gave the bridge no context.

```typescript fragment: generated from the declarations
type BridgeAudioState = "running" | "suspended" | "interrupted" | "closed" | "unknown";
```

Who the page is, as the page reports it. A page chooses these strings, so the agent treats them as data.

```typescript fragment: generated from the declarations
type BridgePageInfo = {
  id: string;
  url: string;
  title: string;
};
```

| Member  | What it does                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------- |
| `id`    | Random identifier of this page's bridge, stable across its reconnects; a different id means a different page (or a reload). |
| `url`   | `location.href` of the page; empty when the page has no `location`.                                                         |
| `title` | `document.title` of the page; empty when the page has no `document`.                                                        |

The page's status: its identity and its audio state.

```typescript fragment: generated from the declarations
type BridgePageStatus = {
  v: number;
  page: BridgePageInfo;
  audio: BridgeAudioState;
};
```

| Member  | What it does                     |
| ------- | -------------------------------- |
| `v`     | Frame version, `STATUS_VERSION`. |
| `page`  | Who the page is.                 |
| `audio` | Whether the page can make sound. |

<!-- /api -->

### Param tools

<!-- api: mcp/page paramTools ParamToolsOptions ParamToolsError ParamAction ParamChange ParamLike ParamLikeCheck ParamLikeRegistry ParamValues -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/mcp. Edit the JSDoc in packages/mcp/src, not this block. -->

Tools over a processor's params, for an app that has no DAW: `describe_params` (names, labels, current values, `min`, `max`, `step`, `unit`, `scale`, `kind` and `choices`), `set_params` (`{ values: { name: value } }`) and one zero-argument tool per entry of `actions`. Pass the array to `connectMcpBridge`, next to your own `McpTool`s if you have any. `set_params` validates the whole patch before writing: an unknown or excluded name, a value of the wrong type, a number that is not finite or lies outside `min`..`max` (inclusive; an absent bound is unbounded) and a value outside `choices` are refused with an `isError` result that names the allowed range or choices. Nothing is written and nothing is clamped. Writes go through `param.value`, so `validate` and `bind` apply; if one throws mid-batch the earlier writes are restored and the failure is reported.

```typescript fragment: generated from the declarations
function paramTools<P extends ParamLikeRegistry, E extends keyof P & string = never>(params: P, options?: ParamToolsOptions<P, E>): McpTool[];
```

Options of `paramTools`. All optional.

```typescript fragment: generated from the declarations
type ParamToolsOptions<P, E extends keyof P & string = never> = Readonly<{
  exclude?: readonly E[];
  actions?: Readonly<Record<string, ParamAction<ParamValues<Omit<P, E>>>>>;
  onChange?: (tool: string, changes: readonly ParamChange[]) => void;
}>;
```

| Member     | What it does                                                                                                                                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exclude`  | Registry names the agent can neither read nor write; refused inside actions too. A name that is not in the registry throws `ParamToolsError`. Default none.                                                                                                      |
| `actions`  | Extra tools, keyed by tool name (not `describe_params` or `set_params`). `update` is typed from the registry's value types.                                                                                                                                      |
| `onChange` | Called once per successful `set_params` or action call that changed something, with the tool name and every param it changed (before and after, native units), so an app can keep a history to undo. Not called for refused calls. Exceptions in it are ignored. |

Thrown by `paramTools` when its options are wrong: an `exclude` or action name that clashes or names no param. Fix the call; nothing is served.

```typescript fragment: generated from the declarations
class ParamToolsError extends Error {
  constructor(message: string);
}
```

A named agent action that changes several params at once; becomes its own zero-argument tool.

```typescript fragment: generated from the declarations
type ParamAction<V> = Readonly<{
  description: string;
  update: (current: Readonly<V>) => Partial<V>;
}>;
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `description` | What the action does, shown to the agent.                                                                                                                                                                                                                                                                                                                                                               |
| `update`      | Returns the new values (native units) from the current ones. `current` has every readable param (not the excluded ones). The patch is validated exactly like `set_params`: a value outside `min`..`max` or `choices` is refused, never clamped, and the agent gets the allowed range in the error. Clamp inside `update` (for example `Math.max(20, current.cutoff * 0.7)`) so the action always lands. |

One agent write to one param: registry key and native-unit values before and after.

```typescript fragment: generated from the declarations
type ParamChange = Readonly<{
  name: string;
  before: unknown;
  after: unknown;
}>;
```

| Member   | What it does                                                             |
| -------- | ------------------------------------------------------------------------ |
| `name`   | The param's key in the registry.                                         |
| `before` | The value before the write, in the param's native unit; keep it to undo. |
| `after`  | The value after the write, as the param reports it.                      |

What `paramTools` needs of a param: a core `Param` (or `SchedulableParam`) fits as is, and so does any object with a `value`. Reading and writing go through `value`, so the param's own `validate` and `bind` apply.

```typescript fragment: generated from the declarations
type ParamLike<T> = {
  value: T;
  readonly label?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly choices?: readonly T[];
  readonly unit?: string;
  readonly scale?: string;
  readonly kind?: string;
  check?(value: unknown): ParamLikeCheck;
};
```

| Member    | What it does                                                                                                                                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `value`   | Current value in the param's native unit; assigning it must throw to refuse (as `Param.value` does when `validate` or `choices` refuses).                                                                                                              |
| `label`   | Display name shown to the agent; the registry key is shown when absent.                                                                                                                                                                                |
| `min`     | Inclusive lower bound of a numeric value, in the native unit. Enforced by `set_params`; absent means unbounded below.                                                                                                                                  |
| `max`     | Inclusive upper bound of a numeric value, in the native unit. Enforced by `set_params`; absent means unbounded above.                                                                                                                                  |
| `step`    | Increment hint shown to the agent; not enforced.                                                                                                                                                                                                       |
| `choices` | The only values a non-numeric param accepts; enforced by `set_params`. Absent means any value of the current type.                                                                                                                                     |
| `unit`    | Free-text unit of the value (`"Hz"`, `"s"`); shown to the agent by `describe_params`.                                                                                                                                                                  |
| `scale`   | How a control travels from `min` to `max` (`"linear"` or `"log"`); shown to the agent by `describe_params`.                                                                                                                                            |
| `kind`    | What kind of control it is (`"number"`, `"choice"`, `"toggle"`, `"other"`); shown to the agent by `describe_params`.                                                                                                                                   |
| `check`   | Asks whether a value would be accepted, without writing it. When present, `set_params` and actions validate through it and use its `message` as the refusal (core's `Param.check`); when absent they apply the `min`, `max` and `choices` rules above. |

The answer of `ParamLike.check`: accepted with the value to write, or refused with the reason shown to the agent.

```typescript fragment: generated from the declarations
type ParamLikeCheck =
  | {
      readonly ok: true;
      readonly value: unknown;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };
```

A registry of params keyed by name: core's `AudioProcessor['params']`.

```typescript fragment: generated from the declarations
type ParamLikeRegistry = Readonly<Record<string, ParamLike<any>>>;
```

The value type of each param in a registry: `{ cutoff: number; waveform: "sine" | "saw" }` for `{ cutoff: Param<number>; waveform: Param<"sine" | "saw"> }`.

```typescript fragment: generated from the declarations
type ParamValues<P> = {
  readonly [K in keyof P & string]: P[K] extends ParamLike<infer T> ? T : never;
};
```

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/mcp`

```text
values: PageBridge, REPLACED_CODE, STATUS_TOOL, createMcpServer, createToken
types: AudiorectiveMcpOptions, BridgeStatus, BridgeToolInfo, BridgeToolResult, PageSnapshot, PreviousPage
```

### `@audiorective/mcp/page`

```text
values: ParamToolsError, audioBlockedResult, connectMcpBridge, paramTools
types: BridgeAudioState, BridgePageInfo, BridgePageStatus, McpAudioContext, McpBridgeOptions, McpBridgeSocket,
  McpPageInfo, McpTool, McpToolResult, ParamAction, ParamChange, ParamLike, ParamLikeCheck, ParamLikeRegistry,
  ParamToolsOptions, ParamValues
```

## Common errors

| Message or result                                                                         | Cause                                                                                                                     | Fix                                                                       |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `paramTools: exclude names "…", which is not a param.`                                    | `exclude` has a name that is not a key of the params passed                                                               | Fix the spelling; read the keys of `processor.params`                     |
| `paramTools: an action cannot be named "…"`                                               | An `actions` key is `describe_params` or `set_params`                                                                     | Rename the action                                                         |
| `<name>: … is outside 20 to 20000 (inclusive); nothing is clamped.` (result to the agent) | `set_params` or an action wrote a number outside `min`..`max`, or a value outside `choices`                               | The agent retries inside the range; an action clamps in `update`          |
| `status: "conflict"` from `apply_edits` or `listen`                                       | The project changed after `expectedVersion` was read                                                                      | Call `read_project`, re-plan with the new `version`, send again           |
| `This app did not provide a save handler…`                                                | `mcpTools` was created without `options.save`                                                                             | Pass `save: (bytes, name) => …` to `mcpTools`                             |
| `No audiorective page is connected…`                                                      | The MCP server has no page                                                                                                | Open the app with `connectMcpBridge` pointing at the server's port        |
| `The page did not answer within … ms.`                                                    | The page is busy or hung, or a render is longer than the timeout                                                          | Retry with a shorter range                                                |
| `Operation "…" is read-only and cannot change the project.`                               | A read-only operation of the app tried to edit                                                                            | App bug: it must drop `readOnly` or stop writing; report it to the person |
| `No operation named "…". Available: …`                                                    | `run_operation` with a name `read_project` does not list                                                                  | Use a listed name                                                         |
| `Operation "…": args has unknown field "…"; allowed: …`                                   | `run_operation` args use a field the operation's `input` does not list                                                    | Send only the listed fields (the error includes the schema)               |
| `… gives atBeat … and atSeconds …, which disagree: …`                                     | An `apply_edits` position has both `atBeat` and `atSeconds` and they name different moments at the tempo map of that step | Give one of them, or make them agree                                      |
| `Edit needs a clip selector such as { clipId: "…" }.`                                     | An `apply_edits` operation gave `clip` as a bare ID string or left it out                                                 | Send `clip: { clipId: "<id>" }` (or `{ fromCopy: "<as name>" }`)          |
| `… has unknown field "…"; allowed: …`                                                     | An `apply_edits` operation, `clip`, `range` or note has a field its type does not take                                    | Use the listed fields                                                     |
