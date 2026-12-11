// In-page measurements the agent tools need: how steady the platform's output timestamp is, and a calibration run
// driven by synthetic Space taps. Reads the engine; changes nothing except what a calibration run itself starts.
import type { GameEngine } from "../engine/engine";

// A steady stream wobbles about +-2.5 ms from pair to pair (a sawtooth). After the stream restarts the mapping steps
// by 170 to 200 ms and then slews for seconds (up to about 4 ms/s). These limits separate the two.
export const STABLE_LIMITS = { spreadMs: 10, maxStepMs: 8, driftMsPerS: 1.5, driftMinWindowS: 3 } as const;

export type Stability = {
  stable: boolean;
  /** number of distinct platform (contextTime, performanceTime) pairs seen */
  pairs: number;
  windowMs: number;
  /** max - min of (contextTime - performanceTime), ms */
  spreadMs: number;
  /** the largest jump between two consecutive pairs, ms */
  maxStepMs: number;
  /** slope of (contextTime - performanceTime) against time, ms per second (only judged on windows >= 3 s) */
  driftMsPerS: number;
  medianOffsetMs: number;
  reasons: string[];
};

export class TimestampSampler {
  private pts: { perf: number; off: number }[] = [];
  private lastCtx = -1;
  private iv: ReturnType<typeof setInterval> | null = null;
  constructor(private engine: GameEngine) {}
  private sample = () => {
    const o = this.engine.ctx.getOutputTimestamp();
    if (!o.contextTime || !o.performanceTime || o.contextTime === this.lastCtx) return;
    this.lastCtx = o.contextTime;
    this.pts.push({ perf: o.performanceTime, off: (o.contextTime - o.performanceTime / 1000) * 1000 });
  };
  start() {
    this.pts = [];
    this.lastCtx = -1;
    this.sample();
    this.iv = setInterval(this.sample, 4);
    return this;
  }
  stop(): Stability {
    if (this.iv) clearInterval(this.iv);
    this.iv = null;
    this.sample();
    return summarise(this.pts);
  }
}

function summarise(pts: { perf: number; off: number }[]): Stability {
  const reasons: string[] = [];
  if (pts.length < 5) {
    return {
      stable: false,
      pairs: pts.length,
      windowMs: 0,
      spreadMs: NaN,
      maxStepMs: NaN,
      driftMsPerS: NaN,
      medianOffsetMs: NaN,
      reasons: ["fewer than 5 platform timestamp pairs (the context is not rendering, or the platform reports none)"],
    };
  }
  const offs = pts.map((p) => p.off);
  const spreadMs = Math.max(...offs) - Math.min(...offs);
  let maxStepMs = 0;
  for (let i = 1; i < offs.length; i++) maxStepMs = Math.max(maxStepMs, Math.abs(offs[i] - offs[i - 1]));
  const windowMs = pts[pts.length - 1].perf - pts[0].perf;
  // least-squares slope, ms of offset per second of time
  const n = pts.length;
  const mx = pts.reduce((a, p) => a + p.perf, 0) / n / 1000;
  const my = offs.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of pts) {
    num += (p.perf / 1000 - mx) * (p.off - my);
    den += (p.perf / 1000 - mx) ** 2;
  }
  const driftMsPerS = den > 0 ? num / den : 0;
  const sorted = [...offs].sort((a, b) => a - b);
  if (spreadMs > STABLE_LIMITS.spreadMs) reasons.push(`offset moved ${spreadMs.toFixed(1)} ms inside the window (limit ${STABLE_LIMITS.spreadMs})`);
  if (maxStepMs > STABLE_LIMITS.maxStepMs) reasons.push(`a single pair jumped ${maxStepMs.toFixed(1)} ms (limit ${STABLE_LIMITS.maxStepMs})`);
  if (windowMs / 1000 >= STABLE_LIMITS.driftMinWindowS && Math.abs(driftMsPerS) > STABLE_LIMITS.driftMsPerS)
    reasons.push(`offset drifts ${driftMsPerS.toFixed(2)} ms/s (limit ${STABLE_LIMITS.driftMsPerS})`);
  const r = (x: number) => +x.toFixed(3);
  return {
    stable: reasons.length === 0,
    pairs: n,
    windowMs: Math.round(windowMs),
    spreadMs: r(spreadMs),
    maxStepMs: r(maxStepMs),
    driftMsPerS: r(driftMsPerS),
    medianOffsetMs: r(sorted[sorted.length >> 1]),
    reasons,
  };
}

export type CalibrationAttempt = {
  tapOffsetMs: number;
  medianMs: number;
  spreadMs: number;
  /** the 8 counted taps, ms, positive = late */
  tapsMs: number[];
  /** median minus the requested tap offset: what the game's own clock mapping got wrong */
  errorMs: number;
  stability: Stability;
};

/**
 * One audio calibration run with synthetic Space taps `tapOffsetMs` after each click (positive = late), on the engine's own
 * calibration path. The taps are timed from the same platform mapping the engine reads, so a step in the mapping
 * during the run shows up as a wrong median or a large spread, and the timestamp sampler reports it.
 */
export function runSyntheticCalibration(engine: GameEngine, tapOffsetMs: number, timeoutMs = 20000): Promise<CalibrationAttempt> {
  return new Promise((resolve, reject) => {
    const sampler = new TimestampSampler(engine).start();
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
      result: (r: { medianMs: number; spreadMs: number }) =>
        finish(() => {
          const stability = sampler.stop();
          resolve({
            tapOffsetMs,
            medianMs: +r.medianMs.toFixed(3),
            spreadMs: +r.spreadMs.toFixed(3),
            tapsMs: tapsMs.map((x) => +x.toFixed(2)),
            errorMs: +(r.medianMs - tapOffsetMs).toFixed(3),
            stability,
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
        const target = (c + tapOffsetMs / 1000 - engine.heardContextTime(0)) * 1000; // performance.now() timebase
        setTimeout(() => fireTap(target), Math.max(0, target - performance.now() - 14));
      });
    }, 30);
    const to = setTimeout(
      () =>
        finish(() => {
          engine.stopCalibration();
          sampler.stop();
          reject(new Error(`calibration did not finish in ${timeoutMs} ms (taps seen: ${tapsMs.length} of 8)`));
        }),
      timeoutMs,
    );
    void engine.startAudioCalibration(sink).catch((e) => finish(() => reject(e)));
  });
}
