// Entry point: mounts the shell. The shell is fixed (src/shell/, see ../SHELL.md); the engine is not here yet.
import { createShell } from "./shell";

const shell = createShell(document.getElementById("root")!);

if (new URLSearchParams(location.search).has("shelldemo")) {
  // Dev-only fake-data driver. NOT an engine. Loaded only with ?shelldemo.
  void import("./shell/demo").then((m) => m.startDemo(shell));
} else {
  // ---------------------------------------------------------------------------------------------
  // ENGINE WIRING GOES HERE (src/engine/). Subscribe to the shell's events with shell.on(...),
  // push live data back with shell.pushPitch / setNote / setNeedles / setNumbers / setRunning /
  // setInputLevel / showMessage. Do not change src/shell/. See SHELL.md.
  // ---------------------------------------------------------------------------------------------
}

(window as unknown as { shell: typeof shell }).shell = shell;
