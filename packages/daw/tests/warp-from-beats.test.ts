import { describe, expect, test } from "vitest";
import { warpFromBeats, warpSourceToBeat, gridWeakness, type WarpFromBeatsResult } from "../src/project";

const steady = (bpm: number, count: number, start = 0.1) => Array.from({ length: count }, (_, i) => start + (i * 60) / bpm);
/** Beat times of a drummer whose tempo wanders between 84 and 96 BPM (a slow sine of the tempo), with 3 ms of jitter that is the same on every run. */
function drifting(count: number): number[] {
  const out = [0.2];
  for (let i = 1; i < count; i++) out.push(out[i - 1]! + 60 / (90 + 6 * Math.sin(i / 5)));
  return out.map((t, i) => t + 0.003 * Math.sin(i * 12.9898));
}
const ok = (r: ReturnType<typeof warpFromBeats>): WarpFromBeatsResult => {
  expect("refused" in r).toBe(false);
  return r as WarpFromBeatsResult;
};
/** The worst distance, in ms of project time at `bpm`, between where the warp plays each beat and the project beat it was meant for. */
function worstMs(warp: WarpFromBeatsResult["warp"], beats: number[], first: number, bpm: number): number {
  return Math.max(...beats.map((s, i) => Math.abs(warpSourceToBeat(warp, s) - (i - first)) * (60 / bpm) * 1000));
}

describe("warpFromBeats", () => {
  test("a steady grid becomes two markers at constant speed", () => {
    const beats = steady(90, 33);
    const r = ok(warpFromBeats(beats, { projectTempo: 120, duration: 22 }));
    expect(r.resolution).toBe("as-is");
    expect(r.sourceTempo).toBeCloseTo(90, 6);
    expect(r.warp.mode).toBe("stretch");
    expect(r.warp.markers).toHaveLength(2);
    expect(r.anchor).toBe(beats[0]);
    expect(worstMs(r.warp, beats, 0, 120)).toBeLessThan(1e-6);
  });

  test("a drifting grid keeps the markers it needs and stays within the 2 ms default", () => {
    const beats = drifting(64);
    const duration = beats.at(-1)! + 0.5;
    const thinned = ok(warpFromBeats(beats, { projectTempo: 120, duration }));
    const full = ok(warpFromBeats(beats, { projectTempo: 120, duration, tolerance: 0 }));
    expect(full.warp.markers).toHaveLength(64);
    expect(thinned.warp.markers.length).toBeGreaterThan(2);
    expect(thinned.warp.markers.length).toBeLessThan(64);
    expect(worstMs(full.warp, beats, 0, 120)).toBeLessThan(1e-6);
    expect(worstMs(thinned.warp, beats, 0, 120)).toBeLessThanOrEqual(2);
    // a wider tolerance keeps fewer markers
    expect(ok(warpFromBeats(beats, { projectTempo: 120, duration, tolerance: 0.02 })).warp.markers.length).toBeLessThan(thinned.warp.markers.length);
  });

  test("a grid at twice the song's tempo is read at half speed, on the downbeat's parity", () => {
    const beats = steady(180, 65);
    const even = ok(warpFromBeats(beats, { projectTempo: 120, duration: 22 }));
    expect(even.resolution).toBe("halved");
    expect(even.detectedTempo).toBeCloseTo(180, 6);
    expect(even.sourceTempo).toBeCloseTo(90, 6);
    expect(even.anchor).toBe(beats[0]);
    // beat index 2k is project beat k
    expect(warpSourceToBeat(even.warp, beats[10]!)).toBeCloseTo(5, 6);
    const odd = ok(warpFromBeats(beats, { projectTempo: 120, duration: 22, downbeats: [beats[3]!, beats[11]!] }));
    expect(odd.anchor).toBe(beats[3]);
    expect(warpSourceToBeat(odd.warp, beats[3]!)).toBeCloseTo(0, 6);
    expect(warpSourceToBeat(odd.warp, beats[11]!)).toBeCloseTo(4, 6);
  });

  test("a grid at half the song's tempo is read at double speed with a beat between every two", () => {
    const beats = steady(60, 17);
    const r = ok(warpFromBeats(beats, { projectTempo: 110, duration: 17 }));
    expect(r.resolution).toBe("doubled");
    expect(r.sourceTempo).toBeCloseTo(120, 6);
    expect(warpSourceToBeat(r.warp, beats[4]!)).toBeCloseTo(8, 6);
    expect(warpSourceToBeat(r.warp, (beats[4]! + beats[5]!) / 2)).toBeCloseTo(9, 6);
  });

  test("a weak grid is refused by the rule gridWeakness gives", () => {
    expect(warpFromBeats(steady(100, 5), { projectTempo: 100, duration: 4 })).toEqual({ refused: "few" });
    expect(warpFromBeats(steady(100, 10), { projectTempo: 100, duration: 60 })).toEqual({ refused: "short" });
    const scattered = steady(100, 33).map((t, i) => t + (i % 2 ? 0.25 : 0));
    expect(gridWeakness(scattered, 20)).toBe("irregular");
    expect(warpFromBeats(scattered, { projectTempo: 100, duration: 20 })).toEqual({ refused: "irregular" });
    expect(gridWeakness(steady(100, 33), 20)).toBeNull();
  });

  test("a grid that would play at more than double speed is refused", () => {
    // 120 BPM halved is 60, still 3 times a 20 BPM song
    expect(warpFromBeats(steady(120, 33), { projectTempo: 20, duration: 16 })).toEqual({ refused: "rate" });
  });
});
