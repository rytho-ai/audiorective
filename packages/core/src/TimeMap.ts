/** A window on a `TimeMap` that reports whether the output timestamp stayed steady while it was open. Made by `TimeMap.watch()`. */
export interface TimeWatch {
  /** True while the output timestamp has stayed steady since the watch began (and for the 3 s before it, so a calibration that starts just after a stream restart reads false). It never goes back to true. */
  readonly stable: boolean;
  /** Stops sampling. Safe to call twice; `stable` keeps its last value. */
  dispose(): void;
}

/** Options of `timeMapOf` for the code that owns the graph latency, today the engine. */
export interface TimeMapOptions {
  /** Seconds the graph holds a sound between `start(when)` and the destination (the engine passes `latency / sampleRate`). Default: 0. */
  graphLatency?: () => number;
}

// Output-timestamp pairs are offsets `contextTime - performanceTime / 1000`. The offset is nearly constant, so the map keeps the
// median of recent offsets: a stale pair (about 1 frame in 100, 17-24 ms off in Chromium) is one outlier and the median ignores it,
// where a mean or a latest-wins read would show it as a jump.
const WINDOW_MS = 500; // offsets younger than this make the median...
const MIN_SAMPLES = 5; // ...when there are at least this many; fewer means an isolated read, which gets the newest pair
const KEEP_MS = 4000; // history kept for slew detection
const MAX_KEEP = 400;
const STEP_S = 0.006; // a sample this far from the median is a candidate step...
const STEP_RUN = 3; // ...a step when this many in a row agree (a lone stale pair never gets there)
const BIG_STEP_S = 0.05; // beyond any stale pair seen (up to 25 ms): one sample is a step, as after a stream restart
const UNSTABLE_FOR_MS = 3000; // after a step the map reads unstable for this long
const SLEW_S_PER_S = 0.0015; // a median moving faster than this (1.5 ms per second) is a slew
const SLEW_MIN_SPAN_MS = 1000;
const WATCH_INTERVAL_MS = 50;
const SETTLE_MS = 1.5; // a timer that fires this close to its target is on time

interface Sample {
  at: number; // performance.now() when read
  offset: number; // seconds: contextTime - performanceTime / 1000
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Maps between page time (milliseconds on the `performance.now()` clock, the one `event.timeStamp` uses) and audio-context time
 * (seconds, the one `start(when)` and `currentTime` use), and says what the listener hears. One instance per context: `engine.time`,
 * or `timeMapOf(context)` where there is no engine.
 *
 * **Which clock it trusts.** The platform's output timestamp pair (`getOutputTimestamp()`), which is a measurement of where the audio
 * output is right now in both clocks, smoothed with a median so a stale pair does not show. It does not use `outputLatency`, which is
 * an estimate that can read several ms away from the pair; `outputLatency` is used only when no usable pair exists (an older Safari, an
 * `OfflineAudioContext`, a zeroed pair), as `currentTime` minus `outputLatency`. The graph latency (`engine.latency`) is subtracted for
 * "heard" values, never for `outputAt`.
 */
export class TimeMap {
  private readonly context: AudioContext;
  private graphLatency: () => number;
  private samples: Sample[] = [];
  private lastContextTime = Number.NaN;
  private lastPerformanceTime = Number.NaN;
  private deviantRun = 0;
  private stepAt = Number.NEGATIVE_INFINITY;
  private readonly pending = new Set<() => void>();

  constructor(context: AudioContext, options: TimeMapOptions = {}) {
    this.context = context;
    this.graphLatency = options.graphLatency ?? (() => 0);
  }

  /** Context time, seconds, that the listener is hearing now: the output stage's time minus the graph latency. Smooth between render blocks, so it does not step like `currentTime`; read it once per animation frame. */
  get heard(): number {
    return this.heardAt(performance.now());
  }

  /** Context time, seconds, that the listener was hearing at page time `performanceTime` (ms; pass `event.timeStamp`, `MIDIMessageEvent.timeStamp` or `performance.now()`). Compare it with times you scheduled with `start(when)`. */
  heardAt(performanceTime: number): number {
    return this.outputAt(performanceTime) - this.graphLatency();
  }

  /** Context time, seconds, at the output stage at page time `performanceTime` (ms), without the graph latency. For code that has no engine, such as `MidiRecorder`. */
  outputAt(performanceTime: number): number {
    const offset = this.offset();
    if (offset !== undefined) return offset + performanceTime / 1000;
    // No usable pair: the render clock, moved back by the platform's own output latency estimate (0 where unsupported).
    const latency = typeof this.context.outputLatency === "number" ? this.context.outputLatency : 0;
    return this.context.currentTime - latency + (performanceTime - performance.now()) / 1000;
  }

  /** Page time, ms (the scale of `performance.now()`), at which a sound scheduled with `start(contextTime)` is heard. Use it to time a visual to a sound. */
  performanceAt(contextTime: number): number {
    const offset = this.offset();
    if (offset !== undefined) return (contextTime + this.graphLatency() - offset) * 1000;
    const latency = typeof this.context.outputLatency === "number" ? this.context.outputLatency : 0;
    return performance.now() + (contextTime + this.graphLatency() - (this.context.currentTime - latency)) * 1000;
  }

  /** Runs `callback` once, on the page, when the sound scheduled with `start(contextTime)` is heard (soon, if that is already past). Within a few ms; for a drawn effect call it once and draw on the next frame. Returns a function that cancels it. */
  atHeard(contextTime: number, callback: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      this.pending.delete(cancel);
    };
    const arm = (): void => {
      // The map is re-read each time, so a step or a slew while waiting moves the target instead of firing early.
      const remaining = this.performanceAt(contextTime) - performance.now();
      if (remaining <= SETTLE_MS) {
        cancel();
        callback();
        return;
      }
      timer = setTimeout(arm, Math.max(1, remaining - SETTLE_MS));
    };
    this.pending.add(cancel);
    timer = setTimeout(arm, 0);
    return cancel;
  }

  /** Starts sampling the output timestamp until `dispose()`. `stable` turns false if it stepped (a persistent jump of 6 ms or more, as 100-200 ms after a stream restart) or slewed (more than 1.5 ms per second) at any time since the watch began or in the 3 s before. */
  watch(): TimeWatch {
    let stable = this.isStable();
    const timer = setInterval(() => {
      this.offset();
      if (!this.isStable()) stable = false;
    }, WATCH_INTERVAL_MS);
    const dispose = (): void => {
      clearInterval(timer);
      this.pending.delete(dispose);
    };
    this.pending.add(dispose);
    return {
      get stable() {
        return stable;
      },
      dispose,
    };
  }

  /** Cancels every pending `atHeard` and open `watch`. The engine calls it on its own `dispose()`; the map stays readable. */
  dispose(): void {
    for (const stop of [...this.pending]) stop();
  }

  // True when no step happened in the last 3 s and the offset is not slewing. False while the context is not running.
  private isStable(): boolean {
    if (this.context.state !== "running") return false;
    const now = performance.now();
    if (now - this.stepAt < UNSTABLE_FOR_MS) return false;
    const history = this.samples.filter((s) => now - s.at <= KEEP_MS);
    const first = history[0];
    const last = history[history.length - 1];
    if (!first || !last || last.at - first.at < SLEW_MIN_SPAN_MS) return true;
    const half = Math.max(1, Math.min(8, history.length >> 1));
    const early = history.slice(0, half);
    const late = history.slice(-half);
    const dt = (mean(late.map((s) => s.at)) - mean(early.map((s) => s.at))) / 1000;
    if (dt <= 0) return true;
    return Math.abs(median(late.map((s) => s.offset)) - median(early.map((s) => s.offset))) / dt <= SLEW_S_PER_S;
  }

  // Reads the current pair (once per distinct pair), updates the history and the step detector, and returns the smoothed offset.
  private offset(): number | undefined {
    const pair = this.context.getOutputTimestamp?.();
    const now = performance.now();
    if (
      pair &&
      typeof pair.contextTime === "number" &&
      typeof pair.performanceTime === "number" &&
      Number.isFinite(pair.contextTime) &&
      Number.isFinite(pair.performanceTime) &&
      pair.contextTime > 0 &&
      pair.performanceTime > 0 &&
      (pair.contextTime !== this.lastContextTime || pair.performanceTime !== this.lastPerformanceTime)
    ) {
      this.lastContextTime = pair.contextTime;
      this.lastPerformanceTime = pair.performanceTime;
      this.add({ at: now, offset: pair.contextTime - pair.performanceTime / 1000 });
    }
    if (this.samples.length === 0) return undefined;
    const recent = this.samples.filter((s) => now - s.at <= WINDOW_MS);
    // Fewer than MIN_SAMPLES pairs in the window means nobody is reading often (no frame loop, no watch): take the newest pair as it is,
    // which is what an isolated read has always got. A median over old pairs would lag a real step.
    const used = recent.length >= MIN_SAMPLES ? recent : this.samples.slice(-1);
    return median(used.map((s) => s.offset));
  }

  private add(sample: Sample): void {
    const prior = this.samples.slice(-21);
    if (prior.length >= MIN_SAMPLES) {
      const centre = median(prior.map((s) => s.offset));
      if (Math.abs(sample.offset - centre) > STEP_S) {
        this.deviantRun++;
      } else {
        this.deviantRun = 0;
      }
      const big = Math.abs(sample.offset - centre) > BIG_STEP_S;
      if (this.deviantRun >= STEP_RUN || big) {
        // A persistent or very large step, not a stale pair: follow the new level at once and read unstable for a while.
        this.samples = big ? [] : this.samples.slice(-(STEP_RUN - 1));
        this.stepAt = sample.at;
        this.deviantRun = 0;
      }
    }
    this.samples.push(sample);
    const cutoff = sample.at - KEEP_MS;
    while (this.samples.length > MAX_KEEP || (this.samples.length > MIN_SAMPLES && this.samples[0]!.at < cutoff)) this.samples.shift();
  }
}

function mean(values: number[]): number {
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

const maps = new WeakMap<AudioContext, TimeMap>();

/** The `TimeMap` of `context`: the same instance for every caller, so the engine, a `MidiRecorder` and an app on one context share one history. `engine.time` is this for the engine's context. */
export function timeMapOf(context: AudioContext, options?: TimeMapOptions): TimeMap {
  let map = maps.get(context);
  if (!map) {
    map = new TimeMap(context, options);
    maps.set(context, map);
  } else if (options?.graphLatency) {
    map["graphLatency"] = options.graphLatency;
  }
  return map;
}
