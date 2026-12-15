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

Three clocks meet in a page: the audio clock (`ctx.currentTime`, seconds, advances once per 128-frame render block, about 10.7 ms), the page clock (`performance.now()` and every DOM `event.timeStamp`, milliseconds) and the sound that reaches the listener (later than both by the graph and output latency). `engine.time` is one shared map between them; `timeMapOf(ctx)` gives the same object without an engine (a `MidiRecorder` on that context uses it).

```typescript fragment: signature listing, not runnable code
engine.time.heard: number;                                   // seconds, context time the listener hears now (smooth)
engine.time.heardAt(performanceTime: number): number;        // seconds heard at page time `performanceTime` (ms): pass event.timeStamp
engine.time.performanceAt(contextTime: number): number;      // ms on the performance.now() scale when a sound scheduled at contextTime is heard
engine.time.outputAt(performanceTime: number): number;       // like heardAt, without the graph latency (no engine needed)
engine.time.atHeard(contextTime: number, fn: () => void): () => void; // run fn on the page when that sound is heard; returns cancel
engine.time.watch(options?: { since?: number }): TimeWatch;  // { stable, reason, stats, dispose() }
```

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

**Which latency it trusts.** The platform's output timestamp pair (`getOutputTimestamp()`) is a measurement of where the output is now in both clocks; the map smooths it and trusts it. `ctx.outputLatency` is an estimate that moves between readings (32, 40 and 48 ms in one session) and read 3 to 5 ms away from the pair; it is used only when no usable pair exists (no `getOutputTimestamp`, an `OfflineAudioContext`, a zeroed pair), as `currentTime - outputLatency`. The graph latency (`engine.latency / sampleRate`) is subtracted for `heard`, `heardAt` and added back by `performanceAt` and `atHeard`; `outputAt` leaves it out. The speaker, DAC or Bluetooth delay beyond what the browser reports is not known to anyone.

**Smoothing.** About 1 pair in 100 read is stale (17 to 24 ms off). The map keeps the median of the offsets read in the last 500 ms, so a lone stale pair never shows (the map reads the pair itself every 50 ms while the context runs, a timer that costs about 0.1 percent of one core, so a keys-only app with no frame loop gets the same smoothing; only a map less than a quarter of a second old, with fewer than 5 pairs in that window, answers with the newest pair as it is): in headless Chromium the frame-to-frame error of a drawn playhead was p99 0.35 ms (against 9.0 ms from the old `currentTime`-based formula and 5.7 ms from an unfiltered pair). A step of 6 ms or more that 3 samples in a row agree on, or any single jump over 50 ms (the 100 to 200 ms step after a stream restart), is followed at once.

**Stability.** The pair steps 100 to 200 ms right after a stream starts or restarts and then slews. `engine.time.watch({ since? })` opens a window that starts at `since` (page time in ms, default now, at most 30 s back) and reads it from the map's own record, so it holds no timer. Its `stable` is false when, inside the window, the pair stepped by 6 ms or more, slewed faster than 1.5 ms per second over at least a second, or the context was not running. `reason` says which in a sentence (`stepped 170.2 ms, 0.4 s ago`, `slewing 3.9 ms per second`, `context is not running (suspended)`, or `steady: spread 0.3 ms ...`), and `stats` has the numbers in seconds: `pairs`, `duration`, `spread` (10th to 90th percentile of the offsets), `step` (largest jump), `slew` (drift per second) and `sinceStep` (`Infinity` with none). A step that settled before the window began does not count, so a calibration started 0.5 s after a stream restart reads steady while one started in the middle of it names the step. Open a watch around a calibration, show `reason` when `stable` is false, and repeat the run. `dispose()` freezes the three readouts. `atHeard` re-reads the map while it waits, so a step moves the target rather than firing early; it fires within a few ms (timer resolution), so use it to start a drawn effect, not to schedule audio.

Never write an anchor from `heard`: anchors and maths stay in context time (below).
