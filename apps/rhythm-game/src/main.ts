import { createShell } from "./shell";

const shell = createShell(document.getElementById("root")!);

if (new URLSearchParams(location.search).has("shelldemo")) {
  // Dev-only look-at-the-shell mode: fake chart, performance.now() time. NOT an engine.
  void import("./shell/demo").then((m) => m.startDemo(shell));
} else {
  // ---------------------------------------------------------------------------
  // ENGINE WIRING GOES HERE (implementers: everything below is yours).
  //   - build the engine in src/engine/ (audio, clock, scheduling, judging, input mapping)
  //   - shell.on("start", ...) etc.: see SHELL.md for the events
  //   - every animation frame: shell.draw(timeTheListenerIsHearing)
  // The shell itself must not be edited.
  // ---------------------------------------------------------------------------
}
