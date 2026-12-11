import { describe, expect, test } from "vitest";
import { GOOD_S, MISS_GRACE_S, PERFECT_S, POINTS } from "../src/engine/play";
import { drumNote, hwNote, makeHarness, realCharts } from "./harness";

const real = realCharts();

describe("judging windows", () => {
  const cases: [string, number, "perfect" | "good" | "none"][] = [
    ["39 ms early", -0.039, "perfect"],
    ["39 ms late", 0.039, "perfect"],
    ["41 ms early", -0.041, "good"],
    ["41 ms late", 0.041, "good"],
    ["89 ms early", -0.089, "good"],
    ["89 ms late", 0.089, "good"],
    ["91 ms early", -0.091, "none"],
    ["91 ms late", 0.091, "none"],
  ];
  test("the windows are 40 ms Perfect and 90 ms Good", () => {
    expect(PERFECT_S).toBe(0.04);
    expect(GOOD_S).toBe(0.09);
  });
  for (const [name, off, want] of cases) {
    test(`drum, press ${name}: ${want}`, () => {
      const h = makeHarness({ drum: [drumNote("a", 10, "centre")], highway: [] });
      h.start();
      h.run(9, 10 + off);
      h.tap("KeyF", 10 + off);
      h.run(10 + off, 10.5);
      const s = h.play.stats();
      if (want === "none") expect([s.perfect, s.good, s.miss, s.stray]).toEqual([0, 0, 1, 1]);
      else expect([s.perfect, s.good, s.miss]).toEqual([want === "perfect" ? 1 : 0, want === "good" ? 1 : 0, 0]);
      if (want !== "none") expect(s.offsetsMs[0]).toBeCloseTo(off * 1000, 6);
    });
    test(`highway, press ${name}: ${want}`, () => {
      const h = makeHarness({ drum: [], highway: [hwNote("a", 10, 2)] }, { layout: "highway" });
      h.start();
      h.run(9, 10 + off);
      h.tap("KeyJ", 10 + off);
      h.run(10 + off, 10.5);
      const s = h.play.stats();
      if (want === "none") expect([s.perfect, s.good, s.miss, s.stray]).toEqual([0, 0, 1, 1]);
      else expect([s.perfect, s.good, s.miss]).toEqual([want === "perfect" ? 1 : 0, want === "good" ? 1 : 0, 0]);
    });
  }

  test("a note nobody pressed is a Miss once its window and the grace have run out, not before", () => {
    const h = makeHarness({ drum: [drumNote("a", 10, "centre")], highway: [] });
    h.start();
    h.run(9, 10 + GOOD_S + MISS_GRACE_S - 0.01);
    expect(h.play.stats().miss).toBe(0);
    h.run(10.1, 10 + GOOD_S + MISS_GRACE_S + 0.02);
    expect(h.play.stats().miss).toBe(1);
    expect(h.marks.get("a")).toBe("miss");
  });

  test("the wrong drum key costs nothing and says so; a press with nothing in reach is a stray", () => {
    const h = makeHarness({ drum: [drumNote("a", 10, "centre")], highway: [] });
    h.start();
    h.run(9, 10);
    h.tap("KeyD", 10); // rim key on a centre note
    h.tap("KeyK", 20); // nothing near
    const s = h.play.stats();
    expect([s.wrong, s.stray, s.perfect, s.good]).toEqual([1, 1, 0, 0]);
    expect(h.shown.some((j) => j.kind === "wrong")).toBe(true);
    expect(h.triggers.rim).toBe(2); // both presses still sounded
  });

  test("score: Perfect 300, Good 100, a completed hold +100, and the combo counts hits in a row", () => {
    const h = makeHarness({ drum: [], highway: [hwNote("a", 10, 0), hwNote("b", 11, 1), hwNote("c", 12, 2, 1)] }, { layout: "highway" });
    h.start();
    h.run(9, 10);
    h.tap("KeyD", 10);
    h.run(10, 11.05);
    h.tap("KeyF", 11.06); // 60 ms late: Good
    h.run(11.06, 12);
    h.down("KeyJ", 12);
    h.run(12, 13);
    h.up("KeyJ", 13);
    const s = h.play.stats();
    expect(s.score).toBe(POINTS.perfect + POINTS.good + POINTS.perfect + POINTS.hold);
    expect([s.maxCombo, s.holdsCompleted]).toEqual([3, 1]);
  });
});

describe("calibration recovery in judging", () => {
  test("the audio offset is taken off every press: a player 60 ms late is Good uncalibrated and exact when calibrated to 60", () => {
    const run = (audioMs: number) => {
      const h = makeHarness({ drum: [drumNote("a", 10, "rim")], highway: [] }, { audioMs });
      h.start();
      h.run(9, 10.06);
      h.tap("KeyD", 10.06);
      h.run(10.06, 10.5);
      return h.play.stats();
    };
    const raw = run(0);
    expect([raw.good, raw.offsetsMs[0]]).toEqual([1, expect.closeTo(60, 6)]);
    const cal = run(60);
    expect([cal.perfect, cal.offsetsMs[0]]).toEqual([1, expect.closeTo(0, 6)]);
  });

  test("a negative calibration moves it the other way: an early habit of 30 ms reads as 0 with audioMs -30", () => {
    const h = makeHarness({ drum: [], highway: [hwNote("a", 10, 4)] }, { audioMs: -30, layout: "highway" });
    h.start();
    h.run(9, 9.97);
    h.tap("KeyL", 9.97);
    expect(h.play.stats().offsetsMs[0]).toBeCloseTo(0, 6);
  });
});

describe("nearest-note matching: the earliest unjudged note whose window holds the press", () => {
  const burst = real.drum.filter((n) => n.type === "rim" && n.time >= 23.5 && n.time <= 23.875);

  test("the real drum chart has the 125 ms rim burst", () => {
    expect(burst.map((n) => n.time)).toEqual([23.5, 23.625, 23.75, 23.875]);
  });

  test("a player 85 ms late on every note of the burst scores each note, not the neighbour (the old rule lost one)", () => {
    const h = makeHarness(real);
    h.start();
    h.run(22, 23.5);
    for (const n of burst) {
      h.run(n.time - 0.1, n.time + 0.085);
      h.tap("KeyD", n.time + 0.085);
    }
    h.run(23.9, 24.5);
    const s = h.play.stats();
    expect(burst.every((n) => h.marks.get(n.id) === "hit")).toBe(true);
    expect(burst.some((n) => h.marks.get(n.id) === "miss")).toBe(false);
    expect(s.offsetsMs.map((x) => Math.round(x))).toEqual([85, 85, 85, 85]);
  });

  test("a press that two windows hold goes to the earlier note while it is still unjudged", () => {
    const h = makeHarness({ drum: [drumNote("a", 10, "rim"), drumNote("b", 10.125, "rim")], highway: [] });
    h.start();
    h.run(9, 10.07);
    h.tap("KeyD", 10.07); // 70 ms after a, 55 ms before b: both windows hold it
    expect(h.marks.get("a")).toBe("hit");
    expect(h.marks.has("b")).toBe(false);
    h.tap("KeyK", 10.125); // now b is the only unjudged note in reach
    expect(h.marks.get("b")).toBe("hit");
    expect(h.play.stats().perfect).toBe(1);
  });

  test("the same on the highway, per lane", () => {
    const h = makeHarness({ drum: [], highway: [hwNote("a", 10, 1), hwNote("b", 10.1, 1), hwNote("c", 10.05, 2)] }, { layout: "highway" });
    h.start();
    h.run(9, 10.06);
    h.tap("KeyF", 10.06); // lane 1: a (earliest), not b
    expect(h.marks.get("a")).toBe("hit");
    expect(h.marks.has("b")).toBe(false);
    expect(h.marks.has("c")).toBe(false);
  });
});

describe("big notes and holds", () => {
  test("a big note wants both keys of its type; one key alone is a Good with no bonus", () => {
    const both = makeHarness({ drum: [drumNote("a", 10, "centre", true)], highway: [] });
    both.start();
    both.run(9, 10);
    both.down("KeyF", 10);
    both.down("KeyJ", 10.02);
    expect(both.play.stats()).toMatchObject({ perfect: 1, bigPaired: 1, score: 2 * POINTS.perfect });
    const lone = makeHarness({ drum: [drumNote("a", 10, "centre", true)], highway: [] });
    lone.start();
    lone.run(9, 10);
    lone.down("KeyF", 10);
    lone.run(10, 10.3);
    expect(lone.play.stats()).toMatchObject({ perfect: 0, good: 1, bigLone: 1, score: POINTS.good });
  });

  test("a hold released before its tail is dropped: one Miss, combo 0; held to the tail it completes", () => {
    const early = makeHarness({ drum: [], highway: [hwNote("a", 10, 3, 1)] }, { layout: "highway" });
    early.start();
    early.run(9, 10);
    early.down("KeyK", 10);
    early.run(10, 10.4);
    early.up("KeyK", 10.4);
    expect(early.play.stats()).toMatchObject({ holdsDropped: 1, miss: 1, combo: 0 });
    const full = makeHarness({ drum: [], highway: [hwNote("a", 10, 3, 1)] }, { layout: "highway" });
    full.start();
    full.run(9, 10);
    full.down("KeyK", 10);
    full.run(10, 11.2); // still down at the tail
    expect(full.play.stats()).toMatchObject({ holdsCompleted: 1, miss: 0 });
  });
});

describe("pause and resume lose no notes in judging", () => {
  test("nothing is judged while paused, a waiting note is still there on resume, and the press is judged on its time", () => {
    const h = makeHarness({ drum: [drumNote("a", 10, "centre"), drumNote("b", 11, "rim")], highway: [] });
    h.start();
    h.run(9, 9.95);
    h.setPhase("paused");
    for (let i = 0; i < 50; i++) h.play.tick(); // frames go on; a paused game's song clock and verdicts must not
    expect(h.play.stats().miss).toBe(0);
    h.resume();
    h.run(9.95, 10);
    h.tap("KeyF", 10);
    h.run(10, 11);
    h.tap("KeyD", 11);
    expect(h.play.stats()).toMatchObject({ perfect: 2, miss: 0 });
  });

  test("a hold kept down through a pause completes; one let go during the pause is dropped on resume", () => {
    const kept = makeHarness({ drum: [], highway: [hwNote("a", 10, 2, 1)] }, { layout: "highway" });
    kept.start();
    kept.run(9, 10);
    kept.down("KeyJ", 10);
    kept.run(10, 10.3);
    kept.setPhase("paused");
    kept.resume();
    kept.run(10.3, 11.1);
    expect(kept.play.stats()).toMatchObject({ holdsCompleted: 1, holdsDropped: 0, miss: 0 });

    const lifted = makeHarness({ drum: [], highway: [hwNote("a", 10, 2, 1)] }, { layout: "highway" });
    lifted.start();
    lifted.run(9, 10);
    lifted.down("KeyJ", 10);
    lifted.run(10, 10.3);
    lifted.setPhase("paused");
    lifted.up("KeyJ", 10.3); // released while paused: ignored until resume
    expect(lifted.play.stats().holdsDropped).toBe(0);
    lifted.resume();
    expect(lifted.play.stats()).toMatchObject({ holdsDropped: 1, miss: 1 });
  });
});
