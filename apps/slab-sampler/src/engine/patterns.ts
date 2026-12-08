import { cell } from "@audiorective/core";
import { Clock, type BeatTiming, type Scheduler, type SchedulerHandle, type SchedulerWindow, type TransportChange } from "@audiorective/clock";
import type { Slab } from "./engine";
import type { Performer } from "./performer";

export const PATTERNS = 16;
export const MAX_BARS = 4;
export const BAR = 16; // steps per bar
const STEP = 0.25; // beats per step (a 16th)
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** A pattern: 1..4 bars of 16 steps, a velocity (0 = rest) per step for every pad that has a row. Rows keep all 64 steps, so growing `bars` brings back what a shorter length hid. */
export interface Pattern {
  bars: number;
  rows: Map<string, Float32Array>;
}

/** One stretch of the transport a pattern owns: step = (g - g0) mod length, for the global 16th steps g from `from` on. `chain` is the chain position it came from, or -1. */
interface Seg {
  g0: number;
  from: number;
  pat: number;
  chain: number;
}

export interface HitRec {
  g: number;
  step: number;
  pat: number;
  pad: string;
  when: number;
  vel: number;
  cancelled: boolean;
  /** seconds the hit was already past when it was emitted (a late tick); 0 when it was on time */
  late: number;
}

/**
 * The pattern layer: 16 patterns, a swing, a chain and the rules that switch between them, as one `Scheduler` attached to the engine's `Clock`.
 * Every 16th step of the transport (counted from beat 0, a bar line every 16) belongs to exactly one pattern (a `Seg`); a hit is emitted once, from the
 * window its swung time falls in, and registered with `window.own` so an edit's `handle.refresh()` retracts and re-emits it.
 */
export class PatternPlayer implements Scheduler {
  readonly clock: Clock;
  readonly patterns: Pattern[] = Array.from({ length: PATTERNS }, () => ({ bars: 1, rows: new Map() }));
  /** swing in percent: 50 straight, 75 the odd steps half a step late */
  readonly swing = cell(50);
  readonly tempo = cell(120);
  /** the pattern the step screen edits and the next start plays */
  readonly editPat = cell(0);
  readonly chain = cell<number[]>([]);
  readonly armed = cell(false);
  /** bumped on every edit, for the screens */
  readonly rev = cell(0);
  /** set to an array to record every emitted hit (the timing checks read it) */
  log: HitRec[] | null = null;
  segLog: Seg[] | null = null;
  /** seconds the last late scheduling tick was late by (`clock.misses` counts them) */
  lastMiss = 0;
  private segs: Seg[] = [];
  private plan = { pat: 0, chain: -1 };
  private handle: SchedulerHandle | null = null;
  private timing: BeatTiming | null = null;

  constructor(
    private readonly gb: Slab,
    private readonly perf: Performer,
  ) {
    // the 3D view shares the page's main thread: a look-ahead that already covers a slow frame keeps ticks from arriving late. Edits do not wait for it,
    // they retract and re-queue the window (handle.refresh()).
    this.clock = new Clock({
      context: gb.core.context,
      bpm: 120,
      lookAhead: 0.2,
      maxLookAhead: 0.6,
      onMiss: (gap) => (this.lastMiss = gap.gapDuration),
    });
    this.clock.attach(this);
  }

  // ---- Scheduler ----
  attached(h: SchedulerHandle) {
    this.handle = h;
    this.timing = h.timeline;
  }
  reset() {
    this.segs = [];
  }
  transport(c: TransportChange) {
    if (c.type === "tempo") void this.handle?.refresh();
  }
  schedule(w: SchedulerWindow, timing: BeatTiming) {
    this.timing = timing;
    if (!this.segs.length) this.segs.push({ g0: 0, from: -Infinity, ...this.plan });
    const delay = this.swingBeats();
    const g1 = Math.max(0, Math.floor(w.beat.start / STEP) - 1);
    const g2 = Math.ceil(w.beat.end / STEP);
    while (this.segs.length > 1 && this.segs[1]!.from <= g1 - 8) this.segs.shift();
    for (let g = g1; g <= g2; g++) {
      const b = g * STEP + (g % 2 ? delay : 0);
      if (b < w.beat.start || b >= w.beat.end) continue;
      const { seg, step } = this.at(g);
      const when = timing.beatToTime(b);
      const stepSec = timing.beatToTime(b + STEP) - when;
      for (const [padId, row] of this.patterns[seg.pat]!.rows) {
        const vel = row[step]!;
        if (vel <= 0) continue;
        const pad = this.perf.padById(padId);
        const voice = pad && this.perf.playSeq(pad, vel, when, stepSec);
        if (!voice) continue;
        const rec: HitRec | null = this.log
          ? { g, step, pat: seg.pat, pad: padId, when, vel, cancelled: false, late: Math.max(0, this.gb.core.context.currentTime - when) }
          : null;
        if (rec) this.log!.push(rec);
        w.own(
          {
            cancel: (t?: number) => {
              if (rec && (t === undefined || t <= when + 1e-9)) rec.cancelled = true;
              voice.stop(t);
            },
            onEnded: (done: () => void) => void voice.playing.subscribe((p) => p || done()),
          },
          when,
        );
      }
    }
  }

  // ---- the timeline of patterns ----
  private len(pat: number) {
    return this.patterns[pat]!.bars * BAR;
  }
  /** The segment and the step in its pattern for global step g; a chain extends itself as time passes. */
  at(g: number) {
    const segs = this.segs;
    for (;;) {
      const last = segs[segs.length - 1]!;
      const end = last.g0 + this.len(last.pat);
      if (last.chain < 0 || g < end) break;
      const ch = this.chain.value;
      if (!ch.length) {
        last.chain = -1;
        break;
      }
      const pos = (last.chain + 1) % ch.length;
      const next = { g0: end, from: end, pat: ch[pos]!, chain: pos };
      segs.push(next);
      this.segLog?.push(next);
    }
    let i = segs.length - 1;
    while (i > 0 && segs[i]!.from > g) i--;
    const seg = segs[i]!;
    return { seg, step: mod(g - seg.g0, this.len(seg.pat)) };
  }
  private swingBeats() {
    return (STEP * 2 * (this.swing.value - 50)) / 100;
  }
  private beatNow() {
    return this.timing!.timeToBeat(this.gb.core.context.currentTime + 0.004);
  }
  get playing() {
    return this.clock.state.value === "playing";
  }

  /**
   * Choose what plays: at the next bar line, or (immediate) at the next step, in the same place of its first bar. With the transport stopped it
   * is what the next start plays. `chainPos` 0 starts the chain.
   */
  request(pat: number, immediate: boolean, chainPos = -1) {
    this.plan = { pat, chain: chainPos };
    if (!this.playing || !this.timing || !this.segs.length) {
      this.segs = [];
      return this.touch();
    }
    const beat = this.beatNow();
    const from = immediate ? Math.ceil(beat / STEP - 1e-9) : (Math.floor(beat / BAR / STEP) + 1) * BAR;
    const seg = { g0: immediate ? from - mod(from, BAR) : from, from, pat, chain: chainPos };
    this.segs = this.segs.filter((s) => s.from < from);
    this.segs.push(seg);
    this.segLog?.push(seg);
    this.touch();
    return seg;
  }
  /** the global step the queued (not yet playing) request lands on, or null */
  queuedFrom(): number | null {
    const g = this.heardStep();
    const s = this.segs.find((x) => x.from > (g ?? 0));
    return s ? s.from : null;
  }
  /** pattern and chain position queued for later, or null */
  queued() {
    const g = this.heardStep();
    if (g === null) return null;
    return this.segs.find((x) => x.from > g) ?? null;
  }

  async start() {
    const ctx = this.gb.core.context;
    if (ctx.state !== "running") await ctx.resume();
    if (this.plan.chain < 0) this.plan = { pat: this.editPat.value, chain: -1 };
    this.segs = [];
    this.clock.start(ctx.currentTime + 0.06);
    this.rev.value++;
  }
  stop() {
    this.clock.stop();
    this.segs = [];
    this.rev.value++;
  }

  // ---- what is heard now (screens) ----
  /** the global step whose hits have just sounded, from the perceived time; null when stopped */
  heardStep(): number | null {
    if (!this.playing || !this.timing || !this.segs.length) return null;
    const beat = this.timing.timeToBeat(this.gb.core.perceivedTime);
    if (beat < 0) return null;
    let g = Math.floor(beat / STEP);
    if (g % 2 && beat < g * STEP + this.swingBeats()) g--;
    return g;
  }
  /** the playing pattern and the step in it, or null */
  heard() {
    const g = this.heardStep();
    if (g === null) return null;
    const { seg, step } = this.at(g);
    return { g, pat: seg.pat, step, chain: seg.chain };
  }

  // ---- edits (each re-queues the look-ahead) ----
  private touch() {
    this.rev.value++;
    if (this.playing) void this.handle?.refresh();
  }
  row(pat: number, padId: string, create = false) {
    const p = this.patterns[pat]!;
    let r = p.rows.get(padId);
    if (!r && create) p.rows.set(padId, (r = new Float32Array(BAR * MAX_BARS)));
    return r;
  }
  velocity(pat: number, padId: string, step: number) {
    return this.row(pat, padId)?.[step] ?? 0;
  }
  setStep(pat: number, padId: string, step: number, vel: number) {
    this.row(pat, padId, true)![step] = Math.min(1, Math.max(0, vel));
    this.touch();
  }
  clearStep(pat: number, padId: string, step: number) {
    const r = this.row(pat, padId);
    if (r) r[step] = 0;
    this.touch();
  }
  clearRow(pat: number, padId: string) {
    this.patterns[pat]!.rows.delete(padId);
    this.touch();
  }
  clear(pat: number) {
    this.patterns[pat]!.rows.clear();
    this.touch();
  }
  copy(src: number, dst: number) {
    if (src === dst) return;
    const s = this.patterns[src]!;
    this.patterns[dst] = { bars: s.bars, rows: new Map([...s.rows].map(([k, v]) => [k, v.slice()])) };
    this.touch();
  }
  setBars(pat: number, bars: number) {
    this.patterns[pat]!.bars = Math.min(MAX_BARS, Math.max(1, bars));
    this.touch();
  }
  setSwing(percent: number) {
    this.swing.value = Math.min(75, Math.max(50, Math.round(percent)));
    this.touch();
  }
  setTempo(bpm: number) {
    const v = Math.min(200, Math.max(40, Math.round(bpm)));
    this.tempo.value = v;
    this.gb.buses.tempo.value = v;
    this.clock.bpm.value = v;
  }
  isEmpty(pat: number) {
    for (const r of this.patterns[pat]!.rows.values()) if (r.some((v) => v > 0)) return false;
    return true;
  }
  addToChain(pat: number) {
    if (this.chain.value.length >= 16) return false;
    this.chain.value = [...this.chain.value, pat];
    this.rev.value++;
    return true;
  }
  clearChain() {
    this.chain.value = [];
    this.rev.value++;
  }

  /** Real-time entry: the pad press lands on the nearest 1/16 of the heard position, in the pattern that is playing. */
  recordHit(padId: string, vel: number): boolean {
    if (!this.armed.value || !this.playing || !this.timing || !this.segs.length) return false;
    const beat = this.timing.timeToBeat(this.gb.core.perceivedTime);
    const g = Math.round(beat / STEP);
    if (g < 0) return false;
    const { seg, step } = this.at(g);
    this.setStep(seg.pat, padId, step, vel);
    return true;
  }
}
