import { afterEach, describe, expect, test, vi } from "vitest";
import { Clock, ManualTickSource, Timeline, type MissedGap, type TickWindow } from "../src";

// ctx.currentTime is driven by hand, so every number here is exact: no wall clock, no machine speed.
function harness(options: { lookAhead?: number; maxLookAhead?: number; lateTolerance?: number; onMiss?: (gap: MissedGap) => void } = {}) {
  const ctx = { currentTime: 0 };
  const timeline = new Timeline({ audioContext: ctx, bpm: 120 }); // 2 beats per second
  const tickSource = new ManualTickSource();
  const windows: TickWindow<Record<string, never>>[] = [];
  const clock = new Clock({ timeline, tickSource, tickInterval: 0.025, onTick: (w) => windows.push(w), ...options });
  return { ctx, tickSource, clock, windows };
}

afterEach(() => vi.restoreAllMocks());

describe("Clock — a late tick still schedules the gap", () => {
  test("the window after a stall starts where the last one ended, so no beat is lost", () => {
    const { ctx, tickSource, clock, windows } = harness({ lookAhead: 0.1 });
    clock.start();
    tickSource.tick(); // [0, 0.2) beats, covers up to 0.1 s
    ctx.currentTime = 0.117; // the main thread was busy for 117 ms
    tickSource.tick();
    expect(windows).toHaveLength(2);
    expect(windows[1]!.beat.start).toBeCloseTo(0.2); // not now-beat (0.234)
  });

  test("onMiss says how much of the gap was recovered and how much lost", () => {
    const gaps: MissedGap[] = [];
    const { ctx, tickSource, clock } = harness({ lookAhead: 0.1, onMiss: (g) => gaps.push(g) });
    clock.start();
    tickSource.tick();
    ctx.currentTime = 0.117;
    tickSource.tick();
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.gapDuration).toBeCloseTo(0.017);
    expect(gaps[0]!.recoveredDuration).toBeCloseTo(0.017);
    expect(gaps[0]!.lostDuration).toBe(0);
    clock.dispose();
  });

  test("a gap longer than lateTolerance is recovered only up to the tolerance; the rest is lost and reported", () => {
    const gaps: MissedGap[] = [];
    const { ctx, tickSource, clock, windows } = harness({ lookAhead: 0.1, lateTolerance: 0.25, onMiss: (g) => gaps.push(g) });
    clock.start();
    tickSource.tick();
    ctx.currentTime = 5;
    tickSource.tick();
    expect(gaps[0]!.gapDuration).toBeCloseTo(4.9);
    expect(gaps[0]!.recoveredDuration).toBeCloseTo(0.25);
    expect(gaps[0]!.lostDuration).toBeCloseTo(4.65);
    expect(windows[1]!.beat.start).toBeCloseTo((5 - 0.25) * 2); // the 0.25 s before now are still scheduled
  });

  test("lateTolerance 0 keeps the old behaviour: the gap is dropped", () => {
    const { ctx, tickSource, clock, windows } = harness({ lookAhead: 0.1, lateTolerance: 0 });
    clock.start();
    tickSource.tick();
    ctx.currentTime = 0.117;
    tickSource.tick();
    expect(windows[1]!.beat.start).toBeCloseTo(0.234);
  });

  test("a fresh start or seek is still not a miss", () => {
    const gaps: MissedGap[] = [];
    const { ctx, tickSource, clock } = harness({ onMiss: (g) => gaps.push(g) });
    clock.start();
    ctx.currentTime = 0.01;
    tickSource.tick();
    clock.seek(8);
    ctx.currentTime = 0.02;
    tickSource.tick();
    expect(gaps).toHaveLength(0);
    expect(clock.misses.value).toBe(0);
  });
});

describe("Clock — the look-ahead adapts to stalls", () => {
  test("clock.lookAhead starts at the option and clock.misses at 0", () => {
    const { clock } = harness({ lookAhead: 0.1 });
    expect(clock.lookAhead.value).toBe(0.1);
    expect(clock.misses.value).toBe(0);
  });

  test("a miss counts, grows the window to cover the stall (plus one tick), and the next stall of that size is no miss", () => {
    const { ctx, tickSource, clock } = harness({ lookAhead: 0.1 });
    clock.start();
    tickSource.tick(); // now 0
    ctx.currentTime = 0.117;
    tickSource.tick(); // missed: the tick came 117 ms after the last
    expect(clock.misses.value).toBe(1);
    expect(clock.lookAhead.value).toBeCloseTo(0.117 + 0.025);
    // a second 117 ms stall, now inside the grown window
    ctx.currentTime = 0.234;
    tickSource.tick();
    expect(clock.misses.value).toBe(1);
  });

  test("the window never grows past maxLookAhead (default four times lookAhead)", () => {
    const { ctx, tickSource, clock } = harness({ lookAhead: 0.1 });
    clock.start();
    tickSource.tick();
    ctx.currentTime = 30;
    tickSource.tick();
    expect(clock.lookAhead.value).toBeCloseTo(0.4);
  });

  test("maxLookAhead equal to lookAhead pins the window", () => {
    const { ctx, tickSource, clock } = harness({ lookAhead: 0.1, maxLookAhead: 0.1 });
    clock.start();
    tickSource.tick();
    ctx.currentTime = 1;
    tickSource.tick();
    expect(clock.lookAhead.value).toBe(0.1);
    expect(clock.misses.value).toBe(1);
  });

  test("a window after the miss ends at now plus the grown look-ahead", () => {
    const { ctx, tickSource, clock, windows } = harness({ lookAhead: 0.1 });
    clock.start();
    tickSource.tick();
    ctx.currentTime = 0.117;
    tickSource.tick();
    expect(windows[1]!.time.lookAheadEnd).toBeCloseTo(0.117 + 0.142);
  });

  test("rejects a maxLookAhead below lookAhead and a negative lateTolerance", () => {
    const ctx = { currentTime: 0 };
    expect(() => new Clock({ context: ctx, lookAhead: 0.2, maxLookAhead: 0.1, tickSource: new ManualTickSource() })).toThrow(RangeError);
    expect(() => new Clock({ context: ctx, lateTolerance: -1, tickSource: new ManualTickSource() })).toThrow(RangeError);
  });
});

describe("Clock — the console warning", () => {
  test("warns once per clock, naming the stall and a lookAhead to set", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { ctx, tickSource, clock } = harness({ lookAhead: 0.1 });
    clock.start();
    tickSource.tick();
    ctx.currentTime = 0.117;
    tickSource.tick();
    ctx.currentTime = 1;
    tickSource.tick();
    expect(warn).toHaveBeenCalledTimes(1);
    const text = String(warn.mock.calls[0]![0]);
    expect(text).toContain("lookAhead");
    expect(text).toContain("117 ms");
  });

  test("a clock with its own onMiss stays quiet: the app already handles it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { ctx, tickSource, clock } = harness({ lookAhead: 0.1, onMiss: () => {} });
    clock.start();
    tickSource.tick();
    ctx.currentTime = 0.5;
    tickSource.tick();
    expect(warn).not.toHaveBeenCalled();
  });
});
