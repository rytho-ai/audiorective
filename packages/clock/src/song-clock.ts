import { defineModule, jack, param, untracked, type BeatTiming, type CancellableEvent, type ModuleType } from "@audiorective/core";
import type { BarMap } from "./bars";
import type { Clock, ResetReason, Scheduler, SchedulerHandle, SchedulerWindow, TransportChange } from "./Clock";
import type { Timeline } from "./Timeline";

/** One stretch of the transport and the song beats it plays: the shape `LoopFold.segments` of `@audiorective/daw` returns. */
export type SongFoldSegment = Readonly<{
  /** Inclusive start, in the clock's continuous transport beats. */
  transportStart: number;
  /** Exclusive end, in transport beats. */
  transportEnd: number;
  /** The song beat the segment starts on. */
  beatStart: number;
  /** The song beat the segment ends on (exclusive); `beatEnd - beatStart` equals `transportEnd - transportStart`. */
  beatEnd: number;
}>;

/** Maps the clock's continuous transport beats onto song beats, as a looped arrangement does: the transport runs on past the loop end while the song position wraps back. */
export type SongFold = Readonly<{
  /** Splits the half-open transport window `[from, to)` at each wrap into segments that each play a straight run of song beats. */
  segments(from: number, to: number): readonly SongFoldSegment[];
}>;

/** What `createSongClock` takes. */
export interface SongClockOptions {
  /**
   * Maps the clock's transport beats onto song beats (see {@link SongFold}). Read on every window, so a loop edited while playing is followed after the clock's next `refresh()`.
   * Without it the song position is the transport's beat.
   */
  fold?: () => SongFold | undefined;
  /** Display name of the module type (default `"SongClock"`). */
  title?: string;
  /** The sample value of a high gate and of the end of a phase ramp (default 1). A rack whose cables use another convention (skiff-rack: 2) sets it. */
  high?: number;
}

const EPS = 1e-9;

/** The phase ramp's lengths: a beat is a quarter note; a bar follows `clock.meter` and `clock.meterChanges`. */
const DIVISIONS = ["1/4 beat", "1/2 beat", "1 beat", "2 beats", "4 beats", "1 bar", "2 bars", "4 bars"] as const;
type Division = (typeof DIVISIONS)[number];

const OUTPUTS = ["beat", "bar", "phase", "run", "x4", "x2", "x1", "d2", "d4"] as const;
type Output = (typeof OUTPUTS)[number];

/** Clock outputs: the period, in beats, of each square wave (high for its first half). */
const SQUARES: Readonly<Record<"x4" | "x2" | "x1" | "d2" | "d4", number>> = { x4: 0.25, x2: 0.5, x1: 1, d2: 2, d4: 4 };

/** The cycle of `division` that holds song `beat`: a quarter-note division is a multiple of its length from beat 0; one, two or four bars run from the bar line (a multiple of that many bars) at or before it, so they follow signature changes. */
function cycleAt(division: Division, beat: number, bars: BarMap): { start: number; end: number } {
  const length = FIXED_DIVISIONS[division];
  if (length !== undefined) {
    const start = Math.floor(beat / length + EPS) * length;
    return { start, end: start + length };
  }
  const count = division === "1 bar" ? 1 : division === "2 bars" ? 2 : 4;
  const reading = bars.barAt(beat);
  let start = reading.barStart;
  for (let back = ((reading.bar % count) + count) % count; back > 0; back--) start = bars.barAt(start - 1e-6).barStart;
  return { start, end: bars.advanceBars(start, count) };
}

const FIXED_DIVISIONS: Readonly<Partial<Record<Division, number>>> = { "1/4 beat": 0.25, "1/2 beat": 0.5, "1 beat": 1, "2 beats": 2, "4 beats": 4 };

/** One AudioParam event of an output: a step to `value` at `time`, or (`ramp`) a linear ramp that reaches it there. */
type Op = Readonly<{ time: number; value: number; ramp?: true }>;

/** `a` modulo `period`, taken as 0 when `a` is within rounding of a multiple. */
function within(a: number, period: number): number {
  return a - Math.floor(a / period + EPS) * period;
}

/** The steps of a pulse train of `period` beats, high for `width` beats from each multiple of `period`, over song beats `[a0, a1)`: the state at `a0`, then each edge inside. */
function pulseOps(a0: number, a1: number, period: number, width: number, high: number, at: (beat: number) => number): Op[] {
  const ops: Op[] = [{ time: at(a0), value: within(a0, period) < width - EPS ? high : 0 }];
  for (let k = Math.floor(a0 / period); k * period < a1 - EPS; k++) {
    const rise = k * period;
    const fall = rise + width;
    if (rise > a0 + EPS) ops.push({ time: at(rise), value: high });
    if (fall > a0 + EPS && fall < a1 - EPS) ops.push({ time: at(fall), value: 0 });
  }
  return ops;
}

/** Ramps per phase cycle: the beat/time map is piecewise linear between them, so a tempo change inside one cycle is followed to a sixteenth of it. */
const RAMP_STEPS = 16;

/** The phase ramp over song beats `[a0, a1)`: a step to the phase at `a0`, then linear ramps to each subdivision of the cycle, and a jump back to 0 where one cycle ends. */
function phaseOps(
  a0: number,
  a1: number,
  cycleOf: (beat: number) => { start: number; end: number },
  high: number,
  at: (beat: number) => number,
): Op[] {
  const first = cycleOf(a0);
  const ops: Op[] = [{ time: at(a0), value: ((a0 - first.start) / (first.end - first.start)) * high }];
  let here = a0;
  while (here < a1 - EPS) {
    const { start, end: cycleEnd } = cycleOf(here);
    const length = cycleEnd - start;
    const step = length / RAMP_STEPS;
    const next = Math.min(a1, cycleEnd, start + (Math.floor((here - start) / step + EPS) + 1) * step);
    const end = next >= cycleEnd - EPS;
    ops.push({ time: at(next), value: end ? high : ((next - start) / length) * high, ramp: true });
    if (end && next < a1 - EPS) ops.push({ time: at(next), value: 0 });
    here = next;
  }
  return ops;
}

/** The bar pulse over song beats `[a0, a1)`: high for `gate` beats (at most half the bar) from each bar line, whatever the bar's length. */
function barPulseOps(a0: number, a1: number, bars: BarMap, gate: number, high: number, at: (beat: number) => number): Op[] {
  const width = (reading: { barStart: number; barEnd: number }) => Math.min(gate, (reading.barEnd - reading.barStart) / 2);
  const first = bars.barAt(a0);
  const ops: Op[] = [{ time: at(a0), value: first.beatInBar < width(first) - EPS ? high : 0 }];
  for (let reading = first; reading.barStart < a1 - EPS; reading = bars.barAt(reading.barEnd)) {
    const fall = reading.barStart + width(reading);
    if (reading.barStart > a0 + EPS) ops.push({ time: at(reading.barStart), value: high });
    if (fall > a0 + EPS && fall < a1 - EPS) ops.push({ time: at(fall), value: 0 });
    if (!(reading.barEnd > reading.barStart)) break;
  }
  return ops;
}

function hold(target: AudioParam, time: number): void {
  if (typeof target.cancelAndHoldAtTime === "function") target.cancelAndHoldAtTime(time);
  else target.cancelScheduledValues(time);
}

/** The scheduler that writes the song position into the outputs' AudioParams, window by window. */
class SongClockScheduler implements Scheduler {
  private handle?: SchedulerHandle;
  /** The `own` of the latest window, kept to re-emit after a tempo or param change (valid until the transport jumps). */
  private own?: SchedulerWindow["own"];
  /** The transport beat the next window starts on, and the audio time it had when it was emitted. */
  private horizonBeat?: number;
  private horizonTime = 0;
  private readonly ended: Array<{ time: number; listener: () => void }> = [];

  constructor(
    private readonly context: BaseAudioContext,
    private readonly targets: Readonly<Record<Output, AudioParam>>,
    private readonly read: () => { division: Division; gate: number },
    private readonly options: Readonly<{ fold?: () => SongFold | undefined; high: number }>,
  ) {}

  attached(handle: SchedulerHandle): () => void {
    this.handle = handle;
    // a new signature moves the bar lines and the length of a bar-long phase ramp
    return handle.meterMap.subscribe(() => this.restate(this.context.currentTime));
  }

  private get timeline(): Timeline {
    return this.handle!.timeline;
  }

  schedule(window: SchedulerWindow, timing: BeatTiming): void {
    this.flush(window.time.current);
    this.own = window.own;
    this.emit(window.beat.start, window.beat.end, window.own, timing);
    this.horizonBeat = window.beat.end;
    this.horizonTime = timing.beatToTime(window.beat.end);
  }

  /** Writes the outputs for the transport beats `[start, to)`, leaving out what is already past. */
  private emit(start: number, to: number, own: SchedulerWindow["own"], timing: BeatTiming): void {
    // A late window begins in the past. The browser moves a past event to now but keeps its value, which would bend the ramp after it
    // away from the song position, so such a window begins at the beat that sounds now.
    const now = this.context.currentTime;
    const from = timing.beatToTime(start) < now ? Math.max(start, this.timeline.timeToBeat(now)) : start;
    if (!(to > from + EPS)) return;
    const fold = this.options.fold?.();
    const segments = fold ? fold.segments(from, to) : [{ transportStart: from, transportEnd: to, beatStart: from, beatEnd: to }];
    const { division, gate } = this.read();
    const bars = untracked(() => this.handle!.meterMap.value);
    const high = this.options.high;
    const ops = Object.fromEntries(OUTPUTS.map((name) => [name, [] as Op[]])) as Record<Output, Op[]>;
    for (const segment of segments) {
      const a0 = segment.beatStart;
      const a1 = segment.beatEnd;
      if (!(a1 > a0 + EPS)) continue;
      const at = (beat: number) => timing.beatToTime(segment.transportStart + (beat - a0));
      ops.beat.push(...pulseOps(a0, a1, 1, gate, high, at));
      ops.bar.push(...barPulseOps(a0, a1, bars, gate, high, at));
      ops.phase.push(...phaseOps(a0, a1, (beat) => cycleAt(division, beat, bars), high, at));
      ops.run.push({ time: at(a0), value: high });
      for (const [name, period] of Object.entries(SQUARES)) ops[name as keyof typeof SQUARES].push(...pulseOps(a0, a1, period, period / 2, high, at));
    }
    for (const name of OUTPUTS) this.write(name, ops[name], own);
  }

  /** Registers the output's events with the clock, then schedules them: a window the clock already refuses writes nothing. */
  private write(name: Output, ops: readonly Op[], own: SchedulerWindow["own"]): void {
    if (!ops.length) return;
    const target = this.targets[name];
    const last = Math.max(0, ops[ops.length - 1]!.time);
    let scheduled = false;
    let cancelled = false;
    const event: CancellableEvent = {
      cancel: (time) => {
        cancelled = true;
        // an event the clock refuses before it is scheduled leaves the param alone: it would cut events another window put there
        if (scheduled) hold(target, time ?? this.context.currentTime);
      },
      onEnded: (listener) => {
        this.ended.push({ time: last, listener });
      },
    };
    own(event, last);
    if (cancelled) return;
    scheduled = true;
    for (const op of ops) {
      if (op.ramp) target.linearRampToValueAtTime(op.value, op.time);
      else target.setValueAtTime(op.value, op.time);
    }
  }

  /** Tells the clock which owned events are over, so it stops tracking them. */
  private flush(now: number): void {
    for (let i = this.ended.length - 1; i >= 0; i--) {
      if (this.ended[i]!.time > now) continue;
      this.ended.splice(i, 1)[0]!.listener();
    }
  }

  /** Writes the outputs again from audio time `time` to the end of what is already scheduled: the tempo, a param or the meter changed. */
  restate(time: number): void {
    const handle = this.handle;
    if (!handle || !this.own || this.horizonBeat === undefined || handle.state.value !== "playing") return;
    const from = Math.max(time, this.context.currentTime);
    if (from >= this.horizonTime) return;
    handle.cancelFrom(from);
    const beat = this.timeline.timeToBeat(from);
    this.emit(beat, this.horizonBeat, this.own, this.timeline);
    this.horizonTime = this.timeline.beatToTime(this.horizonBeat);
  }

  transport(change: TransportChange): void {
    if (change.type === "resume") void this.handle?.refresh();
    else if (change.type === "tempo") this.restate(change.when);
  }

  reset(reason: ResetReason): void {
    this.own = undefined;
    this.horizonBeat = undefined;
    for (const { listener } of this.ended.splice(0)) listener();
    // a seek keeps the run gate up: the transport goes on playing
    this.silence(reason === "seek" ? ["run"] : []);
  }

  /** Drives every output to 0 now (except `keep`), cancelling what is queued. */
  silence(keep: readonly Output[] = []): void {
    const now = this.context.currentTime;
    for (const name of OUTPUTS) {
      if (keep.includes(name)) continue;
      const target = this.targets[name];
      target.cancelScheduledValues(now);
      target.setValueAtTime(0, now);
    }
  }
}

/**
 * Makes the song-clock module type that follows `clock`: the song position as signals, scheduled on the audio clock against the clock's timeline, so edges land on exact
 * samples and stay right across a seek, a loop (with `options.fold`), a pause and a tempo change. Every output is 0 while the transport is stopped or paused.
 *
 * Params: `division` is the length of the `phase` ramp (a quarter, half, one, two or four beats, or one, two or four bars of the song's signatures); `gate` is the width of the `beat` and
 * `bar` pulses in beats. Outputs: `beat` and `bar` pulse on every beat and bar line; `phase` ramps 0 to 1 over `division`; `run` is high while playing; `x4`, `x2`, `x1`, `d2` and
 * `d4` are 50 % square waves with one rising edge every quarter, half, one, two and four beats (a synth `Lfo` set to Sync follows any of them on its `clock` input).
 * A module built on a context other than the clock's has no meaning: build it on the context the clock runs on (an offline render builds its own clock and its own type).
 */
export function createSongClock(clock: Pick<Clock, "attach">, options: SongClockOptions = {}): ModuleType {
  const high = options.high ?? 1;
  const Type = defineModule({
    type: "song-clock",
    title: options.title ?? "SongClock",
    description:
      "The song position as signals: beat and bar pulses, a phase ramp, a run gate and square clocks at beat divisions, following the transport.",
    params: {
      division: param.choice({ label: "Division", default: "1 beat", choices: DIVISIONS }),
      gate: param.number({ label: "Gate", default: 0.25, min: 0.02, max: 0.9, unit: "beat" }),
    },
    jacks: {
      beat: jack.controlOut({ kind: "gate", label: "Beat", description: "A pulse on every beat." }),
      bar: jack.controlOut({ kind: "gate", label: "Bar", description: "A pulse on every bar line." }),
      phase: jack.controlOut({ label: "Phase", description: "A ramp from 0 to 1 over the division." }),
      run: jack.controlOut({ kind: "gate", label: "Run", description: "High while the transport plays." }),
      x4: jack.controlOut({ kind: "gate", label: "×4", description: "A clock with an edge every quarter beat." }),
      x2: jack.controlOut({ kind: "gate", label: "×2", description: "A clock with an edge every half beat." }),
      x1: jack.controlOut({ kind: "gate", label: "×1", description: "A clock with an edge every beat." }),
      d2: jack.controlOut({ kind: "gate", label: "÷2", description: "A clock with an edge every two beats." }),
      d4: jack.controlOut({ kind: "gate", label: "÷4", description: "A clock with an edge every four beats." }),
    },
    build: ({ context, jacks, params }) => {
      const sources = Object.fromEntries(OUTPUTS.map((name) => [name, new ConstantSourceNode(context, { offset: 0 })])) as Record<
        Output,
        ConstantSourceNode
      >;
      for (const name of OUTPUTS) {
        sources[name].connect(jacks[name]);
        sources[name].start();
      }
      const targets = Object.fromEntries(OUTPUTS.map((name) => [name, sources[name].offset])) as Record<Output, AudioParam>;
      const scheduler = new SongClockScheduler(context, targets, () => ({ division: params.division.value as Division, gate: params.gate.value }), {
        fold: options.fold,
        high,
      });
      const detach = clock.attach(scheduler);
      const restate = () => scheduler.restate(context.currentTime);
      const stops = [params.division.subscribe(restate), params.gate.subscribe(restate)];
      return {
        dispose: () => {
          for (const stop of stops) stop();
          detach();
          scheduler.silence();
          for (const name of OUTPUTS) {
            sources[name].stop();
            sources[name].disconnect();
          }
        },
      };
    },
  });
  return Type as unknown as ModuleType;
}
