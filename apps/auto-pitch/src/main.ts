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
  const exam = installExam(app, shell);
  // Agent tools, opt-in: ?mcp (ws://127.0.0.1:7777), ?mcp=<port> or ?mcp=ws://host:port; ?mcptoken=<token> when the server has one.
  const mcpUrl = mcpUrlFromSearch(location.search);
  if (mcpUrl) {
    installMcp(app, shell, exam, mcpUrl, new URLSearchParams(location.search).get("mcptoken") ?? undefined);
  }
}
