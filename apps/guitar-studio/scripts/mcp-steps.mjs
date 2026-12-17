// An MCP client process for the rig: starts the audiorective MCP server (stdio), lists the page's tools, runs a list of tools/call steps, prints each result.
// Usage: node scripts/mcp-steps.mjs [--port 7777] [steps.json]   steps.json = [{ "tool": "read_rig", "args": {} }, ...]; without a file it only lists the tools.
// Open the page first (or right after): http://127.0.0.1:5399/guitar-studio/?mcp  (`?mcp=<port>` for another port).
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const mcpDir = resolve(here, "../../../packages/mcp");
const require = createRequire(resolve(mcpDir, "package.json"));
const sdk = (p) => import(pathToFileURL(require.resolve(`@modelcontextprotocol/sdk/${p}`)).href);
const { Client } = await sdk("client/index.js");
const { StdioClientTransport } = await sdk("client/stdio.js");

const args = process.argv.slice(2);
const pi = args.indexOf("--port");
const port = pi >= 0 ? args.splice(pi, 2)[1] : "7777";
const steps = args[0] ? JSON.parse(readFileSync(args[0], "utf8")) : [];

const transport = new StdioClientTransport({ command: "node", args: [resolve(mcpDir, "dist/cli.js"), "--port", port, "--wait-ms", "60000"] });
const client = new Client({ name: "mcp-steps", version: "1.0.0" });
await client.connect(transport);
const { tools } = await client.listTools();
console.log(`tools (${tools.length}): ${tools.map((t) => t.name).join(", ")}`);
for (const [i, s] of steps.entries()) {
  const t0 = Date.now();
  const r = await client.callTool({ name: s.tool, arguments: s.args ?? {} }, undefined, { timeout: 120000 });
  const text = (r.content ?? []).map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  console.log(`\n#${i + 1} ${s.tool} ${JSON.stringify(s.args ?? {})}  (${Date.now() - t0} ms${r.isError ? ", ERROR" : ""})\n${text}`);
}
await client.close();
