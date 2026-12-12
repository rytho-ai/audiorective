// Entry point: mounts the shell. The engine (src/engine/, not part of the shell) subscribes to it here.
// ?demo   runs the shell on fake data (src/shell/demo.ts), no engine.
// ?mcp    serves the MCP tools to an agent (see MCP.md).
// ?debug  logs every event to the console and keeps them in window.__events.
import { createShell } from "./shell";
import type { EventName } from "./shell";
import { DrawSynth } from "./engine/app";
import { installExam } from "./engine/exam";
import { connectMcp } from "./engine/mcp";

const params = new URLSearchParams(location.search);
const shell = createShell(document.getElementById("root")!);

if (params.has("debug")) {
  const log: { event: string; payload: unknown }[] = [];
  Object.assign(window, { __events: log });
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
  for (const n of names)
    shell.on(n, (payload) => {
      log.push({ event: n, payload });
      console.debug("[shell]", n, payload);
    });
}

if (params.has("demo")) {
  // Fake-data driver. NOT an engine. Loaded only with ?demo.
  void import("./shell/demo").then((m) => m.startDemo(shell));
}

if (!params.has("demo")) {
  // The engine: builds the audio graph and answers the shell's events.
  const app = new DrawSynth(shell);
  installExam(app);
  // ?mcp serves the agent tools over @audiorective/mcp (ws://127.0.0.1:7777); ?mcp=PORT picks another port. See MCP.md.
  if (params.has("mcp")) connectMcp(app, Number(params.get("mcp")) || 7777);
  app.ready.catch((e) => shell.showNotice("error", "聲音引擎載入失敗：" + (e as Error).message));
}

(window as unknown as { shell: typeof shell }).shell = shell;
