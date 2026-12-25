// Glue: shell events -> DrawEngine, engine state -> shell setters (every animation frame), the measured status line.
import { DrawEngine, RATIOS, START_PRESET, bpmOf, releaseOf } from "./engine/engine";
import type { Shell } from "./shell";
import { PRESETS, harmonics } from "./engine/wave";

export class DrawSynthApp {
  engine: DrawEngine | null = null;
  ctx: AudioContext | null = null;
  private starting: Promise<DrawEngine> | null = null;
  private clickLog: { perf: number; n: number }[] = [];
  private lastN = 0;
  private lastVersion = -1;
  private cache: { harm: Float32Array; played: Float32Array | null; side: Float32Array | null } | null = null;
  raf = 0;

  constructor(private shell: Shell) {
    const sh = shell;
    // Pre-engine state lives in the shell; events before the first ▶ only change the display, the engine is built on ▶.
    sh.on("toggle", () => void this.toggle());
    sh.on("tool", (t) => this.with((e) => void (e.tool = t)));
    sh.on("undo", () => this.with((e) => e.undo()));
    sh.on("redo", () => this.with((e) => e.redo()));
    sh.on("preset", (d) => this.with((e) => e.stepPreset(d)));
    sh.on("mode", () => {});
    sh.on("stroke", (s) => this.with((e) => e.stroke(s)));
    sh.on("harmStroke", (s) => this.with((e) => e.harmStroke(s)));
    sh.on("step", (s) => this.with((e) => e.pressStep(s.step, s.secondary)));
    sh.on("knob", ({ name, value }) => this.with((e) => e.setKnob(name, value)));
    sh.on("fader", ({ name, value }) => {
      if (name === "echo") return; // the plugin's
      this.with((e) => e.setFader(name, value));
      if (name === "tempo") sh.setFader("tempo", value, `Speed ${Math.round(bpmOf(value))}`);
    });
    sh.on("fmRatio", (d) => this.with((e) => e.stepRatio(d)));
    sh.on("fmDepth", (v) => this.with((e) => e.setDepth(v)));
    // before the first ▶ there is no engine: show the wave it will start with
    const start = PRESETS[START_PRESET]!.make();
    sh.setWave(start);
    sh.setHarmonics(harmonics(start).amp);
    sh.setPreset(PRESETS[START_PRESET]!.name);
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Run `fn` on the engine; before the audio context exists (nothing can sound yet) a throwaway engine is not made, so build it lazily. */
  private with(fn: (e: DrawEngine) => unknown) {
    if (this.engine) fn(this.engine);
    else void this.ensure().then((e) => fn(e));
  }
  async ensure(): Promise<DrawEngine> {
    this.starting ??= (async () => {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      const e = await DrawEngine.create(this.ctx);
      // adopt what the shell already shows
      const st = this.shell.getState();
      e.tool = st.tool;
      for (const k of ["fuzz", "smooth", "morph", "release"] as const) e.setKnob(k, st.knobs[k]);
      for (const k of ["drive", "volume", "tempo"] as const) e.setFader(k, st.faders[k]);
      e.setDepth(st.fmDepth);
      this.engine = e;
      return e;
    })();
    return this.starting;
  }
  async toggle() {
    try {
      const e = await this.ensure();
      await this.ctx!.resume();
      if (e.playing) e.stop();
      else e.start();
      this.shell.setPlaying(e.playing);
    } catch (err) {
      this.shell.showNotice("error", `Audio could not start: ${String(err)}`);
      console.error(err);
    }
  }

  /** Show the engine's knobs, faders and FM depth on the shell (after something other than the shell changed them: the agent tools). */
  echoControls(e: DrawEngine) {
    const sh = this.shell;
    for (const k of ["fuzz", "smooth", "morph"] as const) sh.setKnob(k, e.knobs[k]);
    sh.setFader("drive", e.faders.drive);
    sh.setFader("volume", e.faders.volume);
    sh.setFader("tempo", e.faders.tempo, `Speed ${Math.round(bpmOf(e.faders.tempo))}`);
    sh.setFmDepth(e.depth);
  }
  /** The live click readout: the last `n` finished replacements, and how many the output meter flagged. */
  clicks = { perSec: 0, flagged: 0, of: 0 };

  private frame = () => {
    this.raf = requestAnimationFrame(this.frame);
    const sh = this.shell;
    const e = this.engine;
    if (!e) return;
    const st = sh.getState();
    const heardT = e.core?.time.heard ?? this.ctx!.currentTime;
    sh.setWave(e.drawn);
    if (e.version !== this.lastVersion) {
      this.lastVersion = e.version;
      this.cache = { harm: e.harmView(), played: e.played(), side: e.sideView() };
      sh.setPlayedWave(this.cache.played);
      sh.setFmRatio(`×${RATIOS[e.ratioIdx]}`);
      sh.setHarmonics(this.cache.harm);
      sh.setSidebands(this.cache.side);
    }
    sh.setPreset(e.presetName());
    sh.setUndoRedo(e.undoStack.length > 0, e.redoStack.length > 0);
    const heard = e.heardAt(heardT);
    sh.setRing(
      e.pending.map((p, i) => ({ heard: heard[i], pending: p })),
      e.currentStep(heardT),
    );
    if (st.playing !== e.playing) sh.setPlaying(e.playing);
    sh.setKnob("release", e.knobs.release, `${Math.round(releaseOf(e.knobs.release) * 1000)}ms`);
    this.status(e);
  };

  private status(e: DrawEngine) {
    const now = performance.now();
    const n = e.synth.clickCount;
    if (n !== this.lastN) {
      this.lastN = n;
      this.clickLog.push({ perf: now, n });
      if (this.clickLog.length > 200) this.clickLog.shift();
    }
    // a replacement is flagged when the output meter saw a jump within 150 ms after it started
    for (const r of e.replacements) {
      if (r.flagged === undefined && now - r.perf > 150) r.flagged = this.clickLog.some((c) => c.perf >= r.perf && c.perf <= r.perf + 150);
    }
    const perSec = e.replacements.filter((r) => now - r.perf < 1000).length;
    const done = e.replacements.filter((r) => r.flagged !== undefined).slice(-20);
    const clicks = done.filter((r) => r.flagged).length;
    this.clicks = { perSec, flagged: clicks, of: done.length };
    this.shell.setStatus(`Replace ${perSec}/ s · Clicks ${clicks}/${done.length} · Play ${e.synth.sounding}/Create ${e.synth.notesOn}`);
  }
}
