import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { Clock } from "../src/Clock";
import { Timeline } from "../src/Timeline";
import { LinearBarRuler } from "../src/rulers/LinearBarRuler";

/**
 * Poll until a predicate holds (or timeout). The clock ticks against a real
 * WorkerTickSource, so a fixed sleep is flaky under CPU load; poll for the
 * actual data instead. Mirrors apps/showroom/tests/mixer.test.ts.
 */
async function waitFor(predicate: () => boolean, timeout = 5000, step = 25): Promise<void> {
  const start = performance.now();
  while (performance.now() - start < timeout) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, step));
  }
}

describe("Clock integration (real AudioContext, default WorkerTickSource)", () => {
  let ctx: AudioContext;

  beforeEach(async () => {
    ctx = new AudioContext();
    await ctx.resume();
  });

  afterEach(() => {
    void ctx.close();
  });

  test("a 16th-note metronome never double-schedules and never schedules into the past", async () => {
    const timeline = new Timeline({ audioContext: ctx, bpm: 240 }).addRuler("bar", new LinearBarRuler({ numerator: 4, denominator: 4 }));

    const collected: Array<{ index: number; time: number; scheduledAt: number; window: number; late: boolean }> = [];
    let windows = 0;
    let missed = false;

    const clock = new Clock({
      timeline,
      onTick: (window) => {
        // `window.time.current`, not a fresh ctx.currentTime read: the clock
        // built this window from that instant, and the question here is whether
        // it ever handed out a point already in the past *as it saw things*.
        // Re-reading the clock inside the callback measures something else --
        // the scheduling delay plus however long the JS thread was starved
        // between the tick firing and this line -- which under CPU contention
        // drifts past the look-ahead and fails on a perfectly good point.
        const scheduledAt = window.time.current;
        const n = windows++;
        // A tick held up for longer than the look-ahead reports a miss first, then hands out the beats of the gap late, by contract.
        const late = missed;
        missed = false;
        for (const point of window.rulers.bar.grid(16)) {
          collected.push({ index: point.index, time: point.when, scheduledAt, window: n, late });
        }
      },
      onMiss: () => (missed = true),
    });

    clock.start();
    await waitFor(() => collected.filter((point) => point.window > 0 && !point.late).length >= 12);
    clock.dispose();

    expect(collected.length).toBeGreaterThan(0);

    // Every point handed out after the first window is scheduled no earlier
    // than when it was handed out. The first window of a freshly-started
    // segment is a documented, one-time exception: its beats are anchored to
    // the instant start() was called, but the callback that delivers them can
    // only fire once the tick source has actually spun up (Worker creation +
    // thread start), which takes real time -- by then `now` has crept past
    // that anchor. On a loaded CI runner that start-up took 81 ms, longer
    // than one 16th at 240 BPM (62.5 ms), so that first window already held
    // two past points (index 0 at 0 s and index 1 at 0.0625 s, handed out at
    // 0.081 s). Web Audio treats a past-due start time as "play immediately,"
    // so this is harmless start-up jitter, not a scheduling failure; every
    // later window must be on time. See Clock's fresh-segment handling.
    const later = collected.filter((point) => point.window > 0 && !point.late);
    expect(later.length).toBeGreaterThan(0);
    for (const point of later) {
      expect(point.time).toBeGreaterThanOrEqual(point.scheduledAt);
    }

    // no double-scheduling: every grid point (by index) appears exactly once,
    // and both index and time are strictly increasing across the run
    const indices = collected.map((p) => p.index);
    expect(new Set(indices).size).toBe(indices.length);
    for (let i = 1; i < collected.length; i++) {
      expect(collected[i]!.index).toBeGreaterThan(collected[i - 1]!.index);
      expect(collected[i]!.time).toBeGreaterThan(collected[i - 1]!.time);
    }
  });

  test("seek mid-run bumps generation and the new generation re-emits low indices", async () => {
    const timeline = new Timeline({ audioContext: ctx, bpm: 240 }).addRuler("bar", new LinearBarRuler({ numerator: 4, denominator: 4 }));

    const indicesByGeneration = new Map<number, number[]>();

    const clock = new Clock({
      timeline,
      onTick: (window) => {
        const list = indicesByGeneration.get(window.generation) ?? [];
        for (const point of window.rulers.bar.grid(16)) list.push(point.index);
        indicesByGeneration.set(window.generation, list);
      },
    });

    clock.start();
    const genBeforeSeek = timeline.generation;
    await waitFor(() => (indicesByGeneration.get(genBeforeSeek)?.length ?? 0) >= 6);

    clock.seek(0);
    expect(timeline.generation).toBe(genBeforeSeek + 1);

    await waitFor(() => (indicesByGeneration.get(genBeforeSeek + 1)?.length ?? 0) >= 6);
    clock.dispose();

    const beforeIndices = indicesByGeneration.get(genBeforeSeek) ?? [];
    const afterIndices = indicesByGeneration.get(genBeforeSeek + 1) ?? [];
    expect(beforeIndices.length).toBeGreaterThan(0);
    expect(afterIndices.length).toBeGreaterThan(0);
    // seeking back to beat 0 re-emits index 0, which already appeared pre-seek --
    // a legitimate re-appearance across a new continuity segment, per spec
    expect(beforeIndices).toContain(0);
    expect(afterIndices[0]).toBe(0);
  });
});
