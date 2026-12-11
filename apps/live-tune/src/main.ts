// Entry point: mounts the shell and, unless ?shelldemo, wires the live-tune engine (src/engine/) to it.
import { createShell } from "./shell";
import { LiveTuneApp } from "./engine";
import { compareVox } from "./engine/checks";
// vox.mp3 is served straight from apps/web/public/stems/ (inside the workspace, which Vite may serve): no copy.
import voxUrl from "../../web/public/stems/vox.mp3?url";

const shell = createShell(document.getElementById("root")!);

if (new URLSearchParams(location.search).has("shelldemo")) {
  // Dev-only fake-data driver. NOT an engine. Loaded only with ?shelldemo.
  void import("./shell/demo").then((m) => m.startDemo(shell));
} else {
  const app = new LiveTuneApp(shell, voxUrl);
  Object.assign(window, { app, checks: { compareVox: (s?: number) => compareVox(app, s) } });
}

(window as unknown as { shell: typeof shell }).shell = shell;
