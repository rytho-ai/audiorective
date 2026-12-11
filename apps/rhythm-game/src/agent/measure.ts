// In-page measurement the agent tools need: an audio calibration run driven by synthetic Space taps.
// Whether the platform's output timestamp held still during the run is the library's `engine.time.watch({ since })`,
// read by the engine's own calibration; nothing here samples or judges the timestamp.
import type { TimeWatchStats } from "@audiorective/core";
import type { CalResult, GameEngine } from "../engine/engine";

export type CalibrationAttempt = {
  tapOffsetMs: number;
  medianMs: number;
  spreadMs: number;
  /** the 8 counted taps, ms, positive = late */
  tapsMs: number[];
  /** median minus the requested tap offset: what the game's own clock mapping got wrong */
  errorMs: number;
  /** the library said the platform timestamp stayed steady from the first counted tap to the last (`TimeWatch.stable`) */
  stable: boolean;
  /** the library's sentence for it: `steady: spread 0.3 ms ...` or `stepped 170.2 ms, 0.4 s ago` */
  reason: string;
  /** the numbers behind it (`TimeWatch.stats`, seconds) */
  stats: TimeWatchStats;
};

/**
 * One audio calibration run with synthetic Space taps `tapOffsetMs` after each click (positive = late), on the engine's own
 * calibration path. The taps are timed with `engine.time.performanceAt`, so a step in the platform mapping
 * during the run shows up as a wrong median or a large spread, and `stable` is false.
 */
export function runSyntheticCalibration(engine: GameEngine, tapOffsetMs: number, timeoutMs = 20000): Promise<CalibrationAttempt> {
  return new Promise((resolve, reject) => {
    const tapsMs: number[] = [];
    const scheduled = new Set<number>();
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearInterval(iv);
      clearTimeout(to);
      fn();
    };
    const sink = {
      status: () => {},
      tap: (_i: number, ms: number) => tapsMs.push(ms),
      result: (r: CalResult) =>
        finish(() => {
          resolve({
            tapOffsetMs,
            medianMs: +r.medianMs.toFixed(3),
            spreadMs: +r.spreadMs.toFixed(3),
            tapsMs: tapsMs.map((x) => +x.toFixed(2)),
            errorMs: +(r.medianMs - tapOffsetMs).toFixed(3),
            stable: r.stable,
            reason: r.reason,
            stats: r.stats,
          });
        }),
    };
    const fireTap = (target: number) => {
      while (performance.now() < target);
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true, cancelable: true }));
    };
    const iv = setInterval(() => {
      if (!engine.calibrating) return;
      engine.calibrationTimes().forEach((c, i) => {
        if (i < 4 || scheduled.size >= 10 || scheduled.has(i)) return; // 4 count-in clicks; 8 counted taps (+2 spare)
        scheduled.add(i);
        const target = engine.time.performanceAt(c + tapOffsetMs / 1000); // performance.now() timebase
        setTimeout(() => fireTap(target), Math.max(0, target - performance.now() - 14));
      });
    }, 30);
    const to = setTimeout(
      () =>
        finish(() => {
          engine.stopCalibration();
          reject(new Error(`calibration did not finish in ${timeoutMs} ms (taps seen: ${tapsMs.length} of 8)`));
        }),
      timeoutMs,
    );
    void engine.startAudioCalibration(sink).catch((e) => finish(() => reject(e)));
  });
}
