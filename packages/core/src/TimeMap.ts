/** What a `TimeWatch` measured over its window, as numbers. Seconds throughout, so `0.0042` is 4.2 ms. */
export interface TimeWatchStats {
  /** Output-timestamp pairs read in the window (kept at 10 a second, so about 10 per second watched). */
  readonly pairs: number;
  /** Seconds the window covers so far (0 before the second pair). */
  readonly duration: number;
  /** Seconds between the 10th and 90th percentile of the pair offsets in the window. A stale pair does not count; a sound platform reads under 0.001. */
  readonly spread: number;
  /** Seconds, the largest jump of the output timestamp in the window (0 if none). A stream restart steps it by 0.1 to 0.2. */
  readonly step: number;
  /** Seconds the output timestamp drifted per second across the window, absolute (0 until the window covers 1 s). Above 0.0015 the watch reads unstable. */
  readonly slew: number;
  /** Seconds since the last step in the window (`Infinity` if none). */
  readonly sinceStep: number;
}

/** Options of `TimeMap.watch()`. */
export interface TimeWatchOptions {
  /** Page time, ms (`event.timeStamp` or `performance.now()`), where the window starts. Default: now. A calibration that starts at its first tap passes that tap's `timeStamp`. At most 30 s back. */
  since?: number;
}

/** A window on a `TimeMap` that reports whether the output timestamp stayed steady inside it. Made by `TimeMap.watch()`; it holds no timer, the map samples on its own. */
export interface TimeWatch {
  /** True when, since the window began, the output timestamp did not step, did not slew, and the context ran. */
  readonly stable: boolean;
  /** A sentence with the numbers behind `stable`, for a message or a log: `steady: spread 0.3 ms over 2.1 s`, `stepped 170.2 ms, 0.4 s ago`, `slewing 3.9 ms per second`, `context is not running`. */
  readonly reason: string;
  /** The numbers of the window, read fresh each time. */
  readonly stats: TimeWatchStats;
  /** Freezes `stable`, `reason` and `stats` at their current values. Safe to call twice. */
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
const SAMPLE_MS = 50; // the map reads the pair this often while the context runs, so no reader has to arrange sampling
const WINDOW_MS = 500; // offsets younger than this make the median...
const MIN_SAMPLES = 5; // ...when there are at least this many; fewer means a map that was just made, which gets the newest pair
const KEEP_MS = 4000; // raw offsets kept for the step detector and the median
const MAX_KEEP = 400;
const HISTORY_EVERY_MS = 100; // a watch reads this coarser record...
const HISTORY_MS = 30000; // ...and a window reaches back this far (steps are logged for as long)
const MAX_HISTORY = 320;
const STEP_S = 0.006; // a sample this far from the median is a candidate step...
const STEP_RUN = 3; // ...a step when this many in a row agree (a lone stale pair never gets there)
const BIG_STEP_S = 0.05; // beyond any stale pair seen (up to 25 ms): one sample is a step, as after a stream restart
const SLEW_S_PER_S = 0.0015; // a median moving faster than this (1.5 ms per second) is a slew
const SLEW_MIN_SPAN_MS = 1000;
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
 * "heard" values, never for `outputAt`. The speaker, DAC or Bluetooth delay beyond what the browser reports is not known to anyone.
 *
 * **Smoothing.** About 1 pair in 100 read is stale (17 to 24 ms off). The map keeps the median of the offsets read in the last 500 ms,
 * so a lone stale pair never shows. It reads the pair itself every 50 ms while the context runs (a timer that costs about 0.1 percent
 * of one core), so an app with no frame loop gets the same smoothing. Only a map less than a quarter of a second old, with fewer than
 * 5 pairs in that window, answers with the newest pair as it is. In headless Chromium the frame-to-frame error of a drawn playhead was
 * p99 0.35 ms, against 9.0 ms from the old `currentTime`-based formula and 5.7 ms from an unfiltered pair. A step of 6 ms or more that
 * 3 samples in a row agree on, or any single jump over 50 ms (the 100 to 200 ms step after a stream restart), is followed at once.
 */
export class TimeMap {
  private readonly context: AudioContext;
  private graphLatency: () => number;
  private samples: Sample[] = [];
  private history: Sample[] = [];
  private steps: { at: number; size: number }[] = [];
  private lastContextTime = Number.NaN;
  private lastPerformanceTime = Number.NaN;
  private deviantRun = 0;
  private sampler: ReturnType<typeof setInterval> | undefined;
  private readonly pending = new Set<() => void>();

  constructor(context: AudioContext, options: TimeMapOptions = {}) {
    this.context = context;
    this.graphLatency = options.graphLatency ?? (() => 0);
    // The map reads the pair on its own while the context runs, so `heardAt` gets the smoothed answer with nobody else reading.
    // A context that cannot tell its state (a bare test double) is taken as running.
    const follow = (): void => (this.context.state === "running" ? this.startSampling() : this.stopSampling());
    context.addEventListener?.("statechange", follow);
    follow();
  }

  /** Context time, seconds, that the listener is hearing now: the output stage's time minus the graph latency. Smooth between render blocks, so it does not step like `currentTime`; read it once per animation frame. */
  get heard(): number {
    return this.heardAt(performance.now());
  }

  /** Context time, seconds, that the listener was hearing at page time `performanceTime` (ms; pass `event.timeStamp`, `MIDIMessageEvent.timeStamp` or `performance.now()`). Compare it with times you scheduled with `start(when)`. It is exact even if the handler runs late, because the event's own timestamp is converted. */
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

  /** Page time, ms (the scale of `performance.now()`), at which a sound scheduled with `start(contextTime)` is heard. The graph latency is added back, so this is when the sound is heard, not when it leaves the output stage. Use it to time a visual to a sound. */
  performanceAt(contextTime: number): number {
    const offset = this.offset();
    if (offset !== undefined) return (contextTime + this.graphLatency() - offset) * 1000;
    const latency = typeof this.context.outputLatency === "number" ? this.context.outputLatency : 0;
    return performance.now() + (contextTime + this.graphLatency() - (this.context.currentTime - latency)) * 1000;
  }

  /** Runs `callback` once, on the page, when the sound scheduled with `start(contextTime)` is heard (soon, if that is already past). It re-reads the map while it waits, so a step moves the target rather than firing early. It fires within a few ms (timer resolution), so use it to start a drawn effect, not to schedule audio. Returns a function that cancels it. */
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

  /**
   * Opens a window on the output timestamp and reports whether it stayed steady inside it: no step (a persistent jump of 6 ms or more, as
   * 100-200 ms after a stream restart), no slew (more than 1.5 ms per second over at least 1 s) and a running context. The window starts at
   * `options.since` (default now), so a calibration that starts after a stream restart has settled reads steady, and one that starts in
   * the middle of it reads the step with its size and age in `reason` and `stats`. The window reaches back at most 30 s. It reads the map's
   * own record, so it holds no timer. Open a watch around a calibration, show `reason` when `stable` is false, and repeat the run.
   */
  watch(options: TimeWatchOptions = {}): TimeWatch {
    const since = options.since ?? performance.now();
    let frozen: { stable: boolean; reason: string; stats: TimeWatchStats } | undefined;
    const read = () => frozen ?? this.report(since);
    const dispose = (): void => {
      frozen ??= this.report(since);
      this.pending.delete(dispose);
    };
    this.pending.add(dispose);
    return {
      get stable() {
        return read().stable;
      },
      get reason() {
        return read().reason;
      },
      get stats() {
        return read().stats;
      },
      dispose,
    };
  }

  /** Cancels every pending `atHeard` and freezes every open `watch`. The engine calls it on its own `dispose()`; the map stays readable and keeps sampling while its context runs. */
  dispose(): void {
    for (const stop of [...this.pending]) stop();
  }

  private startSampling(): void {
    if (this.sampler !== undefined) return;
    // The timer holds the map weakly, so a map whose context is gone (a test double) is not kept alive by it.
    const ref = new WeakRef(this);
    const timer = setInterval(() => {
      const map = ref.deref();
      if (map) map.offset();
      else clearInterval(timer);
    }, SAMPLE_MS);
    (timer as { unref?: () => void }).unref?.();
    this.sampler = timer;
  }

  private stopSampling(): void {
    if (this.sampler !== undefined) clearInterval(this.sampler);
    this.sampler = undefined;
  }

  // The report of the window that began at page time `since`.
  private report(since: number): { stable: boolean; reason: string; stats: TimeWatchStats } {
    this.offset();
    const now = performance.now();
    const window = this.history.filter((s) => s.at >= since);
    const steps = this.steps.filter((s) => s.at >= since);
    const first = window[0];
    const last = window[window.length - 1];
    const span = first && last ? last.at - first.at : 0;
    let slew = 0;
    if (span >= SLEW_MIN_SPAN_MS) {
      const half = Math.max(1, Math.min(8, window.length >> 1));
      const early = window.slice(0, half);
      const late = window.slice(-half);
      const dt = (mean(late.map((s) => s.at)) - mean(early.map((s) => s.at))) / 1000;
      if (dt > 0) slew = Math.abs(median(late.map((s) => s.offset)) - median(early.map((s) => s.offset))) / dt;
    }
    let spread = 0;
    if (window.length >= MIN_SAMPLES) {
      const sorted = window.map((s) => s.offset).sort((a, b) => a - b);
      spread = sorted[Math.floor(0.9 * (sorted.length - 1))]! - sorted[Math.floor(0.1 * (sorted.length - 1))]!;
    }
    const lastStep = steps[steps.length - 1];
    const stats: TimeWatchStats = {
      pairs: window.length,
      duration: span / 1000,
      spread,
      step: steps.reduce((max, s) => Math.max(max, s.size), 0),
      slew,
      sinceStep: lastStep ? (now - lastStep.at) / 1000 : Number.POSITIVE_INFINITY,
    };
    const ms = (seconds: number): string => (seconds * 1000).toFixed(1);
    let stable = false;
    let reason: string;
    if (this.context.state !== "running") reason = `context is not running (${this.context.state})`;
    else if (lastStep) reason = `stepped ${ms(stats.step)} ms, ${stats.sinceStep.toFixed(1)} s ago`;
    else if (slew > SLEW_S_PER_S) reason = `slewing ${ms(slew)} ms per second`;
    else {
      stable = true;
      reason =
        this.samples.length === 0
          ? "no output timestamp pair (the map reads currentTime minus outputLatency)"
          : span < SLEW_MIN_SPAN_MS
            ? `steady so far: no step in ${stats.duration.toFixed(1)} s (a slew needs 1 s to show)`
            : `steady: spread ${ms(spread)} ms, slew ${ms(slew)} ms per second over ${stats.duration.toFixed(1)} s`;
    }
    return { stable, reason, stats };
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
      const size = Math.abs(sample.offset - centre);
      const big = size > BIG_STEP_S;
      if (this.deviantRun >= STEP_RUN || big) {
        // A persistent or very large step, not a stale pair: follow the new level at once and log it for the watches.
        this.samples = big ? [] : this.samples.slice(-(STEP_RUN - 1));
        this.steps.push({ at: sample.at, size });
        this.deviantRun = 0;
      }
    }
    this.samples.push(sample);
    const lastKept = this.history[this.history.length - 1];
    if (!lastKept || sample.at - lastKept.at >= HISTORY_EVERY_MS) this.history.push(sample);
    const horizon = sample.at - HISTORY_MS;
    while (this.history.length > MAX_HISTORY || (this.history.length > 0 && this.history[0]!.at < horizon)) this.history.shift();
    while (this.steps.length > 0 && this.steps[0]!.at < horizon) this.steps.shift();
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
