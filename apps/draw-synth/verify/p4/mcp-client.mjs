// A real MCP client for the draw-synth page: starts @audiorective/mcp's stdio server (the way an agent host does), lists the page's tools and
// calls the ones named on the command line. Usage (from the repo root, after `pnpm --filter @audiorective/mcp build`, with the page open on ?mcp):
//   node apps/draw-synth/verify/p4/mcp-client.mjs [--port 7777] list
//   node apps/draw-synth/verify/p4/mcp-client.mjs call set_wave '{"preset":"square"}' call read_wave '{}'
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(path.resolve("packages/mcp/package.json"));
const { Client } = await import(require.resolve("@modelcontextprotocol/sdk/client/index.js"));
const { StdioClientTransport } = await import(require.resolve("@modelcontextprotocol/sdk/client/stdio.js"));

const argv = process.argv.slice(2);
let port = "7777";
if (argv[0] === "--port") {
  port = argv[1];
  argv.splice(0, 2);
}
const transport = new StdioClientTransport({ command: "node", args: [path.resolve("packages/mcp/dist/cli.js"), "--port", port] });
const client = new Client({ name: "draw-synth-verify", version: "0.0.0" });
await client.connect(transport);
try {
  await client.listTools(); // lists first: the server waits for the page to (re)connect
  const status = await client.callTool({ name: "audiorective_status", arguments: {} });
  console.log("# status:", status.content?.[0]?.text?.split("\n")[0]);
  const { tools } = await client.listTools();
  if (argv[0] === "list") for (const t of tools) console.log(`- ${t.name}: ${t.description.slice(0, 110)}`);
  for (let i = 0; i < argv.length; i += 3) {
    if (argv[i] !== "call") break;
    const t0 = Date.now();
    const res = await client.callTool({ name: argv[i + 1], arguments: JSON.parse(argv[i + 2] ?? "{}") }, undefined, { timeout: 120000 });
    console.log(`## ${argv[i + 1]} ${argv[i + 2] ?? ""} (${Date.now() - t0} ms)${res.isError ? " ISERROR" : ""}`);
    console.log(res.content.map((c) => c.text ?? `[${c.type}]`).join("\n"));
  }
} finally {
  await client.close();
}
