import { describe, expect, test } from "vitest";
import { Project, warpFromBeats, warpSourceToBeat, beatGridTempo, gridWeakness, type WarpFromBeatsResult } from "../src/project";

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

  test("range adds a marker at each end of the clip along the nearest segment, so the warp covers it", () => {
    const beats = steady(90, 33, 0.5);
    const plain = ok(warpFromBeats(beats, { projectTempo: 120, duration: 22 }));
    const covered = ok(warpFromBeats(beats, { projectTempo: 120, duration: 22, range: [0, 22] }));
    expect(plain.warp.markers).toHaveLength(2);
    expect(covered.warp.markers).toHaveLength(4);
    expect(covered.warp.markers[0]).toMatchObject({ source: 0 });
    expect(covered.warp.markers.at(-1)).toMatchObject({ source: 22 });
    // the audio plays as before: every second maps to the same beat
    for (const s of [0, 0.5, 7.3, 21, 22]) expect(warpSourceToBeat(covered.warp, s)).toBeCloseTo(warpSourceToBeat(plain.warp, s), 9);
    // a range inside the beats adds nothing
    expect(ok(warpFromBeats(beats, { projectTempo: 120, duration: 22, range: [1, 20] })).warp.markers).toHaveLength(2);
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

  test("the reading closest to the song wins", () => {
    expect(ok(warpFromBeats(steady(85, 33), { projectTempo: 120, duration: 23 })).resolution).toBe("as-is");
    expect(ok(warpFromBeats(steady(70, 33), { projectTempo: 120, duration: 28 })).resolution).toBe("doubled");
  });

  test("a beat the detector missed is filled in", () => {
    const beats = steady(100, 33);
    beats.splice(10, 1);
    const r = ok(warpFromBeats(beats, { projectTempo: 100, duration: 20, tolerance: 0 }));
    expect(r.warp.markers).toHaveLength(33);
    expect(r.warp.markers.at(-1)!.beat).toBe(32);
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

  test("bad input throws", () => {
    expect(() => warpFromBeats(steady(100, 12), { projectTempo: 0, duration: 7 })).toThrow(RangeError);
    expect(() => warpFromBeats(steady(100, 12), { projectTempo: 100, duration: 0 })).toThrow(RangeError);
    expect(() => warpFromBeats([0, NaN, 1], { projectTempo: 100, duration: 7 })).toThrow(RangeError);
    expect(() => warpFromBeats(steady(100, 12), { projectTempo: 100, duration: 7, tolerance: -1 })).toThrow(RangeError);
  });

  test("beatGridTempo is the median over spans of 8 beats", () => {
    expect(beatGridTempo(steady(123, 20))).toBeCloseTo(123, 6);
    expect(beatGridTempo([1])).toBe(0);
  });

  test("the markers go to setClipWarp and put the anchor on a bar", () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Loop", "audio");
    const beats = steady(90, 17, 0.4);
    const sampleRate = 8000;
    const clip = project.addAudioClip(track.id, { sampleRate, channels: [new Float32Array(Math.round(12 * sampleRate))] }, 0);
    const r = ok(warpFromBeats(beats, { projectTempo: 120, duration: 12 }));
    project.edit("Warp", () => {
      project.setClipWarp(clip.id, r.warp);
      const bar = 4;
      project.moveClip(clip.id, track.id, bar + warpSourceToBeat(r.warp, 0));
    });
    const placed = project.tracks.flatMap((t) => t.clips).find((c) => c.id === clip.id) as { time: number; warp: WarpFromBeatsResult["warp"] };
    expect(warpSourceToBeat(placed.warp, r.anchor)).toBeCloseTo(4, 9);
    expect(project.tempoMap.beatToSeconds(warpSourceToBeat(placed.warp, beats[8]!))).toBeCloseTo(project.tempoMap.beatToSeconds(12), 9);
  });
});
