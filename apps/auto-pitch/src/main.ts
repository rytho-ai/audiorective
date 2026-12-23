import "./i18n";
import { firstPlay } from "../../first-play";
// Entry point: mounts the shell and, unless ?shelldemo, wires the auto-pitch engine (src/engine/) to it.
import { createShell } from "./shell";
import { AutoPitchApp } from "./engine";
import { installExam } from "./engine/exam";
import { installMcp, mcpUrlFromSearch } from "./engine/mcp";
// vox.mp3 is served straight from apps/web/public/stems/ (inside the workspace, which Vite may serve): no copy.
import voxUrl from "../../web/public/stems/vox.mp3?url";

const shell = createShell(document.getElementById("root")!);

if (new URLSearchParams(location.search).has("shelldemo")) {
  // Dev-only fake-data driver. NOT an engine. Loaded only with ?shelldemo.
  void import("./shell/demo").then((m) => m.startDemo(shell));
} else {
  const app = new AutoPitchApp(shell, voxUrl);

  const running = () => shell.getState().running;
  firstPlay("pitch", "#ffc566", [
    {
      target: "button.go[data-src=test]",
      title: "Hear pitch correction",
      hint: "Start the test voice to hear a drifting note pulled into tune. No microphone needed.",
      done: running,
    },
    {
      target: "[data-r=bypass]",
      title: "Listen to the original",
      hint: "Tap Bypass correction. Listen for the pitch wandering away from the target.",
      done: () => !running() || shell.getState().bypass,
    },
    {
      target: "[data-r=bypass]",
      title: "Bring it back in tune",
      hint: "Tap again to hear the voice snap back onto the scale.",
      done: () => !running() || !shell.getState().bypass,
    },
    { target: "[data-r=stopBtn]", title: "End the comparison", hint: "Press Stop when you’re ready to try another source.", done: () => !running() },
  ]);
  const exam = installExam(app, shell);
  // Agent tools, opt-in: ?mcp (ws://127.0.0.1:7777), ?mcp=<port> or ?mcp=ws://host:port; ?mcptoken=<token> when the server has one.
  const mcpUrl = mcpUrlFromSearch(location.search);
  if (mcpUrl) {
    installMcp(app, shell, exam, mcpUrl, new URLSearchParams(location.search).get("mcptoken") ?? undefined);
  }
}
