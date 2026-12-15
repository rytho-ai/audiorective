// The draw-synth engine: wave state (brushes, undo, presets, harmonics, FM), the 16-step loop with bar-line edits,
// the live replacement stream into the sounding notes. No DOM: the shell glue (app.ts) and the offline measurements (measure/) both drive it.
import { Clock, CycleBarRuler, Timeline, type TickSource } from "@audiorective/clock";
import { createEngine } from "@audiorective/core";
import type { MidiToCvNote } from "@audiorective/midi/web";
import type { HarmStroke, WaveStroke } from "../shell";
import { Pattern, STEPS } from "./pattern";
import { Synth } from "./synth";
import { Brush, N, PRESETS, type Tool, harmonics, playedWave, setHarmonic, sidebands, smoothAll, toTable } from "./wave";

export const RATIOS = [0.5, 1, 1.5, 2, 3, 3.5, 4, 7];
export const START_PRESET = 2; // saw: the wave the synth starts with
export const BETA_MAX = 8; // FM depth 1 = 8 rad of phase modulation
export const bpmOf = (v: number) => 70 + v * 90;
export const releaseOf = (v: number) => 0.06 + v * 1.1;

export interface Replacement {
  perf: number; // performance.now() at the stroke / request
  ctx: number; // context time of the request
  delayMs?: number; // stroke -> first output frame of the new wave, from the library's frame and the platform's output clock
  frame?: number; // first output frame of the new wave (from the library)
  clicks0: number; // click meter count when it started
  flagged?: boolean;
}

export class DrawEngine {
  // state
  drawn: Float32Array = PRESETS[START_PRESET].make();
  preset = START_PRESET;
  edited = false;
  tool: Tool = "pencil";
  knobs = { fuzz: 0.7, smooth: 0.25, morph: 0.62, release: 0.4 };
  faders = { drive: 0.27, volume: 0.66, tempo: 0.44 };
  ratioIdx = 1;
  depth = 0;
  readonly pattern = new Pattern();
  playing = false;
  undoStack: { w: Float32Array; preset: number; edited: boolean }[] = [];
  redoStack: { w: Float32Array; preset: number; edited: boolean }[] = [];
  // measurement
  replacements: Replacement[] = [];
  replaceCount = 0;
  stepLog: { when: number; step: number; heard: number[] }[] = [];
  version = 0; // bumps whenever the wave, depth or ratio views must be recomputed

  private brush = new Brush("pencil", 0.7);
  private gesture: { id: number; harmLast?: number } | null = null;
  private phaseMem = new Float32Array(32);
  private pendingSince: number | null = null;
  drums = true;
  late = 0; // steps scheduled after their time (the note would sound late)
  misses = 0; // clock ticks that landed past the previous window (a scheduling dropout)
  private lastSet: Promise<unknown> = Promise.resolve();
  /** Resolves when every replacement asked for so far has been taken by the worklet (offline renders wait on this). */
  async idle(): Promise<void> {
    do await this.lastSet;
    while (this.inflight || this.dirty);
  }
  private inflight = false;
  private dirty = false;
  private clock: Clock<any> | null = null;
  /** Notes scheduled but maybe not started: kept so an edit before the bar line can take its step back and re-issue it. */
  private scheduled: { bar: number; step: number; when: number; ev: MidiToCvNote | null }[] = [];
  private bar = 0;
  private latched: { id: number; when: number } | null = null; // the newest bar line given to the audio thread
  private stepDur = () => 60 / this.clock!.bpm.value / 4;

  constructor(
    readonly ctx: BaseAudioContext,
    readonly synth: Synth,
    private tickSource?: TickSource,
  ) {
    this.applyAll();
  }

  static async create(ctx: BaseAudioContext, tickSource?: TickSource): Promise<DrawEngine> {
    const synth = await Synth.create(ctx);
    const e = new DrawEngine(ctx, synth, tickSource);
    e.core = createEngine(() => ({}), { context: ctx as AudioContext }).core;
    void synth.setWave(e.effective(), undefined, 0); // a suspended context cannot answer yet; the promise settles after resume
    if (ctx instanceof OfflineAudioContext) await synth.vco.settled();
    return e;
  }
  core: ReturnType<typeof createEngine>["core"] | null = null;

  // ---- derived views -----------------------------------------------------------------------------------------
  effective(): Float32Array {
    return smoothAll(this.drawn, this.knobs.smooth);
  }
  get beta() {
    return BETA_MAX * this.depth;
  }
  get ratio() {
    return RATIOS[this.ratioIdx];
  }
  played(): Float32Array | null {
    return this.depth > 0.001 ? playedWave(this.effective(), this.beta, this.ratio, this.ratio % 1 ? 2 : 1) : null;
  }
  harmView(): Float32Array {
    return harmonics(this.effective()).amp;
  }
  sideView(): Float32Array | null {
    return this.depth > 0.001 ? sidebands(toTable(this.effective()), this.beta, this.ratio) : null;
  }
  get bpm() {
    return bpmOf(this.faders.tempo);
  }
  get heard() {
    return this.pattern.heard;
  }
  get pending() {
    return this.pattern.pending;
  }
  presetName() {
    return PRESETS[this.preset].name + (this.edited ? " *" : "");
  }

  // ---- the replacement stream ---------------------------------------------------------------------------------
  /** Ask the sounding notes to follow the drawn wave. Requests made while one is in flight are merged into the next. */
  requestReplace(): void {
    this.version++;
    this.pendingSince ??= performance.now();
    if (this.inflight) {
      this.dirty = true;
      return;
    }
    this.inflight = true;
    this.dirty = false;
    const rec: Replacement = { perf: this.pendingSince, ctx: this.ctx.currentTime, clicks0: this.synth.clickCount };
    this.replacements.push(rec);
    if (this.replacements.length > 6000) this.replacements.shift();
    this.replaceCount++;
    this.pendingSince = null;
    this.lastSet = this.synth.setWave(this.effective()).then((r) => {
      rec.frame = r.frame;
      if (this.core && this.ctx instanceof AudioContext) rec.delayMs = this.core.time.performanceAt(r.frame / this.ctx.sampleRate) - rec.perf;
      this.inflight = false;
      if (this.dirty) this.requestReplace();
    });
  }

  private snapshot() {
    this.undoStack.push({ w: new Float32Array(this.drawn), preset: this.preset, edited: this.edited });
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  private restore(s: { w: Float32Array; preset: number; edited: boolean }) {
    this.drawn = new Float32Array(s.w);
    this.preset = s.preset;
    this.edited = s.edited;
    this.requestReplace();
  }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push({ w: new Float32Array(this.drawn), preset: this.preset, edited: this.edited });
    this.restore(s);
  }
  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push({ w: new Float32Array(this.drawn), preset: this.preset, edited: this.edited });
    this.restore(s);
  }
  stepPreset(d: -1 | 1) {
    this.setPreset((this.preset + d + PRESETS.length) % PRESETS.length);
  }
  setPreset(i: number) {
    this.snapshot();
    this.preset = i;
    this.drawn = PRESETS[i].make();
    this.edited = false;
    this.requestReplace();
  }
  /** Replace the drawn cycle with `points` (one undo step); the preset pill then shows it as edited. */
  setPoints(points: Float32Array) {
    this.snapshot();
    this.drawn = new Float32Array(points);
    this.edited = true;
    this.requestReplace();
  }

  // ---- drawing -------------------------------------------------------------------------------------------------
  stroke(s: WaveStroke) {
    if (s.phase === "begin") {
      this.snapshot();
      this.gesture = { id: s.id };
      this.brush = new Brush(this.tool, this.knobs.fuzz);
    }
    if (s.phase !== "end") {
      this.brush.apply(this.drawn, s.index, s.value);
      this.edited = true;
      this.requestReplace();
    } else {
      this.gesture = null;
    }
  }
  harmStroke(s: HarmStroke) {
    if (s.phase === "begin") {
      this.snapshot();
      this.gesture = { id: s.id };
    }
    if (s.phase !== "end") {
      const from = this.gesture?.harmLast ?? s.harmonic;
      const lo = Math.min(from, s.harmonic),
        hi = Math.max(from, s.harmonic);
      for (let h = lo; h <= hi; h++) this.setHarm(h, s.amplitude);
      if (this.gesture) this.gesture.harmLast = s.harmonic;
      this.edited = true;
      this.requestReplace();
    } else this.gesture = null;
  }
  /** Set the harmonic of the *heard* cycle (after smooth): the drawn cycle is scaled by the smoothing gain's inverse. */
  setHarm(h: number, amp: number) {
    const kc = 2 + 62 * (1 - this.knobs.smooth) ** 2;
    const g = this.knobs.smooth <= 0.001 ? 1 : 1 / (1 + (h / kc) ** 4);
    const cur = harmonics(this.drawn);
    if (cur.amp[h - 1] > 0.01) this.phaseMem[h - 1] = cur.phase[h - 1];
    this.drawn = setHarmonic(this.drawn, h, amp / g, this.phaseMem[h - 1]);
  }

  // ---- knobs, faders, FM ---------------------------------------------------------------------------------------
  setKnob(name: "fuzz" | "smooth" | "morph" | "release", v: number) {
    this.knobs[name] = v;
    if (name === "release") this.synth.env.params.decay.value = releaseOf(v);
    if (name === "smooth") this.requestReplace();
  }
  setFader(name: "drive" | "volume" | "tempo", v: number) {
    this.faders[name] = v;
    if (name === "drive") this.synth.drive.params.distortion.value = v;
    if (name === "volume") this.synth.channel.params.gain.value = v;
    if (name === "tempo" && this.clock) this.clock.bpm.value = bpmOf(v);
  }
  stepRatio(d: -1 | 1) {
    this.setRatioIndex((this.ratioIdx + d + RATIOS.length) % RATIOS.length);
  }
  setRatioIndex(i: number) {
    this.ratioIdx = i;
    this.synth.vco.params.ratio.value = this.ratio;
    this.version++;
  }
  /** Take over the sound of another engine (an offline copy measures what the live one plays). The pattern and the transport are not copied. */
  adopt(from: DrawEngine, opts: { clean?: boolean } = {}) {
    this.drawn = new Float32Array(from.drawn);
    this.preset = from.preset;
    this.edited = from.edited;
    this.tool = from.tool;
    for (const k of ["fuzz", "smooth", "morph", "release"] as const) this.setKnob(k, from.knobs[k]);
    for (const k of ["drive", "volume", "tempo"] as const) this.setFader(k, from.faders[k]);
    this.setRatioIndex(from.ratioIdx);
    this.setDepth(from.depth);
    if (opts.clean) this.clean();
  }
  /**
   * The chain made linear in the wave table, so a measured output can be compared with an exact expectation: no drive, no delay, and the voice bus
   * turned down so that even a wave that peaks above 1 stays clear of the drive stage's clamp (a clamped peak would be a nonlinearity the measurement
   * would read as a click).
   */
  clean() {
    this.setFader("drive", 0);
    this.synth.delay.params.wet.value = 0;
    this.synth.mix.params.level.value = 0.08;
  }
  setDepth(v: number) {
    this.depth = v;
    this.synth.vco.params.index.value = this.beta;
    this.version++;
  }
  private applyAll() {
    const s = this.synth;
    s.env.params.decay.value = releaseOf(this.knobs.release);
    s.drive.params.distortion.value = this.faders.drive;
    s.channel.params.gain.value = this.faders.volume;
    s.vco.params.ratio.value = this.ratio;
    s.vco.params.index.value = this.beta;
  }

  // ---- the 16-step loop ---------------------------------------------------------------------------------------
  /** A tap on a step. Stopped: heard at once. Playing: heard from the next bar line, and if that line is already scheduled but has not started, on it. */
  pressStep(step: number, secondary: boolean) {
    this.setStep(step, this.pattern.next(step, secondary));
  }
  setStep(step: number, slot: number) {
    const now = this.ctx.currentTime;
    const open = this.playing && !!this.latched && this.latched.when > now; // the next bar line is given to the audio thread, not started
    const heardChanged = this.pattern.set(step, slot, !this.playing || open);
    if (!heardChanged || !open) return;
    const bar = this.latched!;
    for (const e of this.stepLog) if (e.when >= bar.when) e.heard[step] = slot;
    for (const e of this.scheduled) {
      if (e.bar !== bar.id || e.step !== step || e.when <= now) continue;
      e.ev?.cancel();
      e.ev = this.synth.note(slot, e.when, releaseOf(this.knobs.release));
    }
  }
  start(when?: number) {
    if (this.clock) return;
    const timeline = new Timeline({ audioContext: this.ctx as AudioContext, bpm: bpmOf(this.faders.tempo) }).addRuler(
      "loop",
      new CycleBarRuler({ numerator: 4, denominator: 4, bars: 1 }),
    );
    this.clock = new Clock({
      timeline,
      tickSource: this.tickSource,
      tickInterval: 0.01,
      onMiss: () => this.misses++,
      onTick: (w) => {
        for (const { when: t, step } of w.rulers.loop.grid(STEPS)) this.scheduleStep(t, step, this.stepDur());
      },
    });
    this.playing = true;
    this.clock.start(when);
  }
  stop() {
    for (const e of this.scheduled) e.ev?.cancel();
    this.scheduled.length = 0;
    this.synth.keys.allNotesOff();
    this.clock?.stop();
    this.clock?.dispose();
    this.clock = null;
    this.latched = null;
    this.playing = false;
    this.pattern.settle();
    this.stepLog.length = 0;
  }
  private scheduleStep(when: number, step: number, dur: number) {
    const now = this.ctx.currentTime;
    if (when < now) this.late++;
    if (step === 0) {
      this.pattern.latch(); // the bar line: pending edits become heard here, on the scheduled sample
      this.latched = { id: ++this.bar, when };
    }
    this.stepLog.push({ when, step, heard: [...this.pattern.heard] });
    if (this.stepLog.length > 64) this.stepLog.shift();
    const s = this.synth;
    if (this.drums) {
      if (step % 4 === 0) s.playKick(when);
      else if (step % 4 === 2) s.playHat(when);
    }
    // a pluck: the Env decays over the release time while the gate is held for it, so MidiToCv (which frees a voice the moment its gate
    // falls, tail or not) gives each overlapping note its own voice instead of cutting the last tail
    this.scheduled = this.scheduled.filter((e) => e.when > now - 0.5);
    this.scheduled.push({ bar: this.bar, step, when, ev: s.note(this.pattern.heard[step]!, when, releaseOf(this.knobs.release)) });
    // morph: drawn wave toward a sine and back across the bar, one linear ramp per step, scheduled on the audio clock
    const m = (k: number) => this.knobs.morph * (1 - Math.cos((2 * Math.PI * k) / 16)) * 0.5;
    const p = s.vco.params.morph;
    p.setValueAtTime(m(step), when);
    p.linearRampToValueAtTime(m(step + 1), when + dur);
  }
  /** The step the listener hears now (null when stopped). */
  currentStep(heardTime: number): number {
    let cur = -1;
    for (const e of this.stepLog) if (e.when <= heardTime) cur = e.step;
    return this.playing ? cur : -1;
  }
  heardAt(heardTime: number): number[] {
    let h = this.pattern.heard;
    for (const e of this.stepLog) if (e.when <= heardTime) h = e.heard;
    return h;
  }
  dispose() {
    this.stop();
    this.core?.dispose();
  }
}
export { N };
