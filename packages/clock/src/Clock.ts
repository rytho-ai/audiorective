import { batch, Cell, readonlyCell, untracked, type BeatTiming, type CancellableEvent, type ReadonlyCell } from "@audiorective/core";
import { BarMap, clickPoints, foldBars } from "./bars";
import type { BarLines, Click, ClickOptions, MeterChange } from "./bars";
import type { SongFold } from "./song-clock";
import { Timeline } from "./Timeline";
import type { Ruler } from "./rulers/Ruler";
import type { TempoParam } from "./TempoParam";
import { WorkerTickSource } from "./TickSource";
import type { TickSource } from "./TickSource";
import type { CoreTickWindow, TimeSignature, TimeSource, TransportState } from "./types";

export type { BeatTiming, CancellableEvent };

export interface MissedGap {
  /** Inclusive beginning of missed scheduling coverage, in absolute AudioContext seconds. */
  gapStart: number;
  /** Exclusive end of missed scheduling coverage, in absolute AudioContext seconds. */
  gapEnd: number;
  /** Seconds between the end of the previous window and the audio clock when the late tick arrived. */
  gapDuration: number;
  /** Seconds of the gap whose events are still scheduled, late: they sound as soon as the tick ran instead of at their time. At most `lateTolerance`. */
  recoveredDuration: number;
  /** Seconds of the gap beyond `lateTolerance`, whose events are dropped. 0 when the whole gap was recovered. */
  lostDuration: number;
}

/** A pending or running refill of the look-ahead: `refresh()`'s waiter, and the one a resume queues. */
type Refill = { queued: boolean; promise: Promise<void>; resolve: () => void };

/**
 * What `onTick` receives. Derive each event from data the window hands you exactly once and nothing is scheduled twice: iterate `rulers.<name>.grid(division)` (or `spans`)
 * instead of computing beat positions by hand. The clock does not enforce this. An event may land past the window edge (a swing or humanize offset from an in-window grid point)
 * and stays safe, because the grid point was handed out once.
 */
export type TickWindow<TRulers extends Record<string, Ruler<unknown, unknown>>> = CoreTickWindow & {
  /** Readings for each configured ruler over this half-open scheduling window. */
  rulers: { [K in keyof TRulers]: TRulers[K] extends Ruler<infer TWin, unknown> ? TWin : never };
  /**
   * Register an event and its absolute audio start time for transport and edit cancellation. `when` must be finite and not negative, else it throws a `RangeError` and cancels the event.
   * Without `own`, sound the window scheduled keeps playing for up to the look-ahead after `pause()`. `pause`, `stop`, `seek`, `start` and `dispose` cancel owned events, sounding ones included;
   * `refresh()` cancels those starting at or after now. The clock drops events that end by themselves. Register a handle with one clock only. A core `Voice` (from `Sampler.trigger()` or
   * `PadBank.trigger()`) fits as `{ cancel: (time) => voice.stop(time), onEnded: (done) => void voice.playing.subscribe((playing) => playing || done()) }`.
   */
  own(event: CancellableEvent, when: number): void;
};

/**
 * The part of a tick window an attached scheduler reads: the beat span to fill, the audio time now, and `own` for cancellable events. It has no `rulers`, because a scheduler is not tied to one timeline's ruler set:
 * derive grid points from the half-open `beat` span and `timing.beatToTime(k * step)`, or read `timeline.rulers.<name>.at(beat)`. A hit that sounds after its slot (swing, an offset) and was retracted by `refresh()` is not in the new span: re-emit it.
 */
export interface SchedulerWindow {
  /** Quarter-note beat interval to schedule, half-open [start, end). */
  beat: {
    /** Inclusive lower boundary in quarter-note beats. */
    start: number;
    /** Exclusive upper boundary in quarter-note beats. */
    end: number;
  };
  /** Audio-clock snapshot for this scheduling tick, in seconds. */
  time: {
    /** Absolute AudioContext seconds at this scheduling tick. */
    current: number;
  };
  /** Registers an event at absolute AudioContext `when` seconds for transport cancellation. */
  own(event: CancellableEvent, when: number): void;
}

/** Why a scheduler is being reset: the transport started, stopped, paused or jumped, or the scheduler is leaving (detached, or the clock was disposed). */
export type ResetReason = "start" | "stop" | "pause" | "seek" | "detach";

export type TransportChangeType = "start" | "stop" | "pause" | "resume" | "seek" | "tempo";

/**
 * One change of the transport, reported after it is applied. `when` is the audio-context time it takes effect (`start(when)` and `resume()` report the time the transport sounds,
 * the others now; a tempo edit reports the time from which the curve may differ, never earlier than now). `beat` is the transport's beat position at
 * `when`: where it starts, resumes, pauses or jumps to, `0` for a stop, and for a tempo change the beat the changed curve passes at `when`.
 */
export type TransportChange = Readonly<{
  /** Transport operation that produced this notification; redundant operations emit nothing. */
  type: TransportChangeType;
  /** Absolute AudioContext seconds at which the change takes effect. */
  when: number;
  /** Quarter-note beat position at the effective audio time; 0 on stop. */
  beat: number;
}>;

/**
 * A pattern, sequencer or generator that follows a clock's windows. `schedule` runs once per look-ahead window and registers its events
 * with `window.own`; `reset` runs when the transport jumps, with the reason, after owned events are cancelled.
 */
export interface Scheduler {
  /** Fills one half-open beat window using the supplied beat/audio-time mapping. */
  schedule(window: SchedulerWindow, timing: BeatTiming): void;
  /**
   * Called before the transport state changes, after owned events are cancelled. "start": `clock.start()` was called (the first window begins at its
   * `offsetBeats`); "stop", "pause", "seek": the transport left or jumped; "detach": the scheduler was detached or the clock disposed. `resume()` does
   * not call it. A scheduler that ignores `reason` resets on every one; one that keeps work queued while stopped keeps it on "start".
   */
  reset?(reason: ResetReason): void;
  /**
   * Optional. Called after each transport change, with the timeline and state already showing it: "start", "stop", "pause", "resume", "seek", and "tempo"
   * (the tempo curve was edited from `change.when`: re-time anything that waits on a beat). Every change is reported once, in call order; `reset` runs
   * first for the ones it covers. `stop()` on a stopped clock and `pause()` / `resume()` that do nothing report nothing.
   */
  transport?(change: TransportChange): void;
  /**
   * Optional. Called once, synchronously inside `attach`, with a handle to the transport the scheduler now follows: its timeline, state and time
   * signature are live at once, so commands issued right after `attach` can compute beats. It can re-queue its look-ahead after an edit
   * (`handle.refresh()`) or leave on its own (`handle.detach()`). May return a cleanup, which runs when the scheduler is detached or the clock is
   * disposed, after `reset`.
   */
  attached?(handle: SchedulerHandle): void | (() => void);
}

/** What a scheduler learns about the transport it was attached to. */
export interface SchedulerHandle {
  /** The beat/time mapping and tempo (`timeline.bpm`) the clock plays. */
  readonly timeline: Timeline;
  /** The transport state, the same cell as `clock.state`. */
  readonly state: ReadonlyCell<TransportState>;
  /** The clock's starting time signature, the same cell as `clock.meter`. */
  readonly meter: ReadonlyCell<TimeSignature>;
  /** The bar arithmetic over `clock.meter` and `clock.meterChanges`, in song beats: a new value (so a subscriber re-runs) whenever either changes. */
  readonly meterMap: ReadonlyCell<BarMap>;
  /** The bar lines of the transport axis, the same object as `clock.bars`: they follow every signature change and the clock's `fold`. Ask it at the moment you need a bar; do not keep its answers across a meter edit. */
  readonly bars: BarLines;
  /** Re-queue the transport's look-ahead from now; resolves after its coalesced refills, including synchronous callback edits, or transport cancellation. Detached: resolves without touching the host. Use instead of cancelFrom, not after it. */
  refresh(): Promise<void>;
  /**
   * Retract the events this scheduler registered with `window.own` whose start time is `time` (audio-context seconds) or later, and only those: other schedulers' events, `onTick` events and this
   * scheduler's earlier events stay. Each is cancelled as on a transport change (`event.cancel(time)`, an error is logged), synchronously; an event already ended is gone already. It does not re-emit any window
   * and does not move the clock's refill point: the span from `time` to the end of the last window this scheduler was given stays empty until the scheduler registers new events for it (through the
   * `own` of the most recent window, valid until the transport jumps). `time` earlier than now also cuts events that are sounding. Does nothing after detach. It does not stop `refresh()`: a later or pending
   * `refresh()` still retracts and re-emits everything from now, so a scheduler that called `cancelFrom` and then `refresh()` must not also re-register by hand.
   */
  cancelFrom(time: number): void;
  /** Detach this scheduler: the function `attach` returned. Idempotent. */
  detach(): void;
}

export interface ClockOptions<TRulers extends Record<string, Ruler<unknown, unknown>>> {
  /** Follow an existing Timeline (borrowed, so other code can share it). Pass this or `context`, not both. */
  timeline?: Timeline<TRulers>;
  /** The AudioContext (or any `{ currentTime }`): the Clock creates and owns its own Timeline. `audioContext` is the same option under Timeline's name. */
  context?: TimeSource;
  /** Alternative to context for creating an owned Timeline; omit when supplying timeline. */
  audioContext?: TimeSource;
  /** Starting tempo of the Clock's own Timeline. Default 120. Only with `context`. */
  bpm?: number;
  /** Time signature, `clock.meter`'s starting value. Default `[4, 4]`. */
  meter?: TimeSignature;
  /** Later time signatures, `clock.meterChanges`' starting value. Default none: every bar is in `meter`. */
  meterChanges?: readonly MeterChange[];
  /** Maps the transport's beats onto song beats when the transport runs on past a loop (see `SongFold`); the signature changes are placed on song beats. Default: the transport beat is the song beat. */
  fold?: () => SongFold | undefined;
  /**
   * Scheduling horizon in seconds; defaults to 0.1. It is the starting size: after a tick arrives later than the window covers (the main thread was busy),
   * the window grows to cover that stall, up to `maxLookAhead`, and `clock.lookAhead` shows the current size.
   */
  lookAhead?: number;
  /** The largest the look-ahead may grow to after a late tick, in seconds; defaults to four times `lookAhead`. Pass `lookAhead` itself to keep the window fixed. */
  maxLookAhead?: number;
  /**
   * How late an event may be and still be scheduled, in seconds; defaults to 0.25. A tick that arrives after the previous window ended still schedules
   * the beats it missed, so those events sound late (a few milliseconds to this tolerance) instead of never. Beats older than the tolerance are dropped
   * and reported as `lostDuration`. 0 drops every missed beat.
   */
  lateTolerance?: number;
  /** Worker wake-up period in seconds; defaults to 0.025. Keep it below `lookAhead`. It has no effect when you pass a `tickSource`. */
  tickInterval?: number;
  /** Called with every window. Optional: schedulers can instead follow the clock with `attach`. */
  onTick?: (window: TickWindow<TRulers>) => void;
  /** Optional callback for an interval missed by the scheduling loop, once per late tick. Without it the clock warns once in the console. The first tick after a start or seek is exempt, since there is no earlier window to have fallen behind. A scheduler of your own must accept an event whose time is already past; `StepSequencer` clamps its hits to now. */
  onMiss?: (gap: MissedGap) => void;
  /** Borrowed tick driver; defaults to an owned WorkerTickSource. */
  tickSource?: TickSource;
}

/**
 * Owns the worker tick loop and the transport. Ticks run continuously from
 * construction (refreshing bpm/ruler `current` readings every tick) whether
 * or not the transport is playing; scheduling windows are only emitted
 * while playing.
 */
export class Clock<TRulers extends Record<string, Ruler<unknown, unknown>> = Record<never, never>> {
  /** Transport state: `"stopped"`, `"playing"` or `"paused"` (not the AudioContext's `"running"`). Read-only: only `start/pause/resume/stop` change it. Shared with `timeline.state`. */
  readonly state: ReadonlyCell<TransportState>;
  /** The starting time signature: the one bars (`"1m"`) are measured in from beat 0 until the first of `meterChanges`. Default `[4, 4]`; writable. Attached schedulers read it through their handle. */
  readonly meter: Cell<TimeSignature>;
  /**
   * The signatures that take over later, each at a quarter-note beat above 0 (`{ beat, numerator, denominator }`, a bar starts where a change sits). Default none; writable, also while playing:
   * bars read after the edit (`bars`, a launch's quantization, `clicks`) follow it, and a scheduler that places bar-aligned events watches `handle.meterMap`. An invalid list makes the next bar reading throw a `RangeError`.
   */
  readonly meterChanges: Cell<readonly MeterChange[]>;
  /** The bar arithmetic over `meter` and `meterChanges` in song beats, replaced whenever either changes. */
  readonly meterMap: ReadonlyCell<BarMap>;
  /** Where the bar lines of this transport are, through every signature change (and the `fold`, when one was passed). Always current: read it where you need a bar. */
  readonly bars: BarLines;
  /**
   * The latest error thrown by an attached scheduler's `schedule`, `reset` or `transport` hook; null until one throws. Only that call is
   * skipped: the other schedulers and the transport keep running, and the console still logs it. A thrown non-`Error` is wrapped with
   * the value as `cause`.
   */
  readonly error: ReadonlyCell<Error | null>;
  private readonly _error = new Cell<Error | null>(null);

  private readonly _timeline: Timeline<TRulers>;
  /** How far ahead of the audio clock the transport schedules now, in seconds. Starts at the `lookAhead` option and grows after a late tick, up to `maxLookAhead`. */
  readonly lookAhead: ReadonlyCell<number>;
  /** How many late ticks (missed windows) this clock has seen: the main thread was busy for longer than the look-ahead covered. Each one is also reported to `onMiss`. */
  readonly misses: ReadonlyCell<number>;
  private readonly _lookAhead = new Cell(0.1);
  private readonly _misses = new Cell(0);
  private readonly _maxLookAhead: number;
  private readonly _lateTolerance: number;
  private readonly _tickInterval: number;
  private _lastTickAt = -Infinity;
  private _warned = false;
  private readonly _onTick: ((window: TickWindow<TRulers>) => void) | undefined;
  private readonly _schedulers = new Set<Scheduler>();
  private readonly _attachCleanups = new Map<Scheduler, () => void>();
  private readonly _onMiss?: (gap: MissedGap) => void;
  private readonly _tickSource: TickSource;
  private readonly _stopTempoWatch: () => void;

  private _previousWindowEndBeat = 0;
  // The last generation handed a window, marked before invoking its callbacks. A fresh segment
  // (start/seek) has no prior emitted window to have fallen behind -- some
  // real time inevitably passes between anchoring the target beat and the
  // tick source's next callback, which would otherwise register as a
  // spurious one-tick miss on every single start/seek. Comparing generations
  // lets that first tick land exactly on the target beat with no false miss.
  private _previousWindowEndGeneration = -1;
  private _startedAt = 0;
  private _disposed = false;
  private readonly _owned = new Map<CancellableEvent, number>();
  // which scheduler's window registered an owned event; onTick events have no entry
  private readonly _owners = new Map<CancellableEvent, Scheduler>();
  private _ticking = false;
  private _refill: Refill | undefined;
  private _cancelling = 0;

  constructor(options: ClockOptions<TRulers>) {
    const source = options.context ?? options.audioContext;
    if (options.timeline && source) throw new TypeError("Clock takes either timeline or context, not both.");
    if (!options.timeline && !source) throw new TypeError("Clock needs a timeline or a context.");
    if (options.timeline && options.bpm !== undefined) throw new TypeError("Clock bpm only applies with context; set it on the timeline you pass.");
    this._timeline = options.timeline ?? (new Timeline({ audioContext: source!, bpm: options.bpm }) as Timeline<TRulers>);
    const lookAhead = options.lookAhead ?? 0.1;
    this._lookAhead.value = lookAhead;
    this._maxLookAhead = options.maxLookAhead ?? lookAhead * 4;
    this._lateTolerance = options.lateTolerance ?? 0.25;
    if (!(this._maxLookAhead >= lookAhead)) {
      throw new RangeError(`Clock maxLookAhead must be at least lookAhead (${lookAhead}), got ${this._maxLookAhead}.`);
    }
    if (!(this._lateTolerance >= 0)) throw new RangeError(`Clock lateTolerance must be zero or more seconds, got ${this._lateTolerance}.`);
    this._tickInterval = options.tickInterval ?? 0.025;
    this.lookAhead = readonlyCell(this._lookAhead);
    this.misses = readonlyCell(this._misses);
    this._onTick = options.onTick;
    this._onMiss = options.onMiss;
    this._tickSource = options.tickSource ?? new WorkerTickSource((options.tickInterval ?? 0.025) * 1000);
    this.state = this._timeline.state;
    const meter = options.meter ?? [4, 4];
    if (!Number.isInteger(meter[0]) || !Number.isInteger(meter[1]) || meter[0] < 1 || meter[1] < 1) {
      throw new RangeError(`Clock meter must be [numerator, denominator] positive integers, got [${meter[0]}, ${meter[1]}].`);
    }
    this.meter = new Cell<TimeSignature>(meter);
    this.meterChanges = new Cell<readonly MeterChange[]>(options.meterChanges ?? []);
    this.meterMap = readonlyCell(() => new BarMap(this.meter.value, this.meterChanges.value));
    this.bars = foldBars(
      {
        barAt: (beat) => untracked(() => this.meterMap.value).barAt(beat),
        ceilToBar: (beat, every) => untracked(() => this.meterMap.value).ceilToBar(beat, every),
        advanceBars: (beat, bars) => untracked(() => this.meterMap.value).advanceBars(beat, bars),
      },
      options.fold ?? (() => undefined),
    );
    this.error = readonlyCell(this._error);
    this._stopTempoWatch = this._timeline.bpm._onChange((when) => this._notify({ type: "tempo", when, beat: this._timeline.timeToBeat(when) }));
    this._tickSource.start(() => this._tick());
  }

  /** The tempo: this clock's `timeline.bpm`. */
  get bpm(): TempoParam {
    return this._timeline.bpm;
  }

  /**
   * The transport's current beat, read live from the audio clock (a plain getter, not tracked: read it per frame). It advances while playing, holds the paused beat,
   * is reset to 0 by stop(), and is negative during a count-in started with `start(when, -4)`; a `start(when)` still ahead reads its start beat.
   */
  get beat(): number {
    return this._timeline.timeToBeat(this._timeline.now);
  }

  /** The beat/time mapping this clock plays. */
  get timeline(): Timeline<TRulers> {
    return this._timeline;
  }

  /**
   * The clicks of a window: one per pulse of every bar in `window.beat`, at their audio time, with the bar's number, the pulse's place in it and `downbeat` on the first. Pass the window an `onTick`
   * callback or a scheduler's `schedule` receives; each click is handed out once, so a metronome built on it never doubles a click. Bars follow `meter`, `meterChanges` and the tempo.
   * `options.pulse` picks what counts as one pulse (see `ClickPulse`). A number makes this a step grid for any sound of your own: `{ pulse: 0.5 }` hands out every eighth note.
   */
  clicks(window: Readonly<{ beat: Readonly<{ start: number; end: number }> }>, options?: ClickOptions): Generator<Click> {
    return clickPoints(this.bars, window.beat.start, window.beat.end, this._timeline, options);
  }

  /**
   * Follow this clock with a scheduler: it receives every window after `onTick`, with this clock's timeline as its timing. Several schedulers
   * share one transport and stay beat-aligned. Returns an idempotent detach function: it cancels this scheduler's owned events at now, calls
   * `scheduler.reset("detach")`, and stops its windows while other registrations keep playing. A scheduler with an
   * `attached(handle)` hook is called synchronously with its transport's `timeline`, `state` and `meter` (and `refresh()` after its own edits) and may return a cleanup
   * that runs on detach. A scheduler with a `transport(change)` hook hears every start, stop, pause, resume, seek and tempo change.
   * Attaching while playing refreshes the look-ahead so the scheduler's first hits are not missed. An error thrown by a scheduler is logged
   * and does not stop the others.
   */
  attach(scheduler: Scheduler): () => void {
    if (this._disposed) throw new DOMException("Clock is disposed.", "InvalidStateError");
    if (this._schedulers.has(scheduler)) throw new DOMException("Clock already has this scheduler attached.", "InvalidStateError");
    this._schedulers.add(scheduler);
    let detached = false;
    const detach = () => {
      if (!this._schedulers.delete(scheduler)) return;
      detached = true;
      this._cancelOwned(false, this._timeline.now, scheduler);
      this._resetScheduler(scheduler, "detach");
      this._cleanupScheduler(scheduler);
    };
    if (scheduler.attached) {
      try {
        const cleanup = scheduler.attached({
          timeline: this._timeline as unknown as Timeline,
          state: this.state,
          meter: readonlyCell(this.meter),
          meterMap: this.meterMap,
          bars: this.bars,
          refresh: () => (this._schedulers.has(scheduler) ? this.refresh() : Promise.resolve()),
          cancelFrom: (time: number) => {
            if (!detached) this._cancelSchedulerFrom(scheduler, time);
          },
          detach,
        });
        if (typeof cleanup === "function") this._attachCleanups.set(scheduler, cleanup);
      } catch (error) {
        this._schedulers.delete(scheduler);
        throw error;
      }
    }
    this.refresh();
    return detach;
  }

  private _cleanupScheduler(scheduler: Scheduler): void {
    const cleanup = this._attachCleanups.get(scheduler);
    if (!cleanup) return;
    this._attachCleanups.delete(scheduler);
    try {
      cleanup();
    } catch (error) {
      console.error("Clock scheduler cleanup failed:", error);
    }
  }

  private _schedulerFailed(error: unknown): void {
    this._error.value = error instanceof Error ? error : new Error("Clock scheduler failed.", { cause: error });
  }

  private _resetSchedulers(reason: ResetReason): void {
    for (const scheduler of [...this._schedulers]) this._resetScheduler(scheduler, reason);
  }

  private _resetScheduler(scheduler: Scheduler, reason: ResetReason): void {
    try {
      scheduler.reset?.(reason);
    } catch (error) {
      console.error("Clock scheduler reset failed:", error);
      this._schedulerFailed(error);
    }
  }

  private _notify(change: TransportChange): void {
    if (this._disposed) return;
    for (const scheduler of [...this._schedulers]) {
      if (!scheduler.transport) continue;
      try {
        scheduler.transport(change);
      } catch (error) {
        console.error("Clock scheduler transport hook failed:", error);
        this._schedulerFailed(error);
      }
    }
  }

  /** Starts from stopped, resumes a pause, and preserves position and queued events when already playing. Call context.resume() from the user gesture. */
  play(): void {
    const state = this._timeline._transportState;
    if (state === "stopped") this.start();
    else if (state === "paused") this.resume();
  }

  /**
   * Begins playback with the Web Audio shape: beat `offsetBeats` sounds at audio-context time `when`, exactly,
   * following the tempo curve from there. Always a position jump (bumps `generation`).
   *
   * - `when` defaults to now. A `when` in the past is clamped to now (like `AudioScheduledSourceNode.start`).
   * - A `when` in the future puts the transport in `"playing"` immediately; no window reaches past `offsetBeats`, so
   *   nothing is scheduled to sound before `when`, and `position` stays at its start value until `when`.
   * - `offsetBeats` defaults to 0 and may be negative (a count-in before beat 0).
   *
   * The V1 tempo-automation caveat applies when the start lands on/after a scheduled tempo event; see the clock design spec's ST-6.
   */
  start(when?: number, offsetBeats = 0): void {
    const atBeat = offsetBeats;
    if (when !== undefined && !Number.isFinite(when)) throw new RangeError(`Clock start time must be finite seconds, got ${when}`);
    if (!Number.isFinite(atBeat)) throw new RangeError(`Clock start offset must be finite beats, got ${atBeat}`);
    this._finishRefill();
    this._cancelOwned();
    this._resetSchedulers("start");
    // one change: effects watching `state` never see the new state with stale bookkeeping
    batch(() => this._timeline._start(atBeat, when));
    this._previousWindowEndBeat = atBeat;
    // deliberately NOT updating _previousWindowEndGeneration here: it must
    // stay stale (mismatching the just-bumped generation) so the first tick
    // recognizes this as a fresh segment and skips the miss check; _tick()
    // catches it up when that generation actually dispatches its first window.
    this._startedAt = Math.max(this._timeline.now, when ?? 0);
    this._notify({ type: "start", when: this._startedAt, beat: atBeat });
  }

  /**
   * Stops without resetting position. Unowned look-ahead audio keeps
   * sounding; events registered with a tick window are cancelled.
   *
   * A no-op unless the transport is playing. Pausing a *stopped* clock would
   * otherwise mint a resumable paused state that no `start()` ever anchored:
   * `stop()` resets `_previousWindowEndBeat` to 0 without bumping
   * `generation`, so the following `resume()` produces a segment the miss
   * check treats as continuous, and the first tick reports a spurious gap and
   * skips past beat 0 — dropping the events there.
   */
  pause(): void {
    if (this._timeline._transportState !== "playing") return;
    this._finishRefill();
    this._cancelOwned();
    this._resetSchedulers("pause");
    this._timeline._pause();
    this._notify({ type: "pause", when: this._timeline.now, beat: this._timeline.timeToBeat(this._timeline.now) });
  }

  /**
   * Continues from the frozen position — not a position jump, `generation`
   * unchanged. A no-op unless the transport is paused, so a stray resume can't
   * rewind a running clock or start a stopped one (see `Timeline._resume`).
   *
   * `pause()` cancelled the owned events of the look-ahead window, so the first window after a resume starts at
   * the paused beat (not where the pre-pause window ended) and is queued at once, in one microtask like `refresh()`.
   * The paused beat sounds one `tickInterval` from now, like a `start(when)` still ahead: every beat from the resume
   * point on is queued before it is due, and `change.when` of the "resume" report is that time. A note that pause, stop or seek cut stays cut: a window plays the notes that start inside it,
   * so resume does not retrigger the rest of a note that began before the resume point.
   */
  resume(): void {
    if (this._timeline._transportState !== "paused") return;
    const beat = this._timeline.timeToBeat(this._timeline.now);
    const lead = this._tickInterval;
    this._timeline._resume(lead);
    this._previousWindowEndBeat = beat;
    // like start() and seek(): stale on purpose, so the first tick is a fresh segment and reports no miss for the time spent paused
    this._previousWindowEndGeneration = -1;
    // queued before the report, so a scheduler that calls `refresh()` from its "resume" hook shares this refill
    const refill = this._queueRefill();
    queueMicrotask(() => {
      if (this._refill === refill && refill.queued) this._tick();
    });
    this._notify({ type: "resume", when: this._timeline.now + lead, beat });
  }

  /** Stops and resets position to beat 0. */
  stop(): void {
    this._finishRefill();
    this._cancelOwned();
    this._resetSchedulers("stop");
    const wasStopped = this._timeline._transportState === "stopped";
    this._timeline._stop();
    this._previousWindowEndBeat = 0;
    if (!wasStopped) this._notify({ type: "stop", when: this._timeline.now, beat: 0 });
  }

  /** Jumps to `beat`. Bumps `generation`; the next window starts exactly at `beat` (beats may re-appear). */
  seek(beat: number): void {
    this._finishRefill();
    this._cancelOwned();
    this._resetSchedulers("seek");
    this._timeline._seek(beat);
    this._previousWindowEndBeat = beat;
    this._notify({ type: "seek", when: this._timeline.now, beat });
    // see start(): _previousWindowEndGeneration deliberately stays stale here too
  }

  /**
   * Revoke owned events starting at or after now, then refill from that same audio-clock boundary.
   *
   * The retraction and the boundary capture are synchronous. The refill is not: it runs as one
   * microtask after the current synchronous work, so `onTick` is never re-entered from inside the caller
   * (a callback, an effect or a launcher method that edits and refreshes). Further calls before that
   * microtask are no-ops: nothing has been refilled yet, so there is nothing new to retract, and the
   * first boundary stays the refill's start so no beat is skipped. Any transport call (`start`, `pause`,
   * `stop`, `seek`, `dispose`) cancels the pending refill; a tick that runs first performs it.
   *
   * `from` (audio-context seconds, default now) moves the boundary: events starting before it stay, those at or after it are retracted, and the refill starts at the beat the transport
   * reaches there. Use it for a change that takes effect at a known time ahead, such as a tempo edit scheduled with `setValueAtTime(bpm, from)`.
   *
   * Resolves after the coalesced refill, including any further refresh requested synchronously by its
   * callbacks, or when a transport call cancels it. Stopped, paused or disposed: already resolved, no refill.
   * Await it before starting an offline render; no manual tick or microtask fence is needed. Acts only while playing. A hit exactly at now belongs to the refill and is emitted once; an already-started hit
   * (`when` before now) stays active. It does not touch manual pad hits or other unregistered sound. Any number of edits in one task rebuild the look-ahead once, so `batch()` is not needed for the re-queue.
   */
  refresh(from?: number): Promise<void> {
    if (this._disposed || this._timeline._transportState !== "playing") return Promise.resolve();
    if (this._refill?.queued) return this._refill.promise;
    // Events before `from` are kept as they are: a change that takes effect later (a tempo edit a little ahead) does not move them, and a hit a moment from sounding is not retracted and re-sent too late.
    const now = from === undefined ? this._timeline.now : Math.max(from, this._timeline.now);
    const refill = this._queueRefill();
    this._cancelOwned(true, now);
    if (this._refill !== refill) return refill.promise;
    // Before the first dispatch, start/seek still owns the exact fill boundary.
    // Invalidate event ownership without replacing that boundary with a later now.
    const firstWindowPending = this._timeline.generation !== this._previousWindowEndGeneration;
    const boundary = this._previousWindowEndBeat;
    const nowBeat = this._timeline._invalidate(now);
    // A `from` ahead of the last window's end leaves nothing between them to refill or to skip: the refill starts where the last window ended.
    const ahead = from !== undefined && from > this._timeline.now;
    this._previousWindowEndBeat = firstWindowPending ? boundary : ahead ? Math.min(nowBeat, boundary) : nowBeat;
    queueMicrotask(() => {
      if (this._refill === refill && refill.queued) this._tick();
    });
    return refill.promise;
  }

  /** Marks a refill queued (creating its waiter on the first request) and returns it; the caller schedules the microtask that ticks. */
  private _queueRefill(): Refill {
    let refill = this._refill;
    if (!refill) {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => {
        resolve = done;
      });
      refill = { queued: false, promise, resolve };
      this._refill = refill;
    }
    refill.queued = true;
    return refill;
  }

  private _finishRefill(): void {
    const refill = this._refill;
    this._refill = undefined;
    refill?.resolve();
  }

  /** Stops the tick loop for good (terminates the underlying worker/timer). */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._finishRefill();
    this._tickSource.stop();
    this._stopTempoWatch();
    this._cancelOwned();
    this._resetSchedulers("detach");
    for (const scheduler of [...this._schedulers]) this._cleanupScheduler(scheduler);
    this._schedulers.clear();
  }

  private _cancelOwned(fromNow = false, now = this._timeline.now, owner?: Scheduler): void {
    this._cancelling++;
    try {
      for (const [event, when] of [...this._owned]) {
        if (owner && this._owners.get(event) !== owner) continue;
        if (fromNow && when < now) continue;
        this._owned.delete(event);
        this._owners.delete(event);
        try {
          event.cancel(now);
        } catch (error) {
          console.error("Clock event cancellation failed:", error);
        }
      }
    } finally {
      this._cancelling--;
    }
  }

  private _cancelSchedulerFrom(scheduler: Scheduler, time: number): void {
    if (!this._schedulers.has(scheduler)) return;
    this._cancelling++;
    try {
      for (const [event, when] of [...this._owned]) {
        if (this._owners.get(event) !== scheduler || when < time) continue;
        this._owned.delete(event);
        this._owners.delete(event);
        try {
          event.cancel(time);
        } catch (error) {
          console.error("Clock event cancellation failed:", error);
        }
      }
    } finally {
      this._cancelling--;
    }
  }

  private _own(event: CancellableEvent, when: number, generation: number, owner?: Scheduler): void {
    if (!Number.isFinite(when) || when < 0) {
      event.cancel();
      throw new RangeError("Clock owned event time must be finite, non-negative seconds.");
    }
    if (
      this._disposed ||
      this._cancelling ||
      (owner && !this._schedulers.has(owner)) ||
      this._timeline._transportState !== "playing" ||
      this._timeline.generation !== generation
    ) {
      event.cancel();
      return;
    }
    this._owned.set(event, when);
    if (owner) this._owners.set(event, owner);
    else this._owners.delete(event);
    const forget = () => {
      this._owned.delete(event);
      this._owners.delete(event);
    };
    try {
      event.onEnded(forget);
    } catch (error) {
      forget();
      event.cancel();
      throw error;
    }
  }

  /** Counts a late tick, grows the window to cover the stall it showed, reports the gap and, once, warns when nobody listens. */
  private _noteMiss(gap: MissedGap, stall: number): void {
    const before = this._lookAhead.value;
    const grown = Math.min(this._maxLookAhead, Math.max(before, stall + this._tickInterval));
    batch(() => {
      this._misses.value += 1;
      this._lookAhead.value = grown;
    });
    if (this._onMiss) {
      this._onMiss(gap);
    } else if (!this._warned) {
      this._warned = true;
      const ms = (seconds: number) => Math.round(seconds * 1000);
      console.warn(
        `Clock: the scheduling tick arrived ${ms(stall)} ms after the last one, later than the ${ms(before)} ms look-ahead covers (the main thread was busy). ` +
          `Events from the gap were scheduled late${gap.lostDuration > 0 ? ` (${ms(gap.lostDuration)} ms older than lateTolerance were dropped)` : ""}, ` +
          `and the look-ahead grew to ${ms(grown)} ms. Start there with new Clock({ lookAhead: ${(Math.ceil(grown * 20) / 20).toFixed(2)} }), ` +
          `or free the main thread. clock.misses counts them and onMiss reports each.`,
      );
    }
  }

  private _tick(): void {
    // a tick already in flight (posted by the worker before terminate())
    // can still arrive after dispose() -- ignore it
    if (this._disposed) return;
    if (this._ticking) return;
    this._ticking = true;
    // Keep its completion open if a refill callback requests another pass.
    if (this._refill) this._refill.queued = false;
    try {
      const now = this._timeline.now;
      const sinceLastTick = now - this._lastTickAt;
      this._lastTickAt = now;

      // reactive surfaces refresh every tick regardless of transport state
      this._timeline.bpm._refresh(now);
      this._timeline._refreshRulerCurrents(now);

      if (this._timeline._transportState !== "playing") return;

      const generation = this._timeline.generation;
      const freshSegment = generation !== this._previousWindowEndGeneration;

      let startBeat = this._previousWindowEndBeat;
      const nowBeat = this._timeline.timeToBeat(now);
      if (!freshSegment && nowBeat > startBeat) {
        // The tick fired late: the audio clock moved past the end of the previous window. Web Audio plays a start time in the past at once,
        // so the beats of the gap are still scheduled (they sound late) up to the tolerance; only older ones are dropped.
        const gapDuration = now - this._timeline.beatToTime(startBeat);
        const recoveredDuration = Math.min(gapDuration, this._lateTolerance);
        const gap: MissedGap = {
          gapStart: startBeat,
          gapEnd: nowBeat,
          gapDuration,
          recoveredDuration,
          lostDuration: gapDuration - recoveredDuration,
        };
        if (gap.lostDuration > 0) startBeat = this._timeline.timeToBeat(now - this._lateTolerance);
        this._noteMiss(gap, sinceLastTick);
      }

      const lookAhead = this._lookAhead.value;
      const endBeat = this._timeline.timeToBeat(now + lookAhead);
      if (endBeat > startBeat) {
        const coreWindow: CoreTickWindow = {
          time: { started: this._startedAt, current: now, lookAheadEnd: now + lookAhead },
          beat: { start: startBeat, end: endBeat },
          generation,
          transport: { state: this._timeline._transportState, position: this._timeline.position },
        };
        const window = {
          ...coreWindow,
          rulers: this._timeline._readWindowRulers(coreWindow),
          own: (event: CancellableEvent, when: number) => this._own(event, when, generation),
        } as TickWindow<TRulers>;
        // The window is now being handed to user callbacks. Mark it before any
        // callback can refresh, but a callback's seek/start still mints a fresh generation.
        this._previousWindowEndGeneration = generation;
        this._onTick?.(window);
        for (const scheduler of [...this._schedulers]) {
          if (this._timeline.generation !== generation) break; // a callback moved the transport: this window is stale
          try {
            const own = (event: CancellableEvent, when: number) => this._own(event, when, generation, scheduler);
            scheduler.schedule({ ...window, own }, this._timeline);
          } catch (error) {
            console.error("Clock scheduler failed:", error);
            this._schedulerFailed(error);
          }
        }
      }

      if (this._timeline.generation === generation) {
        this._previousWindowEndBeat = endBeat;
      }
    } finally {
      this._ticking = false;
      if (this._refill && !this._refill.queued) this._finishRefill();
    }
  }
}
