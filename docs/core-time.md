---
title: Time
---

Sound is scheduled on the `AudioContext` clock, but a key press or a drawn playhead lives in page time. This page explains which clock to use for a position, and how `engine.time` converts between the two.

## Which time base for a position model

An app that tracks where a player is (a playhead, a deck position, a beat counter) keeps an anchor and a rate: `position(t) = anchorPosition + (t - anchorTime) * rate`. The anchor is a time on one clock, and every later `t` must come from the same clock. Two clocks are on offer, and they answer different questions:

| Question                                                        | Time base                                                      | Why                                                                                                            |
| --------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| What should the screen show now (playhead, meters)?             | `engine.time.heard`                                            | It is the time the listener hears, so a drawn playhead lands on the sound                                      |
| Which note did that key press hit? When did the player hear it? | `engine.time.heardAt(event.timeStamp)`                         | An event stamps page time; this converts it to the context time the player was hearing, comparable with `when` |
| When on the page do I flash for a sound I scheduled at `t`?     | `engine.time.atHeard(t, fn)` or `engine.time.performanceAt(t)` | The reverse: context time to the page clock, with output and graph latency in it                               |
| When do I start, seek, schedule or sync something?              | `ctx.currentTime`                                              | Every `start(when)`, `setValueAtTime` and look-ahead window is in context time                                 |
| Is deck A's beat on deck B's beat (sync, phase)?                | `ctx.currentTime`                                              | Both are scheduled in context time; an offset shared by both cancels out only if both use the same base        |

Mix the two and the position is off by a constant: the anchor was written in one base and read in the other, so the playhead (or a beat grid, or a sync target) sits **a fixed distance from the audio, equal to the output latency** (`ctx.outputLatency` plus the graph latency). On a laptop speaker that is a few milliseconds; on Bluetooth it is a visible fraction of a beat. The error is constant, not growing, which makes it look like a calibration problem when it is a bookkeeping one.

```typescript
import type { AudioEngine } from "@audiorective/core";

declare const ctx: AudioContext;
declare const engine: AudioEngine; // `engine.core` of a `createEngine` consumer

class PositionModel {
  private anchorPosition = 0;
  private anchorTime = 0; // context seconds
  private rate = 1;
  private playing = false;

  /** Maths and sync: context time. Pass `at` to evaluate a moment you are scheduling. */
  position(at = ctx.currentTime): number {
    return this.playing ? this.anchorPosition + (at - this.anchorTime) * this.rate : this.anchorPosition;
  }

  /** Drawing: the position the listener is hearing right now. */
  heardPosition(): number {
    return this.position(engine.time.heard);
  }

  play(when = ctx.currentTime): void {
    this.anchorPosition = this.position(when);
    this.anchorTime = when;
    this.playing = true;
  }
}

const deck = new PositionModel();
deck.play();
requestAnimationFrame(() => drawPlayhead(deck.heardPosition())); // the picture follows the sound
declare function drawPlayhead(seconds: number): void;
```

Rule: anchors and arithmetic stay in context time; only the last step before pixels (and a record-quantize comparison) moves to `time.heard`. Never write an anchor from `time.heard`, and never draw from `ctx.currentTime` on a device with latency.

## Page time and audio time (`engine.time`)

Three clocks meet in a page. The audio clock is `ctx.currentTime`, in seconds, and it advances once per 128-frame render block, about 10.7 ms. The page clock is `performance.now()` and every DOM `event.timeStamp`, in milliseconds. The third is the sound that reaches the listener, which is later than both by the graph and output latency.

`engine.time` is one shared map between them. `timeMapOf(ctx)` gives the same object without an engine, and a `MidiRecorder` on that context uses it. The example judges a key press against scheduled notes, lights a lamp when a click is heard, and checks that the platform clock stayed steady during a calibration.

```typescript
import type { AudioEngine } from "@audiorective/core";

declare const engine: AudioEngine;
declare const noteTimes: readonly number[]; // context seconds, each scheduled with start(when)
declare function playClick(when: number): void;
declare function flash(): void;

// Judge a key press against the notes: exact even if the handler runs late, because the event's own timestamp is converted.
function errorMs(e: KeyboardEvent): number {
  const heard = engine.time.heardAt(e.timeStamp);
  const nearest = noteTimes.reduce((a, b) => (Math.abs(b - heard) < Math.abs(a - heard) ? b : a));
  return (heard - nearest) * 1000;
}

// Light a lamp when a click is heard, not when it is scheduled.
const when = engine.context.currentTime + 1;
playClick(when);
engine.time.atHeard(when, flash);

// A calibration window: ask the map whether the platform's clock reference moved while taps were recorded.
const watch = engine.time.watch(); // the window starts now; pass { since: firstTap.timeStamp } to start it at a past event
// ... record taps with heardAt(e.timeStamp), then:
const usable = watch.stable; // false: ask the player to repeat
const why = watch.reason; // "stepped 170.2 ms, 0.4 s ago", "slewing 3.9 ms per second", "steady: spread 0.3 ms ..."
const { step, slew, spread, duration } = watch.stats; // the numbers behind it, in seconds
watch.dispose(); // freezes stable, reason and stats
```

## Reference

Everything below is generated from the declarations and their JSDoc.

### TimeMap

<!-- api: core TimeMap -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Maps between page time (milliseconds on the `performance.now()` clock, the one `event.timeStamp` uses) and audio-context time (seconds, the one `start(when)` and `currentTime` use), and says what the listener hears. One instance per context: `engine.time`, or `timeMapOf(context)` where there is no engine. **Which clock it trusts.** The platform's output timestamp pair (`getOutputTimestamp()`), which is a measurement of where the audio output is right now in both clocks, smoothed with a median so a stale pair does not show. It does not use `outputLatency`, which is an estimate that can read several ms away from the pair; `outputLatency` is used only when no usable pair exists (an older Safari, an `OfflineAudioContext`, a zeroed pair), as `currentTime` minus `outputLatency`. The graph latency (`engine.latency`) is subtracted for "heard" values, never for `outputAt`. The speaker, DAC or Bluetooth delay beyond what the browser reports is not known to anyone. **Smoothing.** About 1 pair in 100 read is stale (17 to 24 ms off). The map keeps the median of the offsets read in the last 500 ms, so a lone stale pair never shows. It reads the pair itself every 50 ms while the context runs (a timer that costs about 0.1 percent of one core), so an app with no frame loop gets the same smoothing. Only a map less than a quarter of a second old, with fewer than 5 pairs in that window, answers with the newest pair as it is. In headless Chromium the frame-to-frame error of a drawn playhead was p99 0.35 ms, against 9.0 ms from the old `currentTime`-based formula and 5.7 ms from an unfiltered pair. A step of 6 ms or more that 3 samples in a row agree on, or any single jump over 50 ms (the 100 to 200 ms step after a stream restart), is followed at once.

```typescript fragment: generated from the declarations
class TimeMap {
  constructor(context: AudioContext, options?: TimeMapOptions);
  get heard(): number;
  heardAt(performanceTime: number): number;
  outputAt(performanceTime: number): number;
  performanceAt(contextTime: number): number;
  atHeard(contextTime: number, callback: () => void): () => void;
  watch(options?: TimeWatchOptions): TimeWatch;
  dispose(): void;
}
```

| Member            | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `heard`           | Context time, seconds, that the listener is hearing now: the output stage's time minus the graph latency. Smooth between render blocks, so it does not step like `currentTime`; read it once per animation frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `heardAt()`       | Context time, seconds, that the listener was hearing at page time `performanceTime` (ms; pass `event.timeStamp`, `MIDIMessageEvent.timeStamp` or `performance.now()`). Compare it with times you scheduled with `start(when)`. It is exact even if the handler runs late, because the event's own timestamp is converted.                                                                                                                                                                                                                                                                                                                                                                |
| `outputAt()`      | Context time, seconds, at the output stage at page time `performanceTime` (ms), without the graph latency. For code that has no engine, such as `MidiRecorder`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `performanceAt()` | Page time, ms (the scale of `performance.now()`), at which a sound scheduled with `start(contextTime)` is heard. The graph latency is added back, so this is when the sound is heard, not when it leaves the output stage. Use it to time a visual to a sound.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `atHeard()`       | Runs `callback` once, on the page, when the sound scheduled with `start(contextTime)` is heard (soon, if that is already past). It re-reads the map while it waits, so a step moves the target rather than firing early. It fires within a few ms (timer resolution), so use it to start a drawn effect, not to schedule audio. Returns a function that cancels it.                                                                                                                                                                                                                                                                                                                      |
| `watch()`         | Opens a window on the output timestamp and reports whether it stayed steady inside it: no step (a persistent jump of 6 ms or more, as 100-200 ms after a stream restart), no slew (more than 1.5 ms per second over at least 1 s) and a running context. The window starts at `options.since` (default now), so a calibration that starts after a stream restart has settled reads steady, and one that starts in the middle of it reads the step with its size and age in `reason` and `stats`. The window reaches back at most 30 s. It reads the map's own record, so it holds no timer. Open a watch around a calibration, show `reason` when `stable` is false, and repeat the run. |
| `dispose()`       | Cancels every pending `atHeard` and freezes every open `watch`. The engine calls it on its own `dispose()`; the map stays readable and keeps sampling while its context runs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

<!-- /api -->

### timeMapOf

<!-- api: core timeMapOf -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

The `TimeMap` of `context`: the same instance for every caller, so the engine, a `MidiRecorder` and an app on one context share one history. `engine.time` is this for the engine's context.

```typescript fragment: generated from the declarations
function timeMapOf(context: AudioContext, options?: TimeMapOptions): TimeMap;
```

<!-- /api -->

### TimeMapOptions

<!-- api: core TimeMapOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Options of `timeMapOf` for the code that owns the graph latency, today the engine.

```typescript fragment: generated from the declarations
interface TimeMapOptions {
  graphLatency?: () => number;
}
```

| Member         | What it does                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `graphLatency` | Seconds the graph holds a sound between `start(when)` and the destination (the engine passes `latency / sampleRate`). Default: 0. |

<!-- /api -->

### TimeWatch

<!-- api: core TimeWatch -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

A window on a `TimeMap` that reports whether the output timestamp stayed steady inside it. Made by `TimeMap.watch()`; it holds no timer, the map samples on its own.

```typescript fragment: generated from the declarations
interface TimeWatch {
  readonly stable: boolean;
  readonly reason: string;
  readonly stats: TimeWatchStats;
  dispose(): void;
}
```

| Member      | What it does                                                                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stable`    | True when, since the window began, the output timestamp did not step, did not slew, and the context ran.                                                                                       |
| `reason`    | A sentence with the numbers behind `stable`, for a message or a log: `steady: spread 0.3 ms over 2.1 s`, `stepped 170.2 ms, 0.4 s ago`, `slewing 3.9 ms per second`, `context is not running`. |
| `stats`     | The numbers of the window, read fresh each time.                                                                                                                                               |
| `dispose()` | Freezes `stable`, `reason` and `stats` at their current values. Safe to call twice.                                                                                                            |

<!-- /api -->

### TimeWatchOptions

<!-- api: core TimeWatchOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Options of `TimeMap.watch()`.

```typescript fragment: generated from the declarations
interface TimeWatchOptions {
  since?: number;
}
```

| Member  | What it does                                                                                                                                                                                  |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `since` | Page time, ms (`event.timeStamp` or `performance.now()`), where the window starts. Default: now. A calibration that starts at its first tap passes that tap's `timeStamp`. At most 30 s back. |

<!-- /api -->

### TimeWatchStats

<!-- api: core TimeWatchStats -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

What a `TimeWatch` measured over its window, as numbers. Seconds throughout, so `0.0042` is 4.2 ms.

```typescript fragment: generated from the declarations
interface TimeWatchStats {
  readonly pairs: number;
  readonly duration: number;
  readonly spread: number;
  readonly step: number;
  readonly slew: number;
  readonly sinceStep: number;
}
```

| Member      | What it does                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pairs`     | Output-timestamp pairs read in the window (kept at 10 a second, so about 10 per second watched).                                                    |
| `duration`  | Seconds the window covers so far (0 before the second pair).                                                                                        |
| `spread`    | Seconds between the 10th and 90th percentile of the pair offsets in the window. A stale pair does not count; a sound platform reads under 0.001.    |
| `step`      | Seconds, the largest jump of the output timestamp in the window (0 if none). A stream restart steps it by 0.1 to 0.2.                               |
| `slew`      | Seconds the output timestamp drifted per second across the window, absolute (0 until the window covers 1 s). Above 0.0015 the watch reads unstable. |
| `sinceStep` | Seconds since the last step in the window (`Infinity` if none).                                                                                     |

<!-- /api -->
