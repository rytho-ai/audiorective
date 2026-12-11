import { describe, expect, test } from "vitest";
import { GOOD_S, POINTS } from "../src/engine/play";
import { drumNote, hwNote, makeHarness, realCharts } from "./harness";

// The rule (play.ts): a note is judged only if the layout showing it was active before its window opened
// (note.time - GOOD_S). At a switch every open, unsettled note on either layout is dropped: not judged, not counted
// (it goes to `skipped`); a hold in progress closes without the bonus and without a Miss.

describe("layout switch mid-song", () => {
  test("a drum note in flight at the switch is neither judged nor a Miss; the highway note whose window had opened is dropped too", () => {
    const h = makeHarness({
      drum: [drumNote("d", 10, "centre")],
      highway: [hwNote("early", 10.1, 0), hwNote("late", 10.3, 1)],
    });
    h.start();
    h.run(9, 10.05);
    h.setLayout("highway"); // 50 ms after the drum note: its window is open
    h.run(10.05, 10.2);
    expect(h.play.stats()).toMatchObject({ miss: 0, perfect: 0, good: 0, skipped: 2 });
    h.run(10.2, 10.3);
    h.tap("KeyF", 10.3); // "late": its window opened at 10.21, after the switch: judged normally
    h.run(10.3, 11);
    expect(h.play.stats()).toMatchObject({ miss: 0, perfect: 1, skipped: 2 });
  });

  test("a hold in progress when the layout leaves the highway ends without the bonus and without a Miss", () => {
    const h = makeHarness({ drum: [], highway: [hwNote("hold", 10, 2, 1)] }, { layout: "highway" });
    h.start();
    h.run(9, 10);
    h.down("KeyJ", 10);
    h.run(10, 10.5);
    h.setLayout("drum");
    h.run(10.5, 10.6);
    h.up("KeyJ", 11); // the release on the other layout settles nothing
    h.run(11, 12);
    const s = h.play.stats();
    expect(s).toMatchObject({ perfect: 1, miss: 0, holdsDropped: 0, holdsCompleted: 0, skipped: 1, combo: 1 });
    expect(s.score).toBe(POINTS.perfect); // the head's score stays, no hold bonus
  });

  test("a hold in progress on the layout that becomes active is dropped, not a Miss (its head was never on screen)", () => {
    const h = makeHarness({ drum: [], highway: [hwNote("hold", 10, 2, 1)] });
    h.start();
    h.run(9, 10.5);
    h.setLayout("highway"); // the hold started at 10 and runs to 11
    h.run(10.5, 11.5);
    expect(h.play.stats()).toMatchObject({ miss: 0, skipped: 1 });
  });

  test("a big drum note waiting for its second key is dropped with the switch, with no verdict", () => {
    const h = makeHarness({ drum: [drumNote("big", 10, "centre", true)], highway: [] });
    h.start();
    h.run(9, 10);
    h.down("KeyF", 10);
    h.setLayout("highway");
    h.run(10, 11);
    expect(h.play.stats()).toMatchObject({ perfect: 0, good: 0, miss: 0, bigLone: 0, skipped: 1 });
  });

  test("a note whose window opens after the switch is judged on the new layout; switching back and forth keeps score and combo", () => {
    const h = makeHarness({ drum: [drumNote("d1", 10, "centre"), drumNote("d2", 14, "centre")], highway: [hwNote("h1", 12, 0)] });
    h.start();
    h.run(9, 10);
    h.tap("KeyF", 10);
    h.run(10, 11);
    h.setLayout("highway");
    h.run(11, 12);
    h.tap("KeyD", 12);
    h.run(12, 13);
    h.setLayout("drum");
    h.run(13, 14);
    h.tap("KeyJ", 14);
    h.run(14, 15);
    expect(h.play.stats()).toMatchObject({ perfect: 3, miss: 0, maxCombo: 3, score: 3 * POINTS.perfect });
  });

  test("notes whose window opens exactly at the switch are judged (the boundary is note.time - GOOD_S)", () => {
    const h = makeHarness({ drum: [], highway: [hwNote("a", 10, 0)] });
    h.start();
    h.run(9, 10 - GOOD_S - 0.001);
    h.setLayout("highway"); // the window has not opened yet
    h.run(10 - GOOD_S - 0.001, 10);
    h.tap("KeyD", 10);
    expect(h.play.stats()).toMatchObject({ perfect: 1, skipped: 0 });
  });

  test("a switch made from outside the shell's events (an agent's set_view) is noticed at the next frame or key", () => {
    const h = makeHarness({ drum: [drumNote("d", 10, "centre")], highway: [] });
    h.start();
    h.run(9, 10.05);
    h.setLayout("highway"); // no event of any kind
    h.down("KeyD", 10.06); // the first thing to notice is a key on the new layout
    expect(h.play.stats()).toMatchObject({ skipped: 1, miss: 0 });
  });

  test("a player who always presses what the active layout shows loses nothing across five switches of the real song", () => {
    const charts = realCharts();
    const switches: [number, "drum" | "highway"][] = [
      [8.0, "highway"],
      [16.42, "drum"], // switches within about 140 ms of a note (16.42, 44.11, 44.15 s) each cost a Miss under the old rule
      [30.0, "highway"],
      [44.11, "drum"],
      [44.15, "highway"],
    ];
    const h = makeHarness(charts);
    h.start();
    const layoutAt = (t: number) => switches.filter(([s]) => s <= t).at(-1)?.[1] ?? "drum";
    type Ev = { t: number; kind: "down" | "up"; code: string };
    const evs: Ev[] = [];
    const DRUM_KEYS = { centre: ["KeyF", "KeyJ"], rim: ["KeyD", "KeyK"] } as const;
    const LANES = ["KeyD", "KeyF", "KeyJ", "KeyK", "KeyL"];
    let alt = 0;
    for (const n of charts.drum) {
      if (layoutAt(n.time) !== "drum" || layoutAt(n.time - GOOD_S) !== "drum") continue;
      const keys = n.big ? DRUM_KEYS[n.type] : [DRUM_KEYS[n.type][alt++ % 2]!];
      for (const k of keys) evs.push({ t: n.time, kind: "down", code: k }, { t: n.time + 0.05, kind: "up", code: k });
    }
    for (const n of charts.highway) {
      if (layoutAt(n.time) !== "highway" || layoutAt(n.time - GOOD_S) !== "highway") continue;
      evs.push({ t: n.time, kind: "down", code: LANES[n.lane]! }, { t: n.time + (n.duration ?? 0.05), kind: "up", code: LANES[n.lane]! });
    }
    evs.sort((a, b) => a.t - b.t);
    let next = 0;
    let layout: "drum" | "highway" = "drum";
    for (let t = -2; t < 52; t += 0.004) {
      const want = layoutAt(t);
      if (want !== layout) h.setLayout((layout = want));
      h.at(t);
      while (next < evs.length && evs[next]!.t <= t) {
        const e = evs[next++]!;
        if (e.kind === "down") h.down(e.code, e.t);
        else h.up(e.code, e.t);
      }
    }
    const s = h.end();
    expect(s.miss).toBe(0);
    expect(s.holdsDropped).toBe(0);
    expect(s.perfect).toBeGreaterThan(100);
    expect(s.good).toBe(0);
    expect(s.skipped).toBeGreaterThan(0);
  });
});
