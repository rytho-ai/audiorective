import { describe, expect, test } from "vitest";
import { Clock, type MissedGap } from "../src";

/** Occupies the main thread for `ms` (a heavy frame), then yields so queued tick messages run. */
function burn(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end);
}

/** A busy page: a ~`frameMs` task every turn of the event loop for `seconds`. Resolves when it ends. */
function busyPage(frameMs: number, seconds: number): Promise<void> {
  return new Promise((resolve) => {
    const stop = performance.now() + seconds * 1000;
    const turn = () => {
      if (performance.now() >= stop) return resolve();
      burn(frameMs);
      setTimeout(turn, 0);
    };
    turn();
  });
}

/** Runs a default-settings clock beside a busy page and returns which 1/16 steps (at 120 BPM) reached a scheduler. */
async function run(frameMs: number, seconds: number, options: { lateTolerance?: number; maxLookAhead?: number } = {}) {
  const ctx = new AudioContext();
  const steps = new Set<number>();
  const gaps: MissedGap[] = [];
  const clock = new Clock({ context: ctx, bpm: 120, onMiss: (g) => gaps.push(g), ...options });
  clock.attach({
    schedule(window) {
      const first = Math.ceil(window.beat.start * 4 - 1e-9);
      const end = Math.ceil(window.beat.end * 4 - 1e-9);
      for (let k = first; k < end; k++) steps.add(k);
    },
  });
  clock.start(ctx.currentTime + 0.05);
  await busyPage(frameMs, seconds);
  const reached = Math.floor(clock.beat * 4);
  const lookAhead = clock.lookAhead.value;
  const misses = clock.misses.value;
  clock.dispose();
  await ctx.close();
  return { steps, reached, gaps, lookAhead, misses };
}

describe("Clock — a busy main thread (real worker timer, real AudioContext, default settings)", () => {
  // The contract is about membership, not timing: every step from the first to the last that reached the scheduler is there.
  test("no step is lost when frames take 110 ms, longer than the default look-ahead of 100 ms", async () => {
    const { steps, gaps, misses } = await run(110, 4);
    const delivered = [...steps].sort((a, b) => a - b);
    expect(delivered.length).toBeGreaterThan(8); // it ran
    const missing: number[] = [];
    for (let k = delivered[0]!; k <= delivered[delivered.length - 1]!; k++) if (!steps.has(k)) missing.push(k);
    expect(missing).toEqual([]);
    // and the stall was seen, not hidden
    expect(misses).toBeGreaterThan(0);
    expect(gaps.length).toBe(misses);
    expect(gaps.every((g) => g.lostDuration === 0)).toBe(true);
  }, 20000);

  test("the look-ahead grew once, and the busy page stopped causing misses", async () => {
    const { lookAhead, misses } = await run(110, 4);
    expect(lookAhead).toBeGreaterThan(0.1);
    expect(lookAhead).toBeLessThanOrEqual(0.4);
    // a stall of 110 ms is absorbed after the first miss or two; a miss per frame (~35) would mean no adaptation
    expect(misses).toBeLessThan(6);
  }, 20000);

  test("with recovery and growth off the same page does lose steps (the baseline this fixes)", async () => {
    const { steps } = await run(110, 4, { lateTolerance: 0, maxLookAhead: 0.1 });
    const delivered = [...steps].sort((a, b) => a - b);
    const span = delivered[delivered.length - 1]! - delivered[0]! + 1;
    expect(span - delivered.length).toBeGreaterThan(0);
  }, 20000);
});
