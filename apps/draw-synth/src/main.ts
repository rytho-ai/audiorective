// Entry point: mounts the shell and wires the engine (src/engine/) to it.
// ?demo        runs the shell on fake data (src/shell/demo.ts), no engine.
// ?debug       logs every shell event to the console.
// ?mcp[=port]  serves the agent tools (MCP.md).  ?count  counts Web Audio nodes for leak checks (src/measure/probe.ts).
import { createShell } from "./shell";
import type { EventName } from "./shell";
import { DrawSynthApp } from "./app";
import { connectMcp, mcpUrlFromSearch } from "./mcp";
import { installNodeCount } from "./measure/probe";

const params = new URLSearchParams(location.search);
if (params.has("count")) installNodeCount();
const shell = createShell(document.getElementById("root")!);

if (params.has("debug")) {
  const names: EventName[] = [
    "toggle",
    "tool",
    "undo",
    "redo",
    "preset",
    "mode",
    "stroke",
    "harmStroke",
    "step",
    "knob",
    "fader",
    "fmRatio",
    "fmDepth",
  ];
  for (const n of names) shell.on(n, (payload) => console.debug("[shell]", n, payload));
}

if (params.has("demo")) {
  // Fake-data driver. NOT an engine. Loaded only with ?demo.
  void import("./shell/demo").then((m) => m.startDemo(shell));
} else {
  const app = new DrawSynthApp(shell);
  const mcpUrl = mcpUrlFromSearch(location.search);
  if (mcpUrl) connectMcp(app, mcpUrl, params.get("mcptoken") ?? undefined);
}
