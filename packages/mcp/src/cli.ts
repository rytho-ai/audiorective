#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseArgs, USAGE } from "./cli-args";
import { PageBridge, createMcpServer, createToken } from "./index";

function readWaitMs(raw: string | undefined): number {
  if (raw === undefined) return 10_000;
  const ms = Number(raw);
  if (!Number.isFinite(ms) || ms < 0) {
    console.error(`audiorective-mcp: --wait-ms needs a number of milliseconds, got "${raw}".`);
    process.exit(2);
  }
  return ms;
}

function readPort(raw: string | undefined): number {
  if (raw === undefined) return 7777;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`audiorective-mcp: --port needs a number from 0 to 65535, got "${raw}".`);
    process.exit(2);
  }
  return port;
}

const args = parseArgs(process.argv.slice(2));
if (args.kind === "help") {
  console.log(USAGE);
  process.exit(0);
}
if (args.kind === "error") {
  console.error(`audiorective-mcp: ${args.message}.\n${USAGE}`);
  process.exit(2);
}
const { origins } = args;
const rawToken = args.token || process.env.AUDIORECTIVE_MCP_TOKEN || undefined;
const givenToken = rawToken === "auto" ? createToken() : rawToken;
const bridge = await PageBridge.listen({
  port: readPort(args.port),
  waitMs: readWaitMs(args.waitMs),
  ...(origins.length ? { allowedOrigins: origins } : {}),
  allowMissingOrigin: args.allowMissingOrigin,
  token: givenToken,
}).catch((error: Error) => {
  console.error(`audiorective-mcp: cannot start (${error.message}). Pick another port with --port, or fix the option named above.`);
  process.exit(1);
});
console.error(`audiorective-mcp: waiting for a page at ws://127.0.0.1:${bridge.port}`);
if (bridge.token !== undefined)
  console.error(
    rawToken === "auto"
      ? `audiorective-mcp: pairing token: ${bridge.token}\naudiorective-mcp: pass it as connectMcpBridge(tools, url, { token }).`
      : "audiorective-mcp: a pairing token is required; pass it as connectMcpBridge(tools, url, { token }).",
  );
await createMcpServer(bridge).connect(new StdioServerTransport());
