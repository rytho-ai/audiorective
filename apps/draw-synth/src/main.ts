import "./i18n";
import { firstPlay } from "../../first-play";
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

  let drawn = false;
  shell.on("stroke", (s) => {
    if (s.phase === "end") drawn = true;
  });
  shell.on("harmStroke", (s) => {
    if (s.phase === "end") drawn = true;
  });
  const playing = () => shell.getState().playing;
  firstPlay("draw", "#ffc570", [
    {
      target: "[data-r=play]",
      title: "Start the loop",
      hint: "Tap play in the middle. The gold line around it is the shape of the sound.",
      done: playing,
    },
    {
      target: "[data-r=dish]",
      title: "Draw a new sound",
      hint: "Drag a curve across the gold line, then lift. Listen to the tone change as you draw.",
      enter: () => {
        drawn = false;
      },
      done: () => drawn || !playing(),
    },
    {
      target: "[data-r=play]",
      title: "Keep your shape",
      hint: "Tap the square to stop. Your drawing stays ready for the next loop.",
      done: () => !playing(),
    },
  ]);
  const mcpUrl = mcpUrlFromSearch(location.search);
  if (mcpUrl) connectMcp(app, mcpUrl, params.get("mcptoken") ?? undefined);
}
