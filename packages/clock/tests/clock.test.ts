import { describe, test, expect, vi } from "vitest";
import { Clock } from "../src/Clock";
import type { TickWindow, MissedGap } from "../src/Clock";
import { Timeline } from "../src/Timeline";
import { ManualTickSource } from "../src/TickSource";
import { LinearBarRuler } from "../src/rulers/LinearBarRuler";
import { CycleBarRuler } from "../src/rulers/CycleBarRuler";

function makeContext(startAt = 0) {
  return { currentTime: startAt };
}

function makeHarness(bpm = 120, lookAhead = 0.1) {
  const ctx = makeContext(0);
  const timeline = new Timeline({ audioContext: ctx, bpm });
  const tickSource = new ManualTickSource();
  const windows: TickWindow<Record<string, never>>[] = [];
  const misses: MissedGap[] = [];
  const clock = new Clock({
    timeline,
    lookAhead,
    onTick: (w) => windows.push(w),
    onMiss: (m) => misses.push(m),
    tickSource,
  });
  return { ctx, timeline, tickSource, clock, windows, misses };
}

describe("Clock — windows while playing", () => {
  test("windows are contiguous and non-overlapping", () => {
    // ticks spaced at half the lookAhead (realistic: tickInterval < lookAhead),
    // so each tick's "now" stays within the previous window -- no miss.
    const { ctx, tickSource, clock, windows } = makeHarness(120, 0.1); // 2 beats/sec, 0.2 beats/window
    clock.start();
    tickSource.tick(); // now=0: window [0, 0.2) -- fills the initial lookAhead buffer
    ctx.currentTime = 0.05;
    tickSource.tick(); // now=0.05 (beat 0.1, still inside [0,0.2)): window [0.2, 0.3)
    ctx.currentTime = 0.1;
    tickSource.tick(); // now=0.1 (beat 0.2, at the previous window's end): window [0.3, 0.4)

    expect(windows).toHaveLength(3);
    const beats = windows.map((w) => [w.beat.start, w.beat.end]);
    expect(beats[0]![0]).toBeCloseTo(0);
    expect(beats[0]![1]).toBeCloseTo(0.2);
    expect(beats[1]![0]).toBeCloseTo(0.2);
    expect(beats[1]![1]).toBeCloseTo(0.3);
    expect(beats[2]![0]).toBeCloseTo(0.3);
    expect(beats[2]![1]).toBeCloseTo(0.4);
    // strictly non-overlapping / contiguous: each window's start === the previous window's end
    for (let i = 1; i < windows.length; i++) {
      expect(windows[i]!.beat.start).toBe(windows[i - 1]!.beat.end);
    }
  });

  test("no window emitted when not playing", () => {
    const { tickSource, windows } = makeHarness();
    tickSource.tick(); // clock never started
    expect(windows).toHaveLength(0);
  });

  test("the first tick after start() never reports a false miss, even if real time passed before it fired", () => {
    // Some real time inevitably passes between start() anchoring the target
    // beat and the tick source's next callback -- previousWindowEndBeat was
    // set to the target beat at that exact instant, so by the time this tick
    // runs, timeToBeat(now) has already crept past it. Without the
    // fresh-segment exemption this fires a spurious miss on every start().
    const { ctx, tickSource, clock, windows, misses } = makeHarness(120, 0.1); // 2 beats/sec
    clock.start();
    ctx.currentTime = 0.01; // a small, unavoidable real delay before the first tick
    tickSource.tick();

    expect(misses).toHaveLength(0);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.beat.start).toBeCloseTo(0); // the target beat, not now-beat (0.02)
  });

  test("seek's next tick is also exempt from the miss check, even with real delay before it fires", () => {
    const { ctx, tickSource, clock, windows, misses } = makeHarness(120, 0.1);
    clock.start();
    tickSource.tick();
    ctx.currentTime = 0.05;

    clock.seek(64);
    ctx.currentTime = 0.06; // a small delay before the next tick fires
    tickSource.tick();

    expect(misses).toHaveLength(0);
    expect(windows[windows.length - 1]!.beat.start).toBeCloseTo(64); // the seek target, not now-beat
  });
});

describe("Clock — miss detection", () => {
  test("a very late tick produces exactly one onMiss and the next window starts at the late tolerance before now", () => {
    const { ctx, tickSource, clock, windows, misses } = makeHarness(120, 0.1); // 2 beats/sec, 0.2 beats/window
    clock.start();
    tickSource.tick(); // window [0, 0.2); previousWindowEndBeat = 0.2

    ctx.currentTime = 5; // way late -- 10 beats have passed, window end was only at beat 0.2
    tickSource.tick();

    expect(misses).toHaveLength(1);
    expect(misses[0]!.gapStart).toBeCloseTo(0.2);
    expect(misses[0]!.gapEnd).toBeCloseTo(10); // 5s * 2 beats/sec
    expect(misses[0]!.gapDuration).toBeCloseTo(5 - 0.1); // now - beatToTime(gapStart)

    expect(windows).toHaveLength(2);
    expect(windows[1]!.beat.start).toBeCloseTo((5 - 0.25) * 2); // beyond the 0.25 s late tolerance the older beats are dropped
  });
});

describe("Clock — pause/resume", () => {
  test("pause stops window emission but `current` keeps refreshing", () => {
    const { ctx, tickSource, clock, windows } = makeHarness();
    clock.start();
    tickSource.tick();
    clock.pause();
    const countAfterPause = windows.length;

    ctx.currentTime = 1;
    tickSource.tick();
    expect(windows).toHaveLength(countAfterPause); // no new window while paused
    expect(clock.state.value).toBe("paused");
  });

  test("resume continues from the frozen beat with no generation bump, and re-queues the window from it", async () => {
    const { ctx, timeline, tickSource, clock, windows, misses } = makeHarness(120, 0.1);
    clock.start();
    tickSource.tick(); // window [0, 0.2); previousWindowEndBeat = 0.2 (scheduled 0.1s ahead of now=0)
    clock.pause(); // paused at now=0 (before the scheduled-ahead point is reached) -- frozen beat = 0
    const genBeforeResume = timeline.generation;

    ctx.currentTime = 100; // a long paused gap -- must not count
    clock.resume();
    expect(timeline.generation).toBe(genBeforeResume); // continuous, not a jump

    await Promise.resolve(); // the resume queued its window in one microtask
    const first = windows[windows.length - 1]!;
    // pause() cancelled the owned events of [0, 0.2), so the window after the resume starts at the frozen beat, not where that one ended
    expect(first.beat.start).toBe(0);
    expect(first.time.current).toBe(100);

    ctx.currentTime = 100.1;
    tickSource.tick();

    expect(misses).toHaveLength(0); // no false miss from the pause/resume round-trip
    const last = windows[windows.length - 1]!;
    expect(last.beat.start).toBeCloseTo(first.beat.end); // and the windows after it are contiguous
  });

  test("stop -> pause -> resume cannot start playback, so beat 0 is never skipped", () => {
    // pause() used to be unconditional, so it turned a *stopped* transport into
    // a resumable paused one. resume() then began playback with no start() to
    // bump the generation -- while stop() had already reset previousWindowEndBeat
    // to 0. The first tick therefore saw a continuous segment whose "now" had
    // moved past 0, reported a spurious miss, and began its window past beat 0,
    // silently dropping whatever was scheduled there (step 0 of a pattern).
    const { ctx, timeline, tickSource, clock, windows, misses } = makeHarness(120, 0.1);
    clock.start();
    tickSource.tick();
    ctx.currentTime = 0.05;
    tickSource.tick();

    const genAfterPlay = timeline.generation;
    clock.stop();
    clock.pause();
    expect(clock.state.value).toBe("stopped"); // not "paused"

    clock.resume();
    expect(clock.state.value).toBe("stopped"); // resume has nothing to resume

    windows.length = 0;
    misses.length = 0;
    ctx.currentTime = 0.08; // a realistic delay before the next tick fires
    tickSource.tick();

    expect(misses).toHaveLength(0);
    expect(windows).toHaveLength(0); // still stopped -- start() is the only way in
    expect(timeline.generation).toBe(genAfterPlay);

    // and a real start() from here still begins exactly at beat 0
    clock.start();
    ctx.currentTime = 0.11;
    tickSource.tick();
    expect(misses).toHaveLength(0);
    expect(windows[0]!.beat.start).toBe(0);
  });
});

describe("Clock — seek", () => {
  test("seek bumps generation; the next window starts exactly at the target beat", () => {
    const { ctx, timeline, tickSource, clock, windows } = makeHarness(120, 0.1);
    clock.start();
    tickSource.tick();
    ctx.currentTime = 0.2;

    const genBefore = timeline.generation;
    clock.seek(64);
    expect(timeline.generation).toBe(genBefore + 1);

    tickSource.tick();
    const last = windows[windows.length - 1]!;
    expect(last.beat.start).toBeCloseTo(64);
    expect(last.generation).toBe(genBefore + 1);
  });
});

describe("Clock — tempo changes mid-run", () => {
  test("a tempo step changes window beat-width accordingly", () => {
    const { ctx, timeline, tickSource, clock, windows } = makeHarness(60, 1); // 1 beat/sec, 1s lookAhead -> 1 beat/window
    clock.start();
    tickSource.tick(); // window [0, 1)

    timeline.bpm.setValueAtTime(120, 1); // 2 beats/sec starting at t=1
    ctx.currentTime = 1;
    tickSource.tick(); // window from beat1: lookAhead to t=2 -> 1 + 2 = 3

    const last = windows[windows.length - 1]!;
    expect(last.beat.start).toBeCloseTo(1);
    expect(last.beat.end).toBeCloseTo(3); // wider window: tempo doubled
  });
});

describe("Clock — dispose", () => {
  test("dispose stops the tick source", () => {
    const stop = vi.fn();
    const tickSource = { start: vi.fn(), stop };
    const ctx = makeContext(0);
    const timeline = new Timeline({ audioContext: ctx, bpm: 120 });
    const clock = new Clock({ timeline, onTick: () => {}, tickSource });
    clock.dispose();
    expect(stop).toHaveBeenCalledOnce();
  });
});

describe("Clock — transport state is a single read-only store", () => {
  test("state has no write path and is the same store as timeline.state", () => {
    const { clock, timeline } = makeHarness();
    expect(clock.state).toBe(timeline.state);
    // a ReadonlyCell has no setter: assigning throws in strict mode (modules are strict)
    expect(() => {
      (clock.state as unknown as { value: string }).value = "playing";
    }).toThrow();
    expect(clock.state.value).toBe("stopped");
    expect(typeof Object.getOwnPropertyDescriptor(Object.getPrototypeOf(clock.state), "value")?.set).toBe("undefined");
  });

  test("an effect tracks start/pause/resume/stop, once per change", async () => {
    const { effect } = await import("alien-signals");
    const { clock } = makeHarness();
    const seen: string[] = [];
    const stop = effect(() => void seen.push(clock.state.value));
    clock.start();
    clock.pause();
    clock.resume();
    clock.stop();
    stop();
    expect(seen).toEqual(["stopped", "playing", "paused", "playing", "stopped"]);
  });

  test("calling transport methods inside an effect does not subscribe it", async () => {
    const { effect } = await import("alien-signals");
    const { clock } = makeHarness();
    let runs = 0;
    const stop = effect(() => {
      runs++;
      clock.refresh();
      clock.pause();
    });
    clock.start();
    stop();
    expect(runs).toBe(1);
  });
});

describe("Clock — over a tempo ramp", () => {
  test("windows stay contiguous with no gaps or overlaps and cover the ramp's integral", () => {
    const { ctx, timeline, tickSource, clock, windows, misses } = makeHarness(120, 0.1);
    timeline.bpm.setValueAtTime(120, 0);
    timeline.bpm.linearRampToValueAtTime(240, 4); // an accelerando that doubles the tempo
    clock.start();
    for (let i = 0; i <= 200; i++) {
      ctx.currentTime = i * 0.025;
      tickSource.tick();
    }
    expect(misses).toHaveLength(0);
    for (let i = 1; i < windows.length; i++) {
      expect(windows[i]!.beat.start).toBe(windows[i - 1]!.beat.end);
    }
    // last window ends at the look-ahead end of the final tick: the integral of the curve there
    const last = windows[windows.length - 1]!;
    expect(last.beat.end).toBeCloseTo(timeline.timeToBeat(5.1), 9);
    expect(last.beat.end).toBeCloseTo(((120 + 240) / 2) * (4 / 60) + (240 * 1.1) / 60, 9);
  });

  test("a ruler step grid stays exactly on beat across the ramp: every 16th once, in order", () => {
    const ctx = makeContext(0);
    const timeline = new Timeline({ audioContext: ctx, bpm: 120 }).addRuler("bar", new LinearBarRuler({ numerator: 4, denominator: 4 }));
    timeline.bpm.setValueAtTime(120, 0);
    timeline.bpm.linearRampToValueAtTime(200, 6);
    const tickSource = new ManualTickSource();
    const grid: Array<{ beat: number; when: number; index: number }> = [];
    const clock = new Clock({
      timeline,
      lookAhead: 0.1,
      tickSource,
      onTick: (window) => {
        for (const point of window.rulers.bar.grid(16)) grid.push(point);
      },
    });
    clock.start();
    for (let i = 0; i <= 280; i++) {
      ctx.currentTime = i * 0.025;
      tickSource.tick();
    }
    expect(grid.length).toBeGreaterThan(40);
    grid.forEach((point, i) => {
      expect(point.index).toBe(i);
      expect(point.beat).toBe(i * 0.25);
      expect(timeline.timeToBeat(point.when)).toBeCloseTo(point.beat, 9);
      if (i > 0) expect(point.when).toBeGreaterThan(grid[i - 1]!.when);
    });
    clock.dispose();
  });
});

test("taking over a tempo ramp preserves the current beat and the ramp history", () => {
  const { clock, ctx } = makeHarness();
  try {
    clock.start();
    clock.bpm.setValueAtTime(120, 0);
    clock.bpm.linearRampToValueAtTime(240, 2);
    ctx.currentTime = 1;
    expect(clock.beat).toBeCloseTo(2.5, 12);
    clock.bpm.cancelAndHoldAtTime(ctx.currentTime);
    clock.bpm.value = 90;
    expect(clock.beat).toBeCloseTo(2.5, 12);
    expect(clock.timeline.timeToBeat(0.5)).toBeCloseTo(1.125, 12);
    expect(clock.timeline.position).toBe(1);
    // More slider writes at the same audio instant keep the incoming ramp.
    clock.bpm.cancelAndHoldAtTime(ctx.currentTime);
    clock.bpm.value = 60;
    expect(clock.beat).toBeCloseTo(2.5, 12);
    clock.bpm.cancelAndHoldAtTime(ctx.currentTime);
    clock.bpm.value = 90;
    expect(clock.timeline.timeToBeat(0.5)).toBeCloseTo(1.125, 12);
    ctx.currentTime = 2;
    expect(clock.beat).toBeCloseTo(4, 12);
    expect(clock.timeline.beatToTime(4)).toBeCloseTo(2, 12);
    expect(clock.bpm.valueAtTime(3)).toBe(90);
  } finally {
    clock.dispose();
  }
});

test("repeated look-ahead refreshes keep a negative count-in on its exact bar boundary", async () => {
  const { clock, ctx } = makeHarness();
  const bar = new LinearBarRuler({ numerator: 6, denominator: 8 });
  const loop = new CycleBarRuler({ numerator: 6, denominator: 8, bars: 2 });
  try {
    clock.start(0.5, -1);
    for (const time of [0, 0.248, 0.752, 1]) {
      ctx.currentTime = time;
      await clock.refresh();
    }
    expect(clock.beat).toBeCloseTo(0, 12);
    expect(bar.at(clock.beat).bar).toBe(0);
    expect(bar.at(clock.beat).beatInBar).toBe(0);
    expect(loop.at(clock.beat).phase).toBe(0);
  } finally {
    clock.dispose();
  }
});
