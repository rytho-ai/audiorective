// Entry point: mounts the shell and, unless ?shelldemo, wires the live-tune engine (src/engine/) to it.
import { createShell } from "./shell";
import { LiveTuneApp } from "./engine";
import { compareVox } from "./engine/checks";
import { installExam } from "./engine/exam";
import { installMcp, mcpUrlFromSearch } from "./engine/mcp";
// vox.mp3 is served straight from apps/web/public/stems/ (inside the workspace, which Vite may serve): no copy.
import voxUrl from "../../web/public/stems/vox.mp3?url";

const shell = createShell(document.getElementById("root")!);

if (new URLSearchParams(location.search).has("shelldemo")) {
  // Dev-only fake-data driver. NOT an engine. Loaded only with ?shelldemo.
  void import("./shell/demo").then((m) => m.startDemo(shell));
} else {
  const app = new LiveTuneApp(shell, voxUrl);
  const exam = installExam(app, shell);
  Object.assign(window, { exam, app, checks: { compareVox: (s?: number) => compareVox(app, s) } });
  // Agent tools, opt-in: ?mcp (ws://127.0.0.1:7777), ?mcp=<port> or ?mcp=ws://host:port; ?mcptoken=<token> when the server has one.
  const mcpUrl = mcpUrlFromSearch(location.search);
  if (mcpUrl) {
    const mcp = installMcp(app, shell, exam, mcpUrl, new URLSearchParams(location.search).get("mcptoken") ?? undefined);
    Object.assign(window, { mcp });
  }
}

(window as unknown as { shell: typeof shell }).shell = shell;
