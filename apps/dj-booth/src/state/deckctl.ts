// state/deckctl.ts: one deck as the app sees it: the audio `LivePlayer` plus track, analysis, grid (with the per-track fixes), cues, loop,
// tempo fader and sync state. Views read its cells; changes go through its methods, which the commands call.
import { cell, pcmFromAudioBuffer, type Cell } from "@audiorective/core";
import type { LivePlayer } from "@audiorective/player";
import { summarizePeaks, type PeakSummary } from "@audiorective/core/peaks";
import type { BeatService, AnalysisState } from "../engine/analysis";
import type { TrackChord } from "../engine/chords";
import { MAX_KEY_SHIFT, shiftKey, type TrackKey } from "../engine/key";
import { analyseBands, type Bands } from "../engine/bands";
import { barPhase, beatAt, gridBpm, gridConfidence, scaleGrid, snapToStep, timeOfBeat, type BeatGrid, type GridConfidence } from "../engine/grid";
import type { Hand } from "../engine/hand";
import type { Strip } from "../engine/strip";
import { settings } from "../core/settings";
import type { TrackEntry } from "./tracks";

export const BEAT_LOOPS = [0.5, 1, 2, 4, 8, 16] as const;
/** beat jump sizes; the deck's size steps through these */
export const JUMP_BEATS = [1, 2, 4, 8, 16, 32] as const;
export const HOT_CUES = 8;
const yieldToMain = () => new Promise<void>((r) => setTimeout(r, 0));
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Where a load is: reading the dropped file into the library, decoding it, or building the waveform and handing it to the player. */
export type LoadStage = "import" | "decode" | "prepare";
export interface LoadState {
  stage: LoadStage;
  /** the file or track name shown in the progress row */
  title: string;
  /** 0..1 when the step can honestly say how far it is, else null (the bar moves without a length) */
  fraction: number | null;
}
/** a load in progress on a deck: step it, and end it (only the newest load on a deck may change or clear the cell) */
export interface LoadHandle {
  stage(stage: LoadStage, fraction?: number | null): void;
  end(): void;
}

/** Peaks of a loaded track: fine ones for the zoom view, coarse ones (about 2400 bins) for the whole-track strip. */
export interface Peaks {
  fine: PeakSummary;
  coarse: PeakSummary;
  /** 1 / the largest absolute peak: draw amplitudes times this so a quiet file still fills the view */
  scale: number;
}

export class DeckCtl {
  readonly track = cell<TrackEntry | null>(null);
  readonly analysis: Cell<AnalysisState> = cell<AnalysisState>({ kind: "idle" });
  /** tempo fader position -1..1 (+ = faster); the ratio is 1 + fader * range */
  readonly fader = cell(0);
  readonly tempoClamped = cell(false);
  readonly quantize = cell(true);
  readonly sync = cell(false);
  readonly keylock: Cell<boolean>;
  /** grid fixes: x2 / ÷2 reading, shift in seconds, which beat (mod 4) is bar 1 (null = the analyser's choice) */
  readonly gridScale = cell<1 | 2 | 0.5>(1);
  readonly gridNudge = cell(0);
  readonly barOverride = cell<number | null>(null);
  readonly loopBeats = cell<number | null>(null);
  /** a manual loop's start, set by LOOP IN and waiting for LOOP OUT (null when none is pending) */
  readonly loopIn = cell<number | null>(null);
  /** how far BEAT JUMP moves, in beats */
  readonly jumpBeats = cell<number>(4);
  readonly cuePoint = cell(0);
  readonly hotcues = cell<(number | null)[]>(Array(HOT_CUES).fill(null));
  /** why the last load or decode failed, in plain text (named in the UI), or null */
  readonly error = cell<string | null>(null);
  /** a track is being imported, decoded or prepared for this deck (null otherwise); the old track, if any, stays until the new one lands */
  readonly loading = cell<LoadState | null>(null);
  private loadingToken = 0;
  /** the grid before any fix; null until analysed */
  readonly baseGrid = cell<BeatGrid | null>(null);
  /** the musical key of the loaded track once analysed (null before, or when the key model could not run) */
  readonly key = cell<TrackKey | null>(null);
  /** the chords of the loaded track (LV-Chordia stretches in source seconds); null before the analysis, with chord analysis off or when the chord model could not run */
  readonly chords = cell<TrackChord[] | null>(null);
  /** key shift in semitones (integers, +-6): written to the player's `pitch`; per deck and per load, 0 for every new track */
  readonly keyShift = cell(0);
  /** the key the audience hears: the analysed key moved by the shift (null while there is none). Hints and headers read this one. */
  readonly effectiveKey = cell<TrackKey | null>(null);
  /** bumps when the track's audio, grid or cues changed in a way a view must redraw for */
  readonly revision = cell(0);
  peaks: Peaks | null = null;
  /** the low / mid / high rms of the loaded track for the coloured waveforms; null until its offline render is done (views draw mono) */
  bands: Bands | null = null;
  /** an overview jump waiting for the next bar line: when the deck reaches source time `at` it moves to `to`, keeping its place in the bar */
  readonly pendingJump = cell<{ at: number; to: number } | null>(null);
  private jumpTimer = 0;
  /** true while a load puts saved per-track state back, so the library does not save it again as a user change */
  restoring = false;
  private cancelAnalysis: (() => void) | null = null;
  private cuePreview = false;
  private loadToken = 0;
  private bend = 0;
  /** the tempo ratio the fader or SYNC asked for; the deck plays it times any momentary bend */
  private ratio = 1;

  constructor(
    readonly id: "A" | "B",
    readonly deck: LivePlayer,
    readonly strip: Strip,
    private readonly beats: BeatService,
    /** plays scratches, backspins and brakes on this deck */
    readonly hand: Hand,
  ) {
    this.keylock = cell(settings.keylockOnLoad.value);
    this.keylock.subscribe((v) => (deck.params.keylock.value = v), { immediate: true });
    this.keyShift.subscribe((v) => (deck.params.pitch.value = v), { immediate: true });
    const effective = () => (this.effectiveKey.value = this.key.value && shiftKey(this.key.value, this.keyShift.value));
    this.key.subscribe(effective);
    this.keyShift.subscribe(effective);
  }

  /** shift the key by whole semitones (clamped to +-6); returns the shift now set */
  setKeyShift(semitones: number): number {
    const n = Math.max(-MAX_KEY_SHIFT, Math.min(MAX_KEY_SHIFT, Math.round(Number.isFinite(semitones) ? semitones : 0)));
    this.keyShift.value = n;
    return n;
  }

  // ---------- grid
  get grid(): BeatGrid | null {
    const base = this.baseGrid.value;
    if (!base) return null;
    let g = this.gridScale.value === 1 ? base : scaleGrid(base, this.gridScale.value);
    const nudge = this.gridNudge.value;
    const bar = this.barOverride.value;
    if (nudge !== 0 || bar !== null) g = { ...g, t0: g.t0 + nudge, barOffset: bar ?? g.barOffset };
    return g;
  }
  get confidence(): GridConfidence | null {
    const b = this.baseGrid.value;
    return b ? gridConfidence(b) : null;
  }
  /** BPM of the grid at original speed (null until analysed) */
  get bpm(): number | null {
    const g = this.grid;
    return g ? gridBpm(g) : null;
  }
  get tempo() {
    return this.ratio;
  }
  get effectiveBpm(): number | null {
    const b = this.bpm;
    return b === null ? null : b * this.deck.effectiveRate;
  }
  /** beat number of the first downbeat at or after the start of the track (bar 1) */
  get firstDownbeat(): number {
    const g = this.grid;
    if (!g) return 0;
    let k = Math.ceil(-g.t0 / g.period - 1e-6);
    for (let i = 0; i < g.beatsPerBar && mod(k - g.barOffset, g.beatsPerBar) !== 0; i++) k++;
    return k;
  }

  // ---------- load
  /** show that `title` is loading here; the returned handle moves it to the next stage and clears it at the end */
  beginLoading(title: string, stage: LoadStage): LoadHandle {
    const mine = ++this.loadingToken;
    this.loading.value = { stage, title, fraction: null };
    return {
      stage: (s, fraction = null) => {
        if (mine === this.loadingToken) this.loading.value = { stage: s, title, fraction };
      },
      end: () => {
        if (mine === this.loadingToken) this.loading.value = null;
      },
    };
  }
  /** Put a decoded track on the deck, restore its saved fixes and start its analysis. The caller has checked the deck is not on air. */
  async load(entry: TrackEntry, buffer: AudioBuffer) {
    const token = ++this.loadToken;
    this.cancelAnalysis?.();
    this.cancelAnalysis = null;
    this.deck.pause();
    this.track.value = entry;
    this.error.value = null;
    this.baseGrid.value = null;
    this.key.value = null;
    this.chords.value = null;
    this.keyShift.value = 0;
    this.restoring = true;
    this.gridScale.value = entry.fix?.scale ?? 1;
    this.gridNudge.value = entry.fix?.nudge ?? 0;
    this.barOverride.value = entry.fix?.barOffset ?? null;
    this.hotcues.value = entry.hotcues ? [...entry.hotcues] : Array(HOT_CUES).fill(null);
    this.restoring = false;
    this.loopBeats.value = null;
    this.loopIn.value = null;
    this.cuePoint.value = 0;
    this.keylock.value = settings.keylockOnLoad.value;
    this.analysis.value = { kind: "idle" };
    // let the "preparing" row paint before the two peak passes block the main thread
    // (the timer covers a hidden tab, where animation frames never fire)
    await new Promise<void>((r) => {
      requestAnimationFrame(() => setTimeout(r, 0));
      setTimeout(r, 100);
    });
    if (token !== this.loadToken) return;
    const pcm = pcmFromAudioBuffer(buffer);
    const fine = summarizePeaks(pcm, { framesPerPeak: 128 });
    await yieldToMain(); // a separate task for each heavy step, so input and the progress row stay live
    if (token !== this.loadToken) return;
    const coarse = summarizePeaks(pcm, { framesPerPeak: Math.max(1, Math.round(buffer.length / 2400)) });
    let top = 0;
    for (let i = 0; i < fine.max.length; i++) top = Math.max(top, fine.max[i]!, -fine.min[i]!);
    this.peaks = { fine, coarse, scale: top > 0 ? 1 / top : 1 };
    this.bands = null;
    this.cancelJump();
    await this.deck.load(buffer);
    if (token !== this.loadToken) return;
    this.revision.value++;
    if (settings.onLoad.value === "start") this.cuePoint.value = 0;
    // the coloured waveform data: after the deck is playable, so it never holds up a load; views draw mono until it lands
    void analyseBands(buffer, { pause: yieldToMain }).then(
      (b) => {
        if (token !== this.loadToken) return;
        this.bands = b;
        this.revision.value++;
      },
      () => {}, // a failed band render leaves the mono waveform, which is still the real audio
    );
    // a per-load cell mirrored onto `analysis` only while this load is current: a cancelled older load must not overwrite a newer state
    const local = cell<AnalysisState>({ kind: "idle" });
    local.subscribe((v) => token === this.loadToken && (this.analysis.value = v));
    const { promise, cancel } = this.beats.analyze(entry.id, buffer, local);
    this.cancelAnalysis = cancel;
    promise.then(
      (a) => {
        if (token !== this.loadToken) return;
        this.baseGrid.value = a.grid;
        this.key.value = a.key ?? null;
        this.chords.value = a.chords ?? null;
        const firstCue = this.hotcues.value.find((c) => c !== null);
        const g = this.grid!;
        this.cuePoint.value =
          settings.onLoad.value === "cue" && firstCue !== undefined && firstCue !== null
            ? firstCue
            : settings.onLoad.value === "start"
              ? 0
              : Math.max(0, timeOfBeat(g, this.firstDownbeat));
        if (!this.deck.cells.playing.value) this.deck.seek(this.cuePoint.value);
        this.revision.value++;
      },
      () => {},
    );
  }

  unload() {
    this.loadToken++;
    this.cancelAnalysis?.();
    this.cancelAnalysis = null;
    this.deck.unload();
    this.track.value = null;
    this.baseGrid.value = null;
    this.key.value = null;
    this.chords.value = null;
    this.keyShift.value = 0;
    this.peaks = null;
    this.bands = null;
    this.cancelJump();
    this.analysis.value = { kind: "idle" };
    this.sync.value = false;
    this.revision.value++;
  }

  /** x2 / ÷2: pressing the same one again returns to the analyser's reading */
  setGridScale(s: 2 | 0.5) {
    if (!this.baseGrid.value) return;
    this.gridScale.value = this.gridScale.value === s ? 1 : s;
    this.barOverride.value = null;
    this.loopExit();
    this.revision.value++;
  }

  // ---------- transport
  /** the place under the needle at context time `t`: the hand's while one is on the record. For display; audio maths reads `deck.positionAt`. */
  recordAt(t = this.deck.context.currentTime): number {
    return this.hand.positionAt(t) ?? this.deck.positionAt(this.deck.cells.playing.value ? t : undefined);
  }
  playPause() {
    if (!this.track.value) return;
    if (this.deck.cells.playing.value) this.deck.pause();
    else this.deck.play();
  }
  /** snap a source time to the quantize step when Q is on and a grid exists */
  snap(t: number, step = settings.quantizeBeats.value): number {
    const g = this.grid;
    return this.quantize.value && g ? snapToStep(g, t, step) : t;
  }
  /** a seek from a click on a waveform or the platter; lands on a beat when "snap to beat grid" is on */
  seekTo(t: number) {
    this.cancelJump();
    const g = this.grid;
    this.deck.seek(settings.snapToGrid.value && g ? snapToStep(g, t, 1) : t);
  }
  /**
   * A jump from the overview. Stopped, without a grid, inside a loop or with Q off it seeks at once (`seekTo`). Playing with Q on, it
   * waits for the next bar line and lands on the start of the clicked bar, so the beat carries on: a later click replaces the pending one.
   */
  jumpTo(t: number) {
    const g = this.grid;
    const d = this.deck;
    if (!g || !this.quantize.value || !d.cells.playing.value || d.cells.loop.value) return this.seekTo(t);
    const barIndex = (x: number) => Math.floor((beatAt(g, x) - g.barOffset) / g.beatsPerBar);
    const barStart = (n: number) => timeOfBeat(g, g.barOffset + n * g.beatsPerBar);
    const pos = d.positionAt();
    let at = barStart(barIndex(pos) + 1);
    if ((at - pos) / Math.max(0.05, d.effectiveRate) < 0.03) at = barStart(barIndex(pos) + 2); // too close to make: take the one after
    const to = Math.max(0, barStart(barIndex(t)));
    if (at >= d.duration) return this.seekTo(t);
    this.pendingJump.value = { at, to };
    this.armJump();
  }
  cancelJump() {
    clearTimeout(this.jumpTimer);
    this.jumpTimer = 0;
    if (this.pendingJump.value) this.pendingJump.value = null;
  }
  /** poll until the deck reaches the bar line: sleep most of the way, then a few ms at a time; the seek adds how far past the line the
   *  deck already is, so a late timer shifts the cut by milliseconds but never the beat */
  private armJump() {
    clearTimeout(this.jumpTimer);
    const j = this.pendingJump.value;
    const d = this.deck;
    if (!j) return;
    if (!d.cells.playing.value || d.cells.loop.value || !this.quantize.value) return this.cancelJump();
    const p = d.positionAt();
    if (p >= j.at) {
      this.pendingJump.value = null;
      d.seek(j.to + (p - j.at));
      return;
    }
    const rate = d.effectiveRate;
    const ms = rate > 0.01 ? ((j.at - p) / rate) * 1000 : 250;
    this.jumpTimer = window.setTimeout(() => this.armJump(), Math.min(250, Math.max(1, ms - 6)));
  }
  /** CUE: playing -> return to the cue point and stop; stopped away from it -> set it here; stopped on it -> preview while held */
  cueDown() {
    if (!this.track.value) return;
    const d = this.deck;
    this.cancelJump();
    if (d.cells.playing.value) {
      d.pause();
      d.seek(this.cuePoint.value);
      return;
    }
    if (Math.abs(d.positionAt() - this.cuePoint.value) > 0.03) {
      this.cuePoint.value = this.snap(d.positionAt());
      d.seek(this.cuePoint.value);
      return;
    }
    this.cuePreview = true;
    d.play();
  }
  cueUp() {
    if (!this.cuePreview) return;
    this.cuePreview = false;
    this.deck.pause();
    this.deck.seek(this.cuePoint.value);
  }

  // ---------- hot cues: empty slot sets (snapped when Q is on), set slot jumps, delete clears
  hotcue(i: number, mode: "jump" | "delete") {
    if (!this.track.value) return;
    const list = [...this.hotcues.value];
    if (mode === "delete") list[i] = null;
    else if (list[i] === null || list[i] === undefined) list[i] = this.snap(this.deck.positionAt());
    else {
      this.cancelJump();
      this.deck.seek(list[i]!);
      return;
    }
    this.hotcues.value = list;
  }

  // ---------- loops: always on the beat grid
  beatLoop(n: number) {
    const g = this.grid;
    if (!g || !this.track.value) return;
    const pos = this.deck.positionAt();
    const start = this.quantize.value ? snapToStep(g, pos, settings.quantizeBeats.value) : pos; // Settings -> Decks -> Quantize
    this.loopBeats.value = n;
    this.deck.setLoop({ start, end: Math.min(this.deck.duration, start + n * g.period) });
  }
  loopScale(f: 0.5 | 2) {
    const n = this.loopBeats.value;
    const g = this.grid;
    const loop = this.deck.cells.loop.value;
    if (n === null || !g || !loop) return;
    const next = n * f;
    if (next < BEAT_LOOPS[0] || next > BEAT_LOOPS[BEAT_LOOPS.length - 1]!) return;
    this.loopBeats.value = next;
    this.deck.setLoop({ start: loop.start, end: loop.start + next * g.period });
  }
  loopExit() {
    this.loopBeats.value = null;
    this.loopIn.value = null;
    this.deck.setLoop(null);
  }
  /** LOOP IN: mark where a manual loop starts (on the quantize step when Q is on); LOOP OUT closes it. */
  loopInPress() {
    if (!this.track.value) return;
    this.loopIn.value = this.snap(this.deck.positionAt());
  }
  /** LOOP OUT: loop from the IN point to here (snapped like IN). Before any IN, or not past it, it does nothing. */
  loopOutPress() {
    const start = this.loopIn.value;
    if (start === null || !this.track.value) return;
    const end = Math.min(this.deck.duration, this.snap(this.deck.positionAt()));
    if (end - start < 0.05) return;
    this.setLoop(start, end);
  }
  /** loop `start`..`end` (source seconds) */
  setLoop(start: number, end: number) {
    const g = this.grid;
    this.loopIn.value = null;
    // a loop of whole beats keeps its length in beats, so ÷2 / 2× and the size buttons read it; any other length is "manual"
    const beats = g ? (end - start) / g.period : null;
    this.loopBeats.value = beats !== null && Math.abs(beats - Math.round(beats * 4) / 4) < 0.01 ? Math.round(beats * 4) / 4 : null;
    this.deck.setLoop({ start, end });
  }
  /**
   * BEAT JUMP: move the playhead by `beats` (negative = back). A whole number of beats keeps the phase, so a synced deck stays on the
   * beat. With a loop on, the loop moves with it (loop move). Needs a grid; without one it does nothing.
   */
  beatJump(beats: number) {
    const g = this.grid;
    const d = this.deck;
    if (!g || !this.track.value || !beats) return;
    this.cancelJump();
    const by = beats * g.period;
    const loop = d.cells.loop.value;
    const pos = d.positionAt();
    if (loop) {
      // keep the loop inside the track: a move that would cross an edge stops at it, still a whole number of beats
      const room = by < 0 ? Math.floor(loop.start / g.period) * g.period : Math.floor((d.duration - loop.end) / g.period) * g.period;
      const move = by < 0 ? -Math.min(-by, room) : Math.min(by, room);
      if (!move) return;
      d.setLoop({ start: loop.start + move, end: loop.end + move });
      d.seek(pos + move);
      return;
    }
    const to = pos + by;
    if (to < 0 || to >= d.duration) return; // past an edge there is no beat to land on
    d.seek(to);
  }
  /** step the jump size up or down through JUMP_BEATS, wrapping at either end (one button can cycle it) */
  stepJumpSize(dir: 1 | -1) {
    const n = JUMP_BEATS.length;
    const i = JUMP_BEATS.indexOf(this.jumpBeats.value as (typeof JUMP_BEATS)[number]);
    this.jumpBeats.value = JUMP_BEATS[((i < 0 ? 2 : i) + dir + n) % n]!;
  }

  // ---------- tempo
  /** the user moved the fader: the deck leaves sync */
  setFader(v: number) {
    this.sync.value = false;
    this.applyFader(Math.max(-1, Math.min(1, v)));
  }
  private applyFader(v: number) {
    this.fader.value = v;
    this.tempoClamped.value = false;
    this.setRatio(1 + v * settings.tempoRange.value);
  }
  /** the range setting changed: keep the same tempo ratio if it fits, else clamp */
  rescaleFader() {
    this.setTempoRatio(this.ratio);
  }
  /** set the tempo ratio (SYNC does this); clamps to the fader range and says so in `tempoClamped` */
  setTempoRatio(r: number) {
    const range = settings.tempoRange.value;
    const clamped = Math.min(1 + range, Math.max(1 - range, r));
    this.tempoClamped.value = Math.abs(clamped - r) > 1e-6;
    this.fader.value = (clamped - 1) / range;
    this.setRatio(clamped);
  }
  /** momentary nudge as a fraction of the rate; 0 releases */
  nudge(fraction: number) {
    this.bend = fraction;
    this.applyRate();
  }
  private setRatio(r: number) {
    this.ratio = r;
    this.applyRate();
  }
  private applyRate() {
    this.deck.params.rate.value = this.ratio * (1 + this.bend);
  }
  get bendFraction() {
    return this.bend;
  }

  // ---------- phase
  /** position inside the bar in beats (0..4) at source time `t` (default: the playhead), or null without a grid */
  phase(t = this.deck.positionAt()): number | null {
    const g = this.grid;
    return g ? barPhase(g, t) : null;
  }
  /**
   * Jump so this deck's bar phase equals `target` beats. Returns the move in milliseconds of source time, or null. When playing the
   * seek lands about 6 ms later, so that much playhead travel is added.
   */
  alignTo(target: number, unit: "bar" | "beat" = "bar"): number | null {
    const g = this.grid;
    if (!g || !this.track.value) return null;
    const size = unit === "bar" ? g.beatsPerBar : 1;
    const pos = this.deck.positionAt();
    const mine = unit === "bar" ? barPhase(g, pos) : mod(beatAt(g, pos), 1);
    let d = (unit === "bar" ? target : mod(target, 1)) - mine;
    d = mod(d + size / 2, size) - size / 2;
    const move = d * g.period;
    const lead = this.deck.cells.playing.value ? 0.006 * this.deck.effectiveRate : 0;
    this.deck.seek(pos + move + lead);
    return move * 1000;
  }
}
