#!/usr/bin/env node
// A standalone MCP client for the app's tools: what an agent's host (Claude Code, Codex) does, as a script.
// It starts the @audiorective/mcp stdio server, waits for the app page (opened with ?mcp=<port>) and calls tools.
//
//   node scripts/mcp-client.mjs --port 7788 list
//   node scripts/mcp-client.mjs --port 7788 call get_state
//   node scripts/mcp-client.mjs --port 7788 batch '[{"tool":"set_input","args":{"source":"vox"}},{"tool":"measure","args":{"source":"vox","seconds":20,"wait":false}},{"sleep":22000},{"tool":"measure_result"}]'
//   (a batch step may also be {"sleep": 5000}, to let a run started with wait:false go on)
//
// Options: --port (default 7777), --wait-ms (how long the server waits for a page, default 20000),
// --timeout-ms (per call, default 180000: a 20 s measurement takes about 22 s).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return dflt;
  return argv.splice(i, 2)[1];
};
const port = opt("port", "7777");
const waitMs = opt("wait-ms", "20000");
const timeout = Number(opt("timeout-ms", "180000"));
const [cmd, ...rest] = argv;

const server = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../packages/mcp/dist/cli.js");
const transport = new StdioClientTransport({ command: "node", args: [server, "--port", port, "--wait-ms", waitMs], stderr: "inherit" });
const client = new Client({ name: "auto-pitch-client", version: "0.0.0" });
await client.connect(transport);
// tools/list waits (--wait-ms) for the page to connect; a call before the page is there is refused at once
const { tools: listed } = await client.listTools();
if (!listed.length) {
  console.error("no app page connected: open it with ?mcp=" + port);
  await client.close();
  process.exit(1);
}

const show = (label, r) => {
  const text = (r.content ?? []).map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  console.log(`--- ${label}${r.isError ? " (isError)" : ""}\n${text}`);
};
const call = async (name, args = {}) => show(name, await client.callTool({ name, arguments: args }, undefined, { timeout }));

try {
  if (cmd === "list") {
    for (const t of listed) console.log(`${t.name}\n    ${t.description}\n    ${JSON.stringify(t.inputSchema.properties ?? {})}`);
  } else if (cmd === "call") {
    await call(rest[0], rest[1] ? JSON.parse(rest[1]) : {});
  } else if (cmd === "batch") {
    // a step is {tool, args?} or {sleep: ms}, run in order (a sleep lets a started run go on: pause at 15 s, switch layout at 16 s)
    for (const step of JSON.parse(rest[0])) {
      if (step.sleep) await new Promise((r) => setTimeout(r, step.sleep));
      else await call(step.tool, step.args ?? {});
    }
  } else {
    console.error("usage: mcp-client.mjs [--port N] list | call <tool> [json] | batch <json array of {tool,args} or {sleep}>");
    process.exitCode = 2;
  }
} finally {
  await client.close();
}
