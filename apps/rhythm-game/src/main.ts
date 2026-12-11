import { createShell } from "./shell";
import { createGameEngine, type CalResult } from "./engine/engine";
import { SONG_SECONDS } from "./engine/song";
import { createPlay } from "./engine/play";
import { createAutoPlayer } from "./engine/autoplayer";

const shell = createShell(document.getElementById("root")!);

if (new URLSearchParams(location.search).has("shelldemo")) {
  // Dev-only look-at-the-shell mode: fake chart, performance.now() time. NOT an engine.
  void import("./shell/demo").then((m) => m.startDemo(shell));
} else {
  const engine = createGameEngine();
  const params = new URLSearchParams(location.search);
  const probe = params.has("probe");
  const mcp = params.has("mcp");

  // both charts from the one note list, set once; a layout switch needs no new call
  shell.setChart(engine.charts.drum, "drum");
  shell.setChart(engine.charts.highway, "highway");
  shell.setTempo(120, 0);

  // ---- shell events -> engine ------------------------------------------------------------------
  shell.on("start", () => {
    shell.setCountdown("準備");
    void engine.start();
  });
  shell.on("pause", () => engine.pause());
  shell.on("resume", () => engine.resume());
  shell.on("restart", () => {
    shell.setCountdown("準備");
    void engine.restart();
  });
  shell.on("menu", () => engine.stop());
  // the shell already switched layout/theme and keeps both charts; the music never depends on them
  shell.on("layout", () => {});
  shell.on("theme", () => {});

  // hiding the tab pauses the game (rAF stops with it; the audio clock would not)
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && engine.phase === "playing") {
      engine.pause();
      shell.setPaused(true);
    }
  });

  // P2: key mapping, judging, hit sounds, score, results (listens to the engine's "start", "resume" and "ended")
  const play = createPlay(engine, shell);

  // ---- calibration ---------------------------------------------------------------------------------
  const audioSink = {
    status: (t: string) => shell.setCalibrationStatus(t),
    tap: (i: number, ms: number) => shell.calibrationTap(i, ms),
    result: (r: CalResult) => {
      shell.calibrationResult(r);
      // the card says 完成; when the platform clock moved during the taps, say why instead
      if (!r.stable) shell.setCalibrationStatus(`平台時鐘不穩，建議重試（${r.reason}）`);
    },
  };
  const visualSink = { ...audioSink, flashAt: (t: number) => shell.visualFlashAt(t) };
  shell.on("calibrate:start", () => void engine.startAudioCalibration(audioSink));
  shell.on("calibrate:retry", () => void engine.startAudioCalibration(audioSink));
  shell.on("calibrate:cancel", () => engine.stopCalibration());
  shell.on("calibrate:apply", (r) => engine.applyCalibration("audio", r.medianMs));
  shell.on("visual-calibrate:start", () => engine.startVisualCalibration(visualSink));
  shell.on("visual-calibrate:retry", () => engine.startVisualCalibration(visualSink));
  shell.on("visual-calibrate:cancel", () => engine.stopCalibration());
  shell.on("visual-calibrate:apply", (r) => engine.applyCalibration("visual", r.medianMs));

  // ---- the frame loop: draw what the listener hears ---------------------------------------------------
  let lastReadout = 0;
  const frame = (t: number) => {
    const phase = shell.getState().phase;
    if (phase === "calibrate") {
      shell.draw(engine.time.heard); // flashes live on the heard axis, drawn by the same path as notes
    } else if (phase === "play" || phase === "paused") {
      const now = engine.drawTime();
      shell.draw(now);
      shell.setProgress(Math.max(0, Math.min(1, engine.heardSongTime() / SONG_SECONDS)));
      const beat = engine.heardBeat();
      shell.setCountdown(beat < -3 ? "準備" : beat < -2 ? "3" : beat < -1 ? "2" : beat < 0 ? "1" : null);
    } else {
      shell.draw(-2); // at rest: a constant
    }
    engine.tick();
    play.tick();
    if (t - lastReadout > 250) {
      lastReadout = t;
      shell.setReadout([...engine.readoutRows(), ...play.readoutRows()]);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  if (probe) void import("./probe").then((m) => m.installProbe(engine, shell));
  // the automated player: used by the ?probe helpers and by the ?mcp tools
  const player = probe || mcp ? createAutoPlayer(engine, shell) : null;
  if (probe && player) void import("./play-probe").then((m) => m.installPlayProbe(engine, shell, play, player));
  // ?mcp or ?mcp=<port>: serve the agent tools (see MCP.md)
  if (mcp && player) {
    const port = Number(params.get("mcp")) || 7777;
    void import("./agent").then((m) => m.installAgentTools(engine, shell, play, player, port));
  }
}
