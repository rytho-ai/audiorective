// A small MCP client for the P7 check. It starts the @audiorective/mcp relay itself (stdio), waits for the RACK page
// (opened with ?mcp=<port>), runs a scenario file through real `tools/call` requests and prints every request/response.
//
//   node measure/p7-mcp-client.mjs <scenario.json|exercise|build> [port]
//
// A scenario is [{ "tool": "name", "args": {...}, "note": "why", "expect": "ok"|"refuse" }, ...]. Built-in: `exercise`, `build`.
import { Client } from "../../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import { StdioClientTransport } from "../../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const which = process.argv[2] ?? "exercise";
const port = process.argv[3] ?? "7792";
const cli = fileURLToPath(new URL("../../../packages/mcp/dist/cli.js", import.meta.url));

const T = (tool, args = {}, note = "", expect = "ok") => ({ tool, args, note, expect });
const SCENARIOS = {
  // every tool once, plus refusals
  exercise: [
    T("audiorective_status", {}, "relay's own tool: which page, can it sound"),
    T("engine_state", {}, "plain words on whether sound can start"),
    T("list_module_types", {}, "module catalogue"),
    T("list_patches", {}, "factory and saved"),
    T("load_factory_patch", { id: "bass" }, "factory patch"),
    T("read_patch", {}, "read it back"),
    T("set_param", { param: "m6.cutoff", value: 900 }, "library-generated: set one knob (id from read_patch)"),
    T("set_param", { param: "m6.cutoff", value: 50000 }, "refusal: out of range", "refuse"),
    T("set_param", { param: "m99.cutoff", value: 5 }, "refusal: no such module", "refuse"),
    T("set_clock", { tempo: 96, run: true }, "tempo and run"),
    T("set_clock", { tempo: 900 }, "refusal: tempo out of range", "refuse"),
    T("new_patch", { name: "Exercise" }, "empty rack"),
    T("add_module", { type: "vco" }, "add"),
    T("add_module", { type: "vcf", params: { cutoff: 1500 } }, "add with params"),
    T("add_module", { type: "echo" }, "add"),
    T("add_module", { type: "theremin" }, "refusal: unknown type", "refuse"),
    T("move_module", { id: "m1", row: 1, slot: 0 }, "move"),
    T("move_module", { id: "m42", row: 0, slot: 0 }, "refusal: no such module", "refuse"),
    T("connect", { from: "m1.saw", to: "m2.in" }, "connect"),
    T("connect", { from: "m2.lp", to: "m3.in" }, "connect"),
    T("connect", { from: "m3.outl", to: "m2.in" }, "loop through ECHO is allowed"),
    T("connect", { from: "m2.lp", to: "m1.fm" }, "refusal: feedback loop with no delay in it", "refuse"),
    T("connect", { from: "m2.in", to: "m1.voct" }, "refusal: output expected", "refuse"),
    T("connect", { from: "m1.saw", to: "m2.nope" }, "refusal: no such jack", "refuse"),
    T("connect", { from: "m1.saw", to: "m2.in" }, "refusal: duplicate", "refuse"),
    T("connect", { from: "m3.outr", to: "m2.cutoff", depth: -0.5 }, "a cable with a depth"),
    T("disconnect", { from: "m3.outl", to: "m2.in" }, "disconnect (the loop cable through ECHO)"),
    T("disconnect", { from: "m1.saw", to: "m9.in" }, "refusal: no such cable", "refuse"),
    T("remove_module", { id: "m3" }, "remove"),
    T("undo", {}, "undo the remove"),
    T("redo", {}, "redo it"),
    T("listen", { ms: 300 }, "refusal: listen on a patch with no OUT", "refuse"),
    T("save_patch", { name: "Exercise" }, "save"),
    T("list_patches", {}, "saved patch shows up"),
    T("load_patch", { id: "nope" }, "refusal: unknown saved id", "refuse"),
    T("load_factory_patch", { id: "nope" }, "refusal: unknown factory id", "refuse"),
    T("load_factory_patch", { id: "bass" }, "a patch that sounds"),
    T("listen", { ms: 800 }, "listen to it"),
    T("listen", { ms: 50 }, "refusal: ms out of range", "refuse"),
    T("undo", {}, "undo the load"),
  ],
  // an agent's build from an empty rack, with tools only
  build: [
    T("audiorective_status", {}),
    T("engine_state", {}),
    T("new_patch", { name: "Agent bass" }),
    T("add_module", { type: "seq" }),
    T("add_module", { type: "vco" }),
    T("add_module", { type: "vcf" }),
    T("add_module", { type: "env" }),
    T("add_module", { type: "vca" }),
    T("add_module", { type: "out" }),
    T("connect", { from: "m1.cv", to: "m2.voct" }),
    T("connect", { from: "m1.gate", to: "m4.gate" }),
    T("connect", { from: "m2.saw", to: "m3.in" }),
    T("connect", { from: "m3.lp", to: "m5.in" }),
    T("connect", { from: "m4.env", to: "m5.cv" }),
    T("connect", { from: "m4.env", to: "m3.cutoff" }),
    T("connect", { from: "m5.out", to: "m6.l" }),
    T("connect", { from: "m5.out", to: "m6.r" }),
    T("set_clock", { tempo: 100, run: true }),
    ...Object.entries({ "m3.cutoff": 500, "m3.cvamt": 0.8, "m3.reso": 8, "m4.decay": 0.3, "m4.sustain": 0.2, "m5.level": 0, "m6.volume": 0.5 }).map(
      ([param, value]) => T("set_param", { param, value }),
    ),
    T("read_patch"),
    T("listen", { ms: 800 }),
    T("save_patch", { name: "Agent bass" }),
  ],
};

const steps = SCENARIOS[which] ?? JSON.parse(readFileSync(which, "utf8"));
const client = new Client({ name: "rack-p7-client", version: "1.0.0" });
const transport = new StdioClientTransport({ command: "node", args: [cli, "--port", port, "--wait-ms", "60000"] });
await client.connect(transport);
console.log(`# relay started on 127.0.0.1:${port}; waiting for the page (tools/list waits up to 60 s)`);
const listed = await client.listTools();
console.log(`# tools/list -> ${listed.tools.length} tools: ${listed.tools.map((t) => t.name).join(", ")}\n`);
if (process.env.SHOW_SCHEMAS) console.log(JSON.stringify(listed.tools, null, 1));

let bad = 0;
for (const [i, s] of steps.entries()) {
  console.log(`## ${i + 1}. ${s.tool} ${s.note ? `(${s.note})` : ""}`);
  console.log(`request:  ${JSON.stringify({ name: s.tool, arguments: s.args })}`);
  const r = await client.callTool({ name: s.tool, arguments: s.args });
  const body = r.content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  console.log(`response: isError=${!!r.isError}\n${body.length > 2400 ? body.slice(0, 2400) + ` ... (${body.length} chars)` : body}\n`);
  const wanted = s.expect ?? "ok";
  if ((wanted === "refuse") !== !!r.isError) {
    bad++;
    console.log(`!! UNEXPECTED: wanted ${wanted}\n`);
  }
}
console.log(`# done: ${steps.length} calls, ${bad} unexpected`);
await client.close();
process.exit(bad ? 1 : 0);
