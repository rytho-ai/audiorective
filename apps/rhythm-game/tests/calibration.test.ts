import { describe, expect, test } from "vitest";
import { COUNT_IN, createTapRun, median, spread, TAPS, type CalResult, type StabilityWatch } from "../src/engine/calibration";
import { drumNote, makeHarness } from "./harness";

const STEADY: Omit<StabilityWatch, "dispose"> = {
  stable: true,
  reason: "steady: spread 0.3 ms over 6.0 s",
  stats: { pairs: 60, duration: 6, spread: 0.0003, step: 0, slew: 0, sinceStep: Infinity } as StabilityWatch["stats"],
};
const STEPPED = { ...STEADY, stable: false, reason: "stepped 120.4 ms, 0.2 s ago" };

/** a run on a clock the test owns: page time (ms) = heard time (s) * 1000; a click every 0.5 s from 1.0 s */
function setup(verdict: Omit<StabilityWatch, "dispose">) {
  const clicks = Array.from({ length: COUNT_IN + TAPS + 2 }, (_, i) => 1 + i * 0.5);
  const log = { status: [] as string[], taps: [] as number[], result: [] as CalResult[], watchSince: [] as number[], disposed: 0, stopped: 0 };
  const run = createTapRun({
    kind: "audio",
    times: clicks,
    sink: { status: (t) => log.status.push(t), tap: (_i, ms) => log.taps.push(ms), result: (r) => log.result.push(r) },
    heardAt: (pageMs) => pageMs / 1000,
    watch: (since) => (log.watchSince.push(since), { ...verdict, dispose: () => void log.disposed++ }),
    stop: () => void log.stopped++,
  });
  const tapClick = (i: number, lateMs: number) => run.tap(clicks[i]! * 1000 + lateMs);
  return { clicks, log, run, tapClick };
}

describe("calibration taps", () => {
  test("a player 30 ms late reads +30 ms with no spread, after the count-in is skipped", () => {
    const { log, tapClick } = setup(STEADY);
    for (let i = 0; i < COUNT_IN; i++) tapClick(i, 30); // taps during the count-in are not counted
    expect(log.taps).toEqual([]);
    expect(log.status.at(-1)).toContain("Listen for");
    for (let i = COUNT_IN; i < COUNT_IN + TAPS; i++) tapClick(i, 30);
    expect(log.taps).toHaveLength(TAPS);
    expect(log.result).toHaveLength(1);
    expect(log.result[0]).toMatchObject({ medianMs: expect.closeTo(30, 6), spreadMs: expect.closeTo(0, 6), stable: true });
    expect(log.stopped).toBe(1);
  });

  test("the median shrugs off one wild tap and the spread shows it", () => {
    const { log, tapClick } = setup(STEADY);
    const late = [30, 31, 29, 30, 120, 30, 31, 29];
    late.forEach((ms, k) => tapClick(COUNT_IN + k, ms));
    const r = log.result[0]!;
    expect(r.medianMs).toBeCloseTo(30, 6);
    expect(r.spreadMs).toBeGreaterThan(20);
    expect(median([3, 1, 2])).toBe(2);
    expect(spread([1, 1, 1])).toBe(0);
  });

  test("the recovered offset, applied as the audio calibration, makes the same player exact in judging", () => {
    const { log, tapClick } = setup(STEADY);
    for (let i = COUNT_IN; i < COUNT_IN + TAPS; i++) tapClick(i, 45);
    const audioMs = log.result[0]!.medianMs;
    const h = makeHarness({ drum: [drumNote("a", 10, "centre")], highway: [] }, { audioMs });
    h.start();
    h.run(9, 10.045);
    h.tap("KeyF", 10.045); // the same 45 ms late
    expect(h.play.stats()).toMatchObject({ perfect: 1 });
    expect(h.play.stats().offsetsMs[0]).toBeCloseTo(0, 6);
  });

  test("a tap far from every click is ignored with a message; taps after the eighth do nothing", () => {
    const { log, run, tapClick } = setup(STEADY);
    run.tap(2.75 * 1000); // 0.25 s from the nearest click (2.5 and 3.0): at the edge, still ignored beyond it
    run.tap(2.75 * 1000 + 1);
    expect(log.taps.length).toBeLessThanOrEqual(1);
    for (let i = COUNT_IN; i < COUNT_IN + TAPS + 2; i++) tapClick(i, 10);
    expect(log.result).toHaveLength(1);
    expect(run.done).toBe(true);
  });

  test("the stability window starts at the first counted tap, not at the count-in", () => {
    const { log, clicks, tapClick } = setup(STEADY);
    for (let i = 0; i < COUNT_IN + TAPS; i++) tapClick(i, 20);
    expect(log.watchSince).toEqual([clicks[COUNT_IN]! * 1000 + 20]);
    expect(log.disposed).toBe(1);
  });

  test("an unstable platform clock is reported with the library's reason and numbers on the result", () => {
    const { log, tapClick } = setup(STEPPED);
    for (let i = COUNT_IN; i < COUNT_IN + TAPS; i++) tapClick(i, 30);
    expect(log.result[0]).toMatchObject({ stable: false, reason: "stepped 120.4 ms, 0.2 s ago", stats: STEPPED.stats });
  });
});
