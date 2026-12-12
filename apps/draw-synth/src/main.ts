// Entry point: mounts the shell. The engine (src/engine/, not part of the shell) subscribes to it here.
// ?demo   runs the shell on fake data (src/shell/demo.ts), no engine.
// ?debug  logs every event to the console and keeps them in window.__events.
import { createShell } from "./shell";
import type { EventName } from "./shell";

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

// TODO(engine): const app = new DrawSynthApp(shell); wire shell.on(...) events and call the setters here.

(window as unknown as { shell: typeof shell }).shell = shell;
