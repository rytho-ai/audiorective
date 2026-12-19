/**
 * The metronome and the count-in: short synthesized ticks scheduled on the audio clock from the transport's bar-aware clicks.
 * The ticks go through their own gain into the context's output, never into the Workspace's mix, so they are not part of any
 * export and the playback Project never holds them. The UI only calls methods (`setEnabled`, `countIn`, `cancelCountIn`).
 *
 * Reads: the Workspace's transport (`clicks`, `bars`, `attach`), which counts bars through every meter change of the playback Project.
 */
import { countInClicks, type CancellableEvent, type Click, type Clock, type SchedulerWindow, type TransportChange } from "@audiorective/clock";

/** How strong a tick is: the first pulse of a bar, an ordinary pulse, or an eighth between the dotted-quarter pulses of a compound meter. */
export type TickKind = "accent" | "beat" | "soft";

/** A 6/8, 9/8 or 12/8 style meter: eighths grouped in threes. Matches the clock's own `"compound"` pulse rule. */
export const isCompound = (numerator: number, denominator: number) => denominator >= 8 && numerator > 3 && numerator % 3 === 0;

/**
 * The strength of a click taken with the clock's `"beat"` pulse (one denominator note). In a compound meter every third eighth is a
 * dotted-quarter pulse and the eighths between are soft; the downbeat is always the accent.
 */
export function tickKind(click: Pick<Click, "pulse" | "downbeat" | "numerator" | "denominator">): TickKind {
  if (click.downbeat) return "accent";
  return isCompound(click.numerator, click.denominator) && click.pulse % 3 !== 0 ? "soft" : "beat";
}

/** Pitch (Hz) and peak level (before the bus) of each kind: the accent is higher and louder. */
export const TICKS: Readonly<Record<TickKind, { hz: number; level: number }>> = {
  accent: { hz: 1568, level: 1 },
  beat: { hz: 1046, level: 0.6 },
  soft: { hz: 1046, level: 0.28 },
};
/** The level of the click bus. The instruments' samples peak well below full scale, so this keeps a click audible over them without being harsh. */
export const CLICK_LEVEL = 0.45;
const ATTACK = 0.002;
const LENGTH = 0.045;
/** A click this much older than the audio clock is dropped instead of sounding late. */
const STALE = 0.03;
/** Two clicks closer than this are one (no real pulse is that short: a sixteenth at 240 bpm is 62 ms). */
const NEAR = 0.01;
/** How far ahead of now a count-in starts its first click, in seconds. */
const COUNT_IN_LEAD = 0.1;

/** A scheduled tick that can still be retracted. */
export type TickHandle = { cancel(time?: number): void };
/** Sounds one tick at an audio time. Replaceable so a test can record instead of synthesizing. */
export type Ticker = (when: number, kind: TickKind) => TickHandle;

/** What a click looked like when it was scheduled; `window.__score.clicks` shows the last ones. */
export type ClickRecord = { when: number; beat: number; kind: TickKind; bar: number; pulse: number; countIn: boolean };

/** How the last count-in ended up against the transport start it was built to meet. */
export type CountInReport = { end: number; started: number; error: number; callLead: number };

export type MetronomeOptions = {
  context: Pick<BaseAudioContext, "currentTime" | "createOscillator" | "createGain" | "destination">;
  /** The Workspace's transport. */
  transport: Pick<Clock, "clicks" | "bars" | "attach" | "refresh">;
  /** Replaces the synthesized tick (tests). */
  ticker?: Ticker;
  /** Current audio time; default the context's clock. */
  now?: () => number;
  /** Waits about `ms` real milliseconds (tests drive it). */
  wait?: (ms: number) => Promise<void>;
};

/** Sleeps `ms` real milliseconds; the last few are spent looking at the clock, because a timer wakes up several milliseconds late. */
async function realWait(ms: number): Promise<void> {
  const until = performance.now() + ms;
  if (ms > 5) await new Promise<void>((resolve) => setTimeout(resolve, ms - 4));
  while (performance.now() < until) await Promise.resolve();
}

/** Synthesizes ticks on `context` through one gain (the click bus) into its destination. */
export function synthTicker(context: MetronomeOptions["context"]): Ticker {
  const bus = context.createGain();
  bus.gain.value = CLICK_LEVEL;
  bus.connect(context.destination);
  return (when, kind) => {
    const { hz, level } = TICKS[kind];
    const t = Math.max(when, context.currentTime);
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = "triangle";
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + ATTACK);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + LENGTH);
    osc.connect(gain).connect(bus);
    osc.start(t);
    osc.stop(t + LENGTH + 0.01);
    let done = false;
    osc.onended = () => {
      done = true;
      gain.disconnect();
    };
    return {
      cancel(time) {
        if (done) return;
        const at = Math.max(time ?? 0, context.currentTime);
        // A tick that has not started is silenced before it does; one that sounds is cut short with a few milliseconds of release.
        if (at <= t) osc.stop(t);
        else {
          gain.gain.cancelScheduledValues(at);
          gain.gain.setTargetAtTime(0, at, 0.002);
          osc.stop(at + 0.015);
        }
      },
    };
  };
}

export class Metronome {
  /** The last 400 clicks scheduled, oldest first. */
  readonly log: ClickRecord[] = [];
  /** How the last count-in ended against the transport start (undefined before the first). */
  lastCountIn: CountInReport | undefined;
  private on = false;
  private pending: { cancelled: boolean; ticks: TickHandle[] } | null = null;
  private readonly ticker: Ticker;
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly transport: MetronomeOptions["transport"];
  private readonly detach: () => void;
  /** How long before a count-in's end `start()` has to be called: what the last start took (`play()` places the transport a short lead ahead). */
  private callLead = 0.04;
  private lastStart: TransportChange | undefined;

  constructor(options: MetronomeOptions) {
    this.transport = options.transport;
    this.ticker = options.ticker ?? synthTicker(options.context);
    this.now = options.now ?? (() => options.context.currentTime);
    this.wait = options.wait ?? realWait;
    this.detach = this.transport.attach({
      schedule: (window) => this.schedule(window),
      transport: (change) => {
        if (change.type === "start") this.lastStart = change;
      },
    });
  }

  get enabled() {
    return this.on;
  }
  /** Whether a count-in is sounding and the transport has not started yet. */
  get counting() {
    return this.pending !== null;
  }

  /** Click with the music while on. Turning it off retracts what was queued ahead. */
  setEnabled(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    // The clock re-queues its look-ahead from now, so a switch made while playing takes hold at once.
    void this.transport.refresh();
  }

  /** Sound a click at an audio time and keep it in the log. */
  private tick(click: Click, countIn: boolean): TickHandle {
    const kind = tickKind(click);
    this.log.push({ when: click.when, beat: click.beat, kind, bar: click.bar, pulse: click.pulse, countIn });
    if (this.log.length > 400) this.log.splice(0, this.log.length - 400);
    return this.ticker(click.when, kind);
  }

  /** The audio times of the clicks queued and not retracted. */
  private readonly queued = new Set<number>();

  private schedule(window: SchedulerWindow) {
    if (!this.on) return;
    const now = this.now();
    for (const click of this.transport.clicks(window, { pulse: "beat" })) {
      if (click.when < now - STALE) continue;
      // A window that begins a hair before a loop wrap can hand out the wrap's downbeat twice, a rounding error apart: one click sounds.
      if ([...this.queued].some((when) => Math.abs(when - click.when) < NEAR)) continue;
      const handle = this.tick(click, false);
      this.queued.add(click.when);
      for (const when of this.queued) if (when < now - 1) this.queued.delete(when);
      const ended: Array<() => void> = [];
      const event: CancellableEvent = {
        cancel: (time) => {
          this.queued.delete(click.when);
          handle.cancel(time);
          ended.splice(0).forEach((listener) => listener());
        },
        onEnded: (listener) => void ended.push(listener),
      };
      window.own(event, click.when);
    }
  }

  /**
   * Sound one bar of clicks in the meter of `startBeat`, at `bpm`, and call `start` so that the transport sounds `startBeat` as the bar ends.
   * `start` must start the transport (`play()` places it a short lead ahead; the call is made that early, learning the lead from the last start).
   * Resolves `"started"` once `start` was called, or `"cancelled"` when `cancelCountIn` ran first (then no click is left sounding and `start` is not called).
   */
  async countIn(startBeat: number, bpm: number, start: () => Promise<void>): Promise<"started" | "cancelled"> {
    this.cancelCountIn();
    const state = { cancelled: false, ticks: [] as TickHandle[] };
    this.pending = state;
    const bars = this.transport.bars.barAt(startBeat);
    const barSeconds = (((bars.numerator * 4) / bars.denominator) * 60) / bpm;
    const end = this.now() + COUNT_IN_LEAD + barSeconds;
    for (const click of countInClicks(this.transport.bars, startBeat, { when: end, bpm, pulse: "beat" })) state.ticks.push(this.tick(click, true));
    // Wait until the call to start() lands the transport on `end`: coarse sleeps first, then short ones.
    for (;;) {
      if (state.cancelled) return "cancelled";
      const remaining = end - this.callLead - this.now();
      if (remaining <= 0) break;
      await this.wait(remaining * 1000);
    }
    if (state.cancelled) return "cancelled";
    this.pending = null;
    this.lastStart = undefined;
    const called = this.now();
    try {
      await start();
    } finally {
      const began = this.lastStart as TransportChange | undefined;
      if (began) {
        // Next time call a little earlier or later by how far this start landed from `end`, so the error shrinks.
        const error = began.when - end;
        this.lastCountIn = { end, started: began.when, error, callLead: began.when - called };
        this.callLead = Math.min(0.2, Math.max(0.005, this.callLead + error));
      }
    }
    return "started";
  }

  /** Silence the count-in's clicks and keep the transport from starting. Does nothing when no count-in is running. */
  cancelCountIn() {
    const state = this.pending;
    if (!state) return;
    state.cancelled = true;
    this.pending = null;
    for (const handle of state.ticks) handle.cancel();
  }

  dispose() {
    this.cancelCountIn();
    this.detach();
  }
}
