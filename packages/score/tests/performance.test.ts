import { describe, expect, it } from "vitest";
import { builtinRegistry } from "../src/builtin";
import { playbackOf, validateData, type MarkInstance, type NoteLike } from "../src/marks";
import { controllerPoints, playedTempo } from "../src/playback-events";

const registry = builtinRegistry();
const note = (id: string, start: number, duration: number): NoteLike => ({ id, pitch: 60, start, duration });
/** Seconds the beats `[from, to)` take under a step tempo map. */
function seconds(steps: readonly { beat: number; bpm: number }[], from: number, to: number): number {
  let total = 0;
  steps.forEach((s, i) => {
    const end = i + 1 < steps.length ? steps[i + 1].beat : Infinity;
    const a = Math.max(from, s.beat);
    const b = Math.min(to, end);
    if (b > a) total += ((b - a) * 60) / s.bpm;
  });
  return total;
}

describe("pedal", () => {
  const inst = (data: Record<string, unknown> = {}): MarkInstance => ({ mark: "pedal", note: "a", to: "b", data });
  const notes = [note("a", 0, 1), note("b", 6, 2)];
  it("goes down at the first note and up at the end of the last", () => {
    const events = playbackOf(registry, notes, [inst()]);
    expect(controllerPoints(events, 64)).toEqual([
      { beat: 0, value: 127 },
      { beat: 8, value: 0 },
    ]);
  });
  it("lifts and comes down again at each retake inside the range", () => {
    const events = playbackOf(registry, notes, [inst({ retakes: [4, 12] })]);
    expect(controllerPoints(events, 64).map((p) => [p.beat, p.value])).toEqual([
      [0, 127],
      [4, 0],
      [4 + 1 / 32, 127],
      [8, 0],
    ]);
  });
  it("checks its data, and a point mark has no pedal", () => {
    expect(validateData(registry.get("pedal")!.data, { retakes: [4] })).toBeNull();
    expect(registry.get("pedal")!.check!({ retakes: ["x"] })).toMatch(/list of beats/);
    expect(playbackOf(registry, notes, [{ mark: "pedal", note: "a", data: {} }])).toEqual([]);
  });
});

describe("tempo shapes", () => {
  const written = [{ beat: 0, bpm: 60 }];
  const rit = (from: string, to: string, data = {}): MarkInstance => ({ mark: "rit", note: from, to, data });

  it("a fermata lengthens its note by the factor and leaves the written tempo alone", () => {
    const events = playbackOf(registry, [note("a", 4, 2)], [{ mark: "fermata", note: "a", data: {} }]);
    const steps = playedTempo(written, events, 16);
    expect(steps.map((s) => [s.beat, Math.round(s.bpm * 1000) / 1000])).toEqual([
      [0, 60],
      [4, 33.333],
      [6, 60],
    ]);
    expect(seconds(steps, 4, 6)).toBeCloseTo(2 * 1.8, 7);
    expect(written).toEqual([{ beat: 0, bpm: 60 }]);
  });

  it("two fermatas on one chord do not stack: the slowest wins", () => {
    const events = playbackOf(
      registry,
      [note("a", 4, 2), note("b", 4, 2)],
      [
        { mark: "fermata", note: "a", data: {} },
        { mark: "fermata", note: "b", data: { hold: 2.5 } },
      ],
    );
    expect(seconds(playedTempo(written, events, 16), 4, 6)).toBeCloseTo(2 * 2.5, 7);
  });

  it("a rit. over two bars slows in a straight line and ends within a millisecond of the exact ramp", () => {
    const events = playbackOf(registry, [note("a", 8, 1), note("b", 15, 1)], [rit("a", "b")]);
    const steps = playedTempo([{ beat: 0, bpm: 80 }], events, 24);
    // exact time of a linear tempo ramp from 80 to 64 bpm over 8 beats: 60 * 8 / (64 - 80) * ln(64 / 80)
    const exact = ((60 * 8) / (64 - 80)) * Math.log(64 / 80);
    expect(Math.abs(seconds(steps, 8, 16) - exact)).toBeLessThan(0.001);
    expect(seconds(steps, 0, 8)).toBeCloseTo(6, 9);
    const gaps = Array.from({ length: 8 }, (_, i) => seconds(steps, 8 + i, 9 + i));
    gaps.slice(1).forEach((g, i) => expect(g).toBeGreaterThan(gaps[i]));
    expect(steps[steps.length - 1].bpm).toBeCloseTo(64, 6); // it stays slower after the range
  });

  it("an accel. speeds up, and a tempo returns to the written tempo", () => {
    const events = playbackOf(
      registry,
      [note("a", 0, 1), note("b", 3, 1), note("c", 8, 1)],
      [
        { mark: "accel", note: "a", to: "b", data: { target: 2 } },
        { mark: "atempo", note: "c", data: {} },
      ],
    );
    const steps = playedTempo(written, events, 12);
    const at = (beat: number) => [...steps].reverse().find((s) => s.beat <= beat)!.bpm;
    expect(at(0.1)).toBeGreaterThan(60);
    expect(at(5)).toBeCloseTo(120, 6);
    expect(at(7.9)).toBeCloseTo(120, 6);
    expect(at(8)).toBe(60);
  });

  it("a written tempo change ends the slowdown: the written tempo is the new base at once", () => {
    const events = playbackOf(registry, [note("a", 0, 1), note("b", 7, 1)], [rit("a", "b")]);
    const steps = playedTempo(
      [
        { beat: 0, bpm: 60 },
        { beat: 8, bpm: 100 },
      ],
      events,
      12,
    );
    expect(steps[steps.length - 1]).toEqual({ beat: 8, bpm: 100 });
    // a written change inside the ramp ends the ramp there
    const cut = playedTempo(
      [
        { beat: 0, bpm: 60 },
        { beat: 4, bpm: 90 },
      ],
      events,
      12,
    );
    expect(cut.filter((s) => s.beat >= 4).map((s) => s.bpm)).toEqual([90]);
  });

  it("with no tempo event the written points come back unchanged", () => {
    expect(playedTempo([{ beat: 0, bpm: 70 }], [], 8)).toEqual([{ beat: 0, bpm: 70 }]);
  });
});
