import { describe, expect, test } from "vitest";
import { fitBeatGrid } from "../src/beats";
import tracks from "./fixtures/beats-giantsteps.json";

// beats-giantsteps.json: the raw beats Beat This! small0 returns for the ten GiantSteps probe tracks (apps/dj-booth/public/tracks) and
// their annotated tempo; `zz-tone440` is a 440 Hz sine, for which the tracker finds a single beat.
const mod4 = (n: number) => ((n % 4) + 4) % 4;
const real = Object.entries(tracks).filter(([name]) => name !== "zz-tone440" && name !== "3787878");

describe("fitBeatGrid", () => {
  test.each(real)("%s: an rms residual of at most 15 ms and a tempo near the annotation (x1, x2 or ÷2)", (_name, track) => {
    const grid = fitBeatGrid(track.beats, { downbeats: track.downbeats })!;
    expect(grid).not.toBeNull();
    expect(grid.rmsResidual).toBeLessThanOrEqual(0.015);
    console.info(
      `${_name}: bpm ${grid.bpm.toFixed(1)} (annotated ${track.truthBpm}), rms ${(grid.rmsResidual * 1000).toFixed(1)} ms, outliers ${grid.outliers}/${grid.beatCount}, confidence ${grid.confidence.toFixed(2)}`,
    );
    const ratio = grid.bpm / track.truthBpm!;
    expect([0.5, 1, 2].some((r) => Math.abs(ratio / r - 1) < 0.03)).toBe(true);
    for (const v of [grid.bpm, grid.period, grid.t0, grid.firstDownbeat, grid.confidence]) expect(Number.isFinite(v)).toBe(true);
    expect(grid.t0).toBeGreaterThanOrEqual(0);
    expect(grid.t0).toBeLessThan(grid.period);
    expect(grid.firstDownbeat).toBeCloseTo(grid.t0 + grid.barOffset * grid.period, 9);
  });

  test("the probe's 3787878 (read at 115.5 BPM, annotated 130) comes back low-confidence", () => {
    const t = tracks["3787878"];
    const grid = fitBeatGrid(t.beats, { downbeats: t.downbeats })!;
    // the tracker's beats wander (rms residual above 15 ms), so the grid is flagged; the tempo itself is also off by 11 %
    expect(grid.confidence).toBeLessThan(0.5);
    expect(grid.rmsResidual).toBeGreaterThan(0.015);
  });

  test("silence, a pure tone, too few beats and junk give null, never NaN or a hang", () => {
    expect(fitBeatGrid([])).toBeNull();
    expect(fitBeatGrid(tracks["zz-tone440"].beats)).toBeNull();
    expect(fitBeatGrid([1, 2, 3, 4, 5, 6, 7])).toBeNull();
    expect(fitBeatGrid([NaN, Infinity, -1, 0.5, 1, 1.5])).toBeNull();
    expect(fitBeatGrid(Array.from({ length: 50 }, () => 3))).toBeNull(); // identical times
    expect(fitBeatGrid(Array.from({ length: 5000 }, (_, i) => i * 0.01))).toBeNull(); // 600 BPM
    expect(fitBeatGrid(Array.from({ length: 20 }, (_, i) => i * 4))).toBeNull(); // 15 BPM
  });

  test("an exact 120 BPM grid: bpm, phase, bar position and a confidence of 1", () => {
    const beats = Array.from({ length: 64 }, (_, i) => 0.3 + i * 0.5);
    const grid = fitBeatGrid(beats, { downbeats: beats.filter((_, i) => i % 4 === 2) })!;
    expect(grid.bpm).toBeCloseTo(120, 6);
    expect(grid.t0).toBeCloseTo(0.3, 6);
    expect(grid.barOffset).toBe(2);
    expect(grid.firstDownbeat).toBeCloseTo(1.3, 6);
    expect(grid.confidence).toBeCloseTo(1, 6);
    expect(grid.octaveAmbiguous).toBe(false);
    expect(grid.outliers).toBe(0);
  });

  test("a grid that starts late keeps beat 0 inside the first period and the bar position", () => {
    const beats = Array.from({ length: 64 }, (_, i) => 7.1 + i * 0.5);
    const grid = fitBeatGrid(beats, { downbeats: [7.1, 9.1, 11.1] })!;
    expect(grid.t0).toBeCloseTo(0.1, 6);
    expect(grid.barOffset).toBe(mod4(0 - 14));
    expect(grid.firstDownbeat).toBeCloseTo(0.1 + grid.barOffset * 0.5, 6);
  });

  test("outliers are counted and lower the confidence; a tempo outside the comfortable range is flagged", () => {
    const beats = Array.from({ length: 80 }, (_, i) => 1 + i * 0.5);
    for (let i = 5; i < 80; i += 3) beats[i]! += 0.12; // a third of the beats are off the line
    beats.sort((a, b) => a - b);
    const noisy = fitBeatGrid(beats)!;
    expect(noisy.outliers).toBeGreaterThan(10);
    expect(noisy.confidence).toBeLessThan(0.5);
    const slow = fitBeatGrid(Array.from({ length: 40 }, (_, i) => 1 + i * 0.9))!; // 66.7 BPM
    expect(slow.octaveAmbiguous).toBe(true);
    expect(slow.confidence).toBeCloseTo(0.75, 6);
    expect(
      fitBeatGrid(
        Array.from({ length: 40 }, (_, i) => 1 + i * 0.9),
        { comfortableBpm: [60, 140] },
      )!.octaveAmbiguous,
    ).toBe(false);
  });
});
