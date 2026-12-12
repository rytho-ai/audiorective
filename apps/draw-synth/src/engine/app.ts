// DrawSynth: wires the shell (UI events in, display setters out) to the audio engine.
// P1: drawing, brushes, undo/redo, presets, 16-step loop with bar-line edits, drums, release, drive, volume, delay,
// 抹平, 變形 and the measured status line. P2 (harmonics view, FM) is left to log-and-ignore; see `Engine hooks for P2`.
import { createEngine } from "@audiorective/core";
import { Clock, CycleBarRuler, Timeline, type TickWindow } from "@audiorective/clock";
import type { Shell, Tool, WaveStroke } from "../shell";
import { Chain, loadVoiceWorklets, type BankStats, type Dump, type MeterResult } from "./bank";
import { STEPS, PatternStore } from "./pattern";
import {
  History,
  NOTES,
  NP,
  PRESETS,
  applyBrush,
  morphWeight,
  presetPoints,
  spectrumOf,
  tablesFromSpectrum,
  type Brush,
  type Spectrum,
} from "./wave";

const makeTimeline = (ctx: AudioContext, bpm: number) =>
  new Timeline({ audioContext: ctx, bpm }).addRuler("loop", new CycleBarRuler({ numerator: 4, denominator: 4, bars: 1 }));
type Rulers = ReturnType<typeof makeTimeline> extends Timeline<infer R> ? R : never;
const BPM = (v: number) => Math.round(70 + v * 90);
const RELEASE_S = (v: number) => 0.06 + v * 1.1; // seconds for a note to fall 60 dB; same law as the shell's label
const CLICK_RATIO = 1.25; // a replacement counts as a click when its jump exceeds the untouched output's by more than 25 % (a steep edge's sample-grid phase alone moves the natural maximum by up to ~8 %)
const LEAD = 0.15; // seconds between pressing play and bar 0

export class DrawSynth {
  readonly ctx: AudioContext;
  private chain!: Chain;
  private core!: ReturnType<typeof createEngine>["core"];
  private clock!: Clock<Rulers>;
  private timeline!: Timeline<Rulers>;
  readonly pattern = new PatternStore();
  readonly history = new History();

  // drawing state
  private wave: Float32Array = presetPoints(0);
  private preset = 0;
  private edited = false;
  private tool: Tool = "pencil";
  private last: { index: number; value: number } | null = null;
  private dirty = true;
  private strokePerf: number | null = null; // performance.now() of the first stroke event not yet sent
  private spectrum: Spectrum = spectrumOf(this.wave);

  // transport / measurement
  private playing = false;
  private startWhen = 0; // context time of bar 0 of the current run
  private hitSeq = 0;
  private ended = new Map<number, () => void>();
  private replSeq = 0;
  private replInfo = new Map<number, { strokePerf: number }>();
  stats: BankStats | null = null;
  readonly results: (MeterResult & { t: number })[] = [];
  readonly editLog: { step: number; slot: number; ctxTime: number; effective: number }[] = [];
  readonly latencies: { id: number; ms: number }[] = []; // stroke -> the new wave's first rendered frame, heard (page clock, output latency included)
  readonly replTimes: number[] = []; // page times of replacements applied (for the rate)
  private disposers: (() => void)[] = [];
  ready: Promise<void>;

  constructor(private shell: Shell) {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.ready = this.init();
  }

  // ------------------------------------------------------------------ setup
  private async init() {
    const { shell, ctx } = this;
    await loadVoiceWorklets(ctx);
    const st = shell.getState();
    this.tool = st.tool;
    const app = createEngine(
      (c, { defineGraph }) => {
        const chain = new Chain(c, { drive: st.faders.drive, volume: st.faders.volume ** 2, defineGraph: defineGraph as never });
        return { chain, ...chain.processors };
      },
      { context: ctx },
    );
    this.core = app.core;
    this.chain = app.chain;
    await this.chain.ready;

    const bank = this.chain.voices;
    bank.onStats = (s) => (this.stats = s);
    bank.onApplied = (id, frame) => this.onApplied(id, frame);
    bank.onEnded = (id) => this.endHit(id);
    bank.onResult = (r) => {
      this.results.push({ ...r, t: performance.now() });
      if (this.results.length > 20000) this.results.splice(0, 5000);
    };
    bank.setMorph(st.knobs.morph);

    this.timeline = makeTimeline(ctx, BPM(st.faders.tempo));
    this.clock = new Clock({ timeline: this.timeline, onTick: (w) => this.onTick(w) });

    this.bindShell();
    this.publishAll();
    const loop = () => {
      this.frame();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    const iv = setInterval(() => this.updateStatus(), 250);
    this.disposers.push(
      () => cancelAnimationFrame(this.raf),
      () => clearInterval(iv),
    );
  }
  private raf = 0;

  private bindShell() {
    const { shell } = this;
    const d = this.disposers;
    d.push(shell.on("toggle", () => void this.toggle()));
    d.push(
      shell.on("tool", (t) => {
        this.tool = t;
        shell.setTool(t);
      }),
    );
    d.push(shell.on("stroke", (s) => this.onStroke(s)));
    d.push(shell.on("undo", () => this.doHistory("undo")));
    d.push(shell.on("redo", () => this.doHistory("redo")));
    d.push(shell.on("preset", (dir) => this.setPreset(this.preset + dir)));
    d.push(shell.on("step", (p) => this.onStep(p.step, p.secondary)));
    d.push(shell.on("knob", (k) => this.onKnob(k.name, k.value)));
    d.push(shell.on("fader", (f) => this.onFader(f.name, f.value)));
    // P2: the harmonics view and FM are not built yet; their events are logged and ignored.
    d.push(shell.on("mode", (m) => (console.debug("[engine] mode ignored (P2):", m), shell.setMode("wave"))));
    d.push(shell.on("harmStroke", () => {}));
    d.push(shell.on("fmRatio", (v) => console.debug("[engine] fmRatio ignored (P2):", v)));
    d.push(shell.on("fmDepth", (v) => console.debug("[engine] fmDepth ignored (P2):", v)));
  }

  private publishAll() {
    const { shell } = this;
    const st = shell.getState();
    shell.setWave(this.wave);
    shell.setPreset(this.presetLabel());
    shell.setUndoRedo(false, false);
    shell.setFader("tempo", st.faders.tempo, `速度 ${BPM(st.faders.tempo)}`);
    shell.setRing(this.ringSteps(this.pattern.latest), -1);
  }

  // ------------------------------------------------------------------ drawing
  private presetLabel() {
    return PRESETS[this.preset]!.name + (this.edited ? " *" : "");
  }
  private snapshot() {
    return { wave: Float32Array.from(this.wave), preset: this.preset, edited: this.edited };
  }
  private load(s: { wave: Float32Array; preset: number; edited: boolean }) {
    this.wave = Float32Array.from(s.wave);
    this.preset = s.preset;
    this.edited = s.edited;
    this.markDirty();
    this.shell.setPreset(this.presetLabel());
    this.shell.setUndoRedo(this.history.canUndo, this.history.canRedo);
  }
  private markDirty() {
    this.dirty = true;
    if (this.strokePerf === null) this.strokePerf = performance.now();
  }
  private onStroke(s: WaveStroke) {
    if (s.phase === "begin") {
      this.history.push(this.snapshot());
      this.last = null;
      this.edited = true;
      this.shell.setPreset(this.presetLabel());
      this.shell.setUndoRedo(true, false);
    }
    if (s.phase !== "end") {
      const knobs = { fuzz: this.shell.getState().knobs.fuzz };
      applyBrush(this.wave, this.tool as Brush, knobs, this.last, { index: s.index, value: s.value });
      this.last = { index: s.index, value: s.value };
      this.markDirty();
    } else this.last = null;
  }
  private doHistory(kind: "undo" | "redo") {
    const s = kind === "undo" ? this.history.undo(this.snapshot()) : this.history.redo(this.snapshot());
    if (s) this.load(s);
  }
  private setPreset(i: number) {
    this.history.push(this.snapshot());
    this.preset = ((i % PRESETS.length) + PRESETS.length) % PRESETS.length;
    this.wave = presetPoints(this.preset);
    this.edited = false;
    this.last = null;
    this.markDirty();
    this.shell.setPreset(this.presetLabel());
    this.shell.setUndoRedo(this.history.canUndo, this.history.canRedo);
  }

  /** Once per animation frame: send the newest wave (if any stroke changed it) and refresh the ring. */
  private frame() {
    if (this.dirty) {
      this.dirty = false;
      const smooth = this.shell.getState().knobs.smooth;
      this.spectrum = spectrumOf(this.wave);
      this.shell.setWave(this.wave);
      const id = ++this.replSeq;
      this.replInfo.set(id, { strokePerf: this.strokePerf ?? performance.now() });
      this.strokePerf = null;
      this.chain.voices.replace(id, tablesFromSpectrum(this.spectrum, smooth, this.ctx.sampleRate));
    }
    this.updateRing();
  }
  /** Engine hook for P2: play any spectrum (e.g. harmonic amplitudes drawn in the spoke view). */
  setSpectrum(sp: Spectrum) {
    this.spectrum = sp;
    this.chain.voices.replace(++this.replSeq, tablesFromSpectrum(sp, this.shell.getState().knobs.smooth, this.ctx.sampleRate));
  }

  private onApplied(id: number, frame: number) {
    const info = this.replInfo.get(id);
    this.replInfo.delete(id);
    this.replTimes.push(performance.now());
    if (this.replTimes.length > 4000) this.replTimes.splice(0, 1000);
    if (info) {
      this.latencies.push({ id, ms: this.core.time.performanceAt(frame / this.ctx.sampleRate) - info.strokePerf });
      if (this.latencies.length > 20000) this.latencies.splice(0, 5000);
    }
  }

  // ------------------------------------------------------------------ knobs, faders
  private onKnob(name: "fuzz" | "smooth" | "morph" | "release", v: number) {
    if (name === "smooth") {
      this.markDirty();
      // the strip's second line shows what is actually played
      this.shell.setPlayedWave(v > 0.001 ? this.smoothedPoints(v) : null);
    } else if (name === "morph") this.chain.voices.setMorph(v);
    // fuzz is read by the brush; release is read when each note is scheduled
  }
  private smoothedPoints(s: number): Float32Array {
    const sp = this.spectrum;
    const out = new Float32Array(NP);
    const tab = tablesFromSpectrum(sp, s, 1e6); // no band limit: the cycle as drawn, only smoothed
    for (let i = 0; i < NP; i++) out[i] = tab[(i * 4) % tab.length]!;
    return out;
  }
  private onFader(name: "drive" | "volume" | "tempo", v: number) {
    if (name === "drive") this.chain.drive.params.distortion.value = v;
    else if (name === "volume") this.chain.master.params.gain.value = v * v;
    else {
      const bpm = BPM(v);
      this.timeline.bpm.value = bpm;
      this.shell.setFader("tempo", v, `速度 ${bpm}`);
    }
  }

  // ------------------------------------------------------------------ pattern
  private onStep(step: number, secondary: boolean) {
    const cur = this.pattern.latest[step]!;
    const next = secondary ? 0 : (cur + 1) % (NOTES.length + 1);
    const effective = this.effectiveCycle();
    this.editLog.push({ step, slot: next, ctxTime: this.ctx.currentTime, effective });
    this.pattern.set(step, next, effective);
    this.updateRing();
    if (this.playing) void this.clock.refresh(); // re-queue what the look-ahead already holds for the next bar
  }
  /** The bar an edit made now first sounds in: the bar after the one the transport is in (bar 0 when stopped). */
  private effectiveCycle(): number {
    if (!this.playing) return 0;
    const beat = this.timeline.timeToBeat(this.ctx.currentTime);
    return Math.max(0, Math.floor(beat / 4) + 1);
  }
  private ringSteps(heard: readonly number[]) {
    const pend = this.pattern.latest;
    return Array.from({ length: STEPS }, (_, i) => ({ heard: heard[i]!, pending: pend[i]! }));
  }
  private updateRing() {
    if (!this.playing) {
      this.shell.setRing(this.ringSteps(this.pattern.latest), -1);
      return;
    }
    const beat = this.timeline.timeToBeat(this.core.time.heard);
    if (beat < 0) return this.shell.setRing(this.ringSteps(this.pattern.at(0)), -1);
    const cycle = Math.floor(beat / 4);
    const step = Math.min(STEPS - 1, Math.floor((beat - cycle * 4) * 4));
    this.pattern.prune(cycle);
    this.shell.setRing(this.ringSteps(this.pattern.at(cycle)), step);
  }

  // ------------------------------------------------------------------ transport and scheduling
  async toggle() {
    if (this.playing) return this.stop();
    try {
      await this.core.resume();
      await this.ready;
    } catch (e) {
      this.shell.showNotice("error", "聲音無法啟動：" + (e as Error).message);
      return;
    }
    this.pattern.collapse();
    this.startWhen = this.ctx.currentTime + LEAD;
    this.playing = true;
    this.chain.voices.resetCapture();
    this.clock.start(this.startWhen);
    this.shell.setPlaying(true);
  }
  stop() {
    this.playing = false;
    this.clock.stop(); // cancels the owned hits still waiting in the look-ahead
    this.chain.voices.stopVoices(); // fade what sounds out over ~20 ms
    this.pattern.collapse();
    this.shell.setPlaying(false);
    this.updateRing();
  }

  private onTick(w: TickWindow<Rulers>) {
    const bank = this.chain.voices;
    const rel = this.shell.getState().knobs.release;
    const dec = Math.exp(-6.9 / (RELEASE_S(rel) * this.ctx.sampleRate));
    for (const { when, step, cycle } of w.rulers.loop.grid(STEPS)) {
      const hits: { id: number }[] = [];
      const own = (id: number) => {
        hits.push({ id });
        w.own(
          {
            cancel: () => bank.cancel(id),
            // a hit can only be retracted before it starts; after that the clock may forget it
            onEnded: (done) => void this.ended.set(id, done),
          },
          when,
        );
        setTimeout(() => this.endHit(id), Math.max(0, (when - this.ctx.currentTime) * 1000) + 80);
      };
      if (step % 4 === 0) {
        const id = ++this.hitSeq;
        bank.drum("k", id, Math.round(when * this.ctx.sampleRate));
        own(id);
      } else if (step % 4 === 2) {
        const id = ++this.hitSeq;
        bank.drum("h", id, Math.round(when * this.ctx.sampleRate));
        own(id);
      }
      const slot = this.pattern.at(cycle)[step]!;
      if (slot > 0) {
        const id = ++this.hitSeq;
        bank.note(id, Math.round(when * this.ctx.sampleRate), slot - 1, NOTES[slot - 1]!, 0.9, dec, step);
        own(id);
      }
    }
  }
  private endHit(id: number) {
    const d = this.ended.get(id);
    if (d) {
      this.ended.delete(id);
      d();
    }
  }

  // ------------------------------------------------------------------ status line (all numbers come from the audio thread)
  private updateStatus() {
    const now = performance.now();
    while (this.replTimes.length && now - this.replTimes[0]! > 1000) this.replTimes.shift();
    const s = this.stats;
    const last20 = this.results.filter((r) => r.ratio >= 0).slice(-20);
    const clicks = last20.filter((r) => r.ratio > CLICK_RATIO).length;
    if (!s) return;
    this.shell.setStatus(`替換 ${this.replTimes.length}/秒 · 爆音 ${clicks}/${last20.length} · 發聲 ${s.sounding} / 已建立 ${s.created}`);
  }

  // ------------------------------------------------------------------ for checks (window.__exam)
  dump(): Promise<Dump> {
    return this.chain.voices.dump();
  }
  get processors() {
    return this.chain;
  }
  get clockStartWhen() {
    return this.startWhen;
  }
  get tl() {
    return this.timeline;
  }
  get morphWeights() {
    return Array.from({ length: STEPS }, (_, i) => morphWeight(i));
  }
  destroy() {
    this.disposers.forEach((d) => d());
    this.clock.dispose();
    this.core.dispose();
  }
}
