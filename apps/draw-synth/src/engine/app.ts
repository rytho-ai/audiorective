// DrawSynth: wires the shell (UI events in, display setters out) to the audio engine.
// P1: drawing, brushes, undo/redo, presets, 16-step loop with bar-line edits, drums, release, drive, volume, delay,
// 抹平, 變形 and the measured status line. P2: the harmonics view (spokes edit the cycle) and FM (a sine modulator on the drawn wave's phase).
import { createEngine } from "@audiorective/core";
import { Clock, CycleBarRuler, Timeline, type TickWindow } from "@audiorective/clock";
import type { HarmStroke, Shell, Tool, WaveStroke } from "../shell";
import { Chain, isClick, loadVoiceWorklets, type BankStats, type ClickResult, type Dump, type MeterResult } from "./bank";
import { STEPS, PatternStore } from "./pattern";
import {
  History,
  NOTES,
  NP,
  TL,
  PRESETS,
  RATIOS,
  applyBrush,
  brushHarmonics,
  fmCycle,
  fmIndex,
  fmSpokes,
  levelGuard,
  morphWeight,
  presetPoints,
  spectrumOf,
  spokesOf,
  tablesFromSpectrum,
  type Brush,
  type Spectrum,
} from "./wave";

const makeTimeline = (ctx: AudioContext, bpm: number) =>
  new Timeline({ audioContext: ctx, bpm }).addRuler("loop", new CycleBarRuler({ numerator: 4, denominator: 4, bars: 1 }));
type Rulers = ReturnType<typeof makeTimeline> extends Timeline<infer R> ? R : never;
const BPM = (v: number) => Math.round(70 + v * 90);
const RELEASE_S = (v: number) => 0.06 + v * 1.1; // seconds for a note to fall 60 dB; same law as the shell's label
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
  private specStale = false; // the wave changed by a point brush since `spectrum` was computed (harmonic edits keep both in step)
  private viewsDirty = true;
  private harmLast: { h: number; a: number } | null = null;
  /** harmonics 1..32 as last sent to the shell (what the spokes show) */
  readonly spokes = new Float32Array(32);
  private ratioIdx = 1;
  private depth = 0;

  // transport / measurement
  private playing = false;
  private startWhen = 0; // context time of bar 0 of the current run
  private hitSeq = 0;
  private ended = new Map<number, () => void>();
  private replSeq = 0;
  private replInfo = new Map<number, { strokePerf: number }>();
  stats: BankStats | null = null;
  /** the old in-worklet jump meter (legacy: blind to steep targets, kept for the exam scripts; NOT shown in the status line) */
  readonly results: (MeterResult & { t: number })[] = [];
  /** one entry per waveform replacement, measured in the bank against the same voices without the switch (see worklets.ts) */
  readonly clicks: (ClickResult & { t: number })[] = [];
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
    bank.onClick = (r) => {
      this.clicks.push({ ...r, t: performance.now() });
      if (this.clicks.length > 20000) this.clicks.splice(0, 5000);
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
    d.push(shell.on("mode", (m) => shell.setMode(m)));
    d.push(shell.on("harmStroke", (s) => this.onHarmStroke(s)));
    d.push(
      shell.on("fmRatio", (dir) => {
        this.ratioIdx = (this.ratioIdx + dir + RATIOS.length) % RATIOS.length;
        this.sendFm();
      }),
    );
    d.push(
      shell.on("fmDepth", (v) => {
        this.depth = v;
        this.sendFm();
      }),
    );
  }

  private publishAll() {
    const { shell } = this;
    const st = shell.getState();
    shell.setWave(this.wave);
    shell.setFmRatio(this.ratioLabel());
    shell.setFmDepth(this.depth);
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
    this.specStale = true;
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
  private onHarmStroke(s: HarmStroke) {
    if (s.phase === "begin") {
      this.history.push(this.snapshot());
      this.harmLast = null;
      this.edited = true;
      this.shell.setPreset(this.presetLabel());
      this.shell.setUndoRedo(true, false);
    }
    if (s.phase === "end") {
      this.harmLast = null;
      return;
    }
    if (this.specStale) {
      this.spectrum = spectrumOf(this.wave);
      this.specStale = false;
    }
    const to = { h: s.harmonic, a: s.amplitude };
    brushHarmonics(this.wave, this.spectrum, this.tool as Brush, { fuzz: this.shell.getState().knobs.fuzz }, this.harmLast, to);
    this.harmLast = to;
    this.dirty = true; // new tables for the voices; the spectrum is already in step with the wave
    if (this.strokePerf === null) this.strokePerf = performance.now();
  }
  private ratioLabel() {
    return "×" + RATIOS[this.ratioIdx];
  }
  private sendFm() {
    this.shell.setFmRatio(this.ratioLabel());
    this.chain.voices.fm(fmIndex(this.depth), RATIOS[this.ratioIdx]!);
    this.viewsDirty = true;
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
      if (this.specStale) {
        this.spectrum = spectrumOf(this.wave);
        this.specStale = false;
      }
      this.viewsDirty = true;
      const id = ++this.replSeq;
      this.replInfo.set(id, { strokePerf: this.strokePerf ?? performance.now() });
      this.strokePerf = null;
      this.pushTables(id, smooth);
    }
    if (this.viewsDirty) this.publishViews();
    this.updateRing();
  }
  /** guard gain of the tables last sent (1 = none) */
  guard = 1;
  /** Build the tables for the current spectrum and 抹平, send them with the level guard, remember the guard for the views. */
  private pushTables(id: number, smooth: number) {
    const tables = tablesFromSpectrum(this.spectrum, smooth, this.ctx.sampleRate);
    this.guard = levelGuard(tables);
    this.chain.voices.replace(id, tables, 0, this.guard);
  }
  /** The wave, the spokes, the played line and the sidebands: everything that follows from the wave, smoothing and FM. */
  private publishViews() {
    this.viewsDirty = false;
    const { shell } = this;
    shell.setWave(Float32Array.from(this.wave, (v) => Math.max(-1, Math.min(1, v)))); // a harmonic edit may take points past +-1
    const smooth = shell.getState().knobs.smooth;
    // the spokes show what is played: the drawn harmonics x the 抹平 low-pass x the level guard (none of the three touches the drawn wave)
    shell.setHarmonics(spokesOf(this.spectrum, this.spokes, smooth, this.guard));
    const idx = fmIndex(this.depth);
    this.playedPeriod = 1;
    if (idx > 0.001) {
      const t = tablesFromSpectrum(this.spectrum, smooth, 1e6).subarray(0, TL); // the cycle as drawn and smoothed, no band limit
      for (let i = 0; i < t.length; i++) t[i] = t[i]! * this.guard;
      const ratio = RATIOS[this.ratioIdx]!;
      // the played wave repeats every carrier cycle only when the ratio is an integer; otherwise it takes two: show the whole period
      this.playedPeriod = Number.isInteger(ratio) ? 1 : 2;
      shell.setPlayedWave(fmCycle(t, idx, ratio, NP / this.playedPeriod, this.playedPeriod));
      shell.setSidebands(fmSpokes(t, idx, ratio));
    } else {
      shell.setSidebands(null);
      shell.setPlayedWave(smooth > 0.001 || this.guard < 1 ? this.smoothedPoints(smooth) : null);
    }
  }
  /** carrier cycles shown on the strip's played (white) line: 2 when a fractional FM ratio makes the sound repeat only every second cycle */
  playedPeriod = 1;
  /** Engine hook for P2: play any spectrum (e.g. harmonic amplitudes drawn in the spoke view). */
  setSpectrum(sp: Spectrum) {
    this.spectrum = sp;
    this.pushTables(++this.replSeq, this.shell.getState().knobs.smooth);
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
    if (name === "smooth")
      this.markDirty(); // frame() sends the new tables and refreshes the played line
    else if (name === "morph") this.chain.voices.setMorph(v);
    // fuzz is read by the brush; release is read when each note is scheduled
  }
  private smoothedPoints(s: number): Float32Array {
    const sp = this.spectrum;
    const out = new Float32Array(NP);
    const tab = tablesFromSpectrum(sp, s, 1e6); // no band limit: the cycle as drawn, only smoothed
    for (let i = 0; i < NP; i++) out[i] = tab[(i * 4) % tab.length]! * this.guard;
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
    this.setStepSlot(step, secondary ? 0 : (cur + 1) % (NOTES.length + 1));
  }
  private setStepSlot(step: number, next: number) {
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
    // the last 20 replacements; every one is measured (a replacement into silence changes nothing, so it cannot click and counts as clean)
    const last20 = this.clicks.slice(-20);
    const k = last20.filter(isClick).length;
    if (!s) return;
    const period = this.playedPeriod > 1 ? " · 白線 2 週期" : "";
    this.shell.setStatus(`替換 ${this.replTimes.length}/秒 · 爆音 ${k}/${last20.length} · 發聲 ${s.sounding} / 已建立 ${s.created}${period}`);
  }

  // ------------------------------------------------------------------ agent API (src/engine/mcp.ts)
  // The same state changes as the shell's events, made from code: they update the shell's display (setters do not emit), then act as the
  // event handler does, then flush so a hidden tab (no animation frames) still sends the new tables.
  get isPlaying() {
    return this.playing;
  }
  get spectrumNow(): Spectrum {
    if (this.specStale) {
      this.spectrum = spectrumOf(this.wave);
      this.specStale = false;
    }
    return this.spectrum;
  }
  get smoothNow() {
    return this.shell.getState().knobs.smooth;
  }
  get presetNow() {
    return { index: this.preset, name: PRESETS[this.preset]!.name, edited: this.edited };
  }
  get shellState() {
    return this.shell.getState();
  }
  get ratioNow() {
    return RATIOS[this.ratioIdx]!;
  }
  /** pending (latest) pattern: 16 slots, 0 = off, 1..6 = C D E G A Ċ */
  get patternNow() {
    return Array.from(this.pattern.latest);
  }
  /** Set the whole cycle (256 values, any size: the wave is kept unclipped). One undo step. */
  agentSetWave(points: ArrayLike<number>) {
    this.history.push(this.snapshot());
    this.wave = Float32Array.from(points);
    this.edited = true;
    this.last = null;
    this.afterAgentWave();
  }
  agentSetPreset(i: number) {
    this.setPreset(i);
    this.frame();
  }
  /** Harmonic amplitudes (index 0 = harmonic 1) as sine-phase partials. */
  agentSetHarmonics(amps: ArrayLike<number>) {
    const w = new Float32Array(NP);
    for (let k = 1; k <= Math.min(amps.length, 32); k++) {
      const a = amps[k - 1]!;
      if (a) for (let n = 0; n < NP; n++) w[n] = w[n]! + a * Math.sin((2 * Math.PI * k * n) / NP);
    }
    this.agentSetWave(w);
  }
  private afterAgentWave() {
    this.shell.setPreset(this.presetLabel());
    this.shell.setUndoRedo(this.history.canUndo, this.history.canRedo);
    this.markDirty();
    this.frame();
  }
  agentKnob(name: "fuzz" | "smooth" | "morph" | "release", v: number) {
    this.shell.setKnob(name, v);
    this.onKnob(name, v);
    this.frame();
  }
  agentFader(name: "drive" | "volume" | "tempo", v: number) {
    this.shell.setFader(name, v);
    this.onFader(name, v);
  }
  agentFm(ratio: number | undefined, depth: number | undefined) {
    if (ratio !== undefined) this.ratioIdx = RATIOS.indexOf(ratio);
    if (depth !== undefined) {
      this.depth = depth;
      this.shell.setFmDepth(depth);
    }
    this.sendFm();
    this.frame();
  }
  agentStep(step: number, slot: number) {
    this.setStepSlot(step, slot);
  }
  get tempoBpm() {
    return BPM(this.shell.getState().faders.tempo);
  }
  get releaseSeconds() {
    return RELEASE_S(this.shell.getState().knobs.release);
  }

  // ------------------------------------------------------------------ for checks (window.__exam)
  dump(): Promise<Dump> {
    return this.chain.voices.dump();
  }
  /** for checks: the drawn cycle and what a harmonic stroke does to it */
  get drawn() {
    return Float32Array.from(this.wave);
  }
  harmStroke(s: HarmStroke) {
    this.onHarmStroke(s);
  }
  get fm() {
    return { depth: this.depth, index: fmIndex(this.depth), ratio: RATIOS[this.ratioIdx]! };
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
