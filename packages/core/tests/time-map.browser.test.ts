import { describe, expect, it } from "vitest";
import { AudioEngine, TimeMap, timeMapOf } from "../src";

// A context double whose output timestamp behaves like Chromium's: the pair refreshes once per 128-frame render block (about 10.7 ms),
// `currentTime` steps with it, and `perf()` is the real `performance.now()` so the map's own sampling clock is real.
interface Fake {
  ctx: AudioContext;
  /** Adds seconds to every future pair's context time (a step of the platform's reference). */
  step(seconds: number): void;
  slew: number; // seconds of drift added per real second
  stale: (n: number) => boolean; // true on the n-th distinct pair: a stale pair 20 ms behind
  outputLatency: number | undefined;
  none: boolean; // getOutputTimestamp absent
  zero: boolean; // getOutputTimestamp returns zeros
}

const BLOCK_MS = (128 / 48000) * 1000;
const BASE = 100; // seconds: context time at performance time 0 (true offset)

function fake(): Fake {
  let extra = 0;
  let n = 0;
  let lastBlock = -1;
  const t0 = performance.now();
  const f = {
    slew: 0,
    stale: (_: number) => false,
    outputLatency: 0.03 as number | undefined,
    none: false,
    zero: false,
    step: (s: number) => {
      extra += s;
    },
  } as Fake;
  const block = () => Math.floor(performance.now() / BLOCK_MS);
  const ctx = {
    state: "running",
    sampleRate: 48000,
    get currentTime() {
      return BASE + (block() * BLOCK_MS) / 1000 + extra;
    },
    get outputLatency() {
      return f.outputLatency;
    },
    getOutputTimestamp() {
      if (f.zero) return { contextTime: 0, performanceTime: 0 };
      const b = block();
      if (b !== lastBlock) {
        lastBlock = b;
        n++;
      }
      const performanceTime = b * BLOCK_MS;
      const drift = f.slew * ((performance.now() - t0) / 1000);
      const stale = f.stale(n) ? 0.02 : 0;
      return { contextTime: BASE + performanceTime / 1000 + extra + drift - stale, performanceTime };
    },
  } as unknown as AudioContext & { getOutputTimestamp?: unknown };
  if (f.none) delete (ctx as { getOutputTimestamp?: unknown }).getOutputTimestamp;
  f.ctx = ctx as AudioContext;
  return f;
}

const frames = (ms: number, each: (now: number) => void) =>
  new Promise<void>((resolve) => {
    const end = performance.now() + ms;
    const tick = (now: number) => {
      each(now);
      if (performance.now() < end) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });

const percentile = (values: number[], p: number) => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};

describe("TimeMap smoothing", () => {
  it("draws without a staircase: frame-to-frame error stays under 1 ms when 1 pair in 20 is stale", async () => {
    const f = fake();
    f.stale = (n) => n % 20 === 7;
    const map = new TimeMap(f.ctx);
    const smooth: number[] = [];
    const raw: number[] = [];
    const render: number[] = [];
    let prev: { at: number; s: number; r: number; c: number } | null = null;
    await frames(1500, () => {
      const at = performance.now();
      const s = map.heard;
      const pair = f.ctx.getOutputTimestamp();
      const r = pair.contextTime! + (at - pair.performanceTime!) / 1000;
      const c = f.ctx.currentTime;
      if (prev) {
        const dt = (at - prev.at) / 1000;
        smooth.push(Math.abs(s - prev.s - dt) * 1000);
        raw.push(Math.abs(r - prev.r - dt) * 1000);
        render.push(Math.abs(c - prev.c - dt) * 1000);
      }
      prev = { at, s, r, c };
    });
    const p99 = (a: number[]) => percentile(a, 99);
    // The three drawn-time sources, p99 of |frame step - frame period| in ms (printed for the record).
    console.log(
      `jitter ms p99/max: map ${p99(smooth).toFixed(2)}/${Math.max(...smooth).toFixed(2)}, raw pair ${p99(raw).toFixed(2)}/${Math.max(...raw).toFixed(2)}, render clock ${p99(render).toFixed(2)}/${Math.max(...render).toFixed(2)}`,
    );
    expect(p99(smooth)).toBeLessThan(1);
    expect(Math.max(...smooth)).toBeLessThan(3);
    expect(p99(raw)).toBeGreaterThan(5); // the injected stale pairs do break a raw read
    expect(p99(render)).toBeGreaterThan(p99(smooth) * 5); // and the render clock steps in whole blocks
  });

  it("maps event times to context time within 0.5 ms of the truth, graph latency subtracted for heard values", async () => {
    const f = fake();
    f.stale = (n) => n % 20 === 7;
    const map = new TimeMap(f.ctx, { graphLatency: () => 0.004 });
    const errors: number[] = [];
    await frames(800, () => {
      const t = performance.now() - 37.5; // an event that happened 37.5 ms ago
      errors.push(Math.abs(map.outputAt(t) - (BASE + t / 1000)) * 1000);
      errors.push(Math.abs(map.heardAt(t) - (BASE + t / 1000 - 0.004)) * 1000);
    });
    expect(Math.max(...errors)).toBeLessThan(0.5);
  });

  it("performanceAt inverts heardAt", async () => {
    const f = fake();
    const map = new TimeMap(f.ctx, { graphLatency: () => 0.01 });
    await frames(200, () => {});
    const t = performance.now();
    expect(map.performanceAt(map.heardAt(t))).toBeCloseTo(t, 3);
  });
});

describe("TimeMap fallback", () => {
  it("falls back to currentTime minus outputLatency when the pair is zeros", () => {
    const f = fake();
    f.zero = true;
    const map = new TimeMap(f.ctx);
    const at = performance.now();
    expect(map.outputAt(at)).toBeCloseTo(f.ctx.currentTime - 0.03, 2);
  });

  it("falls back when getOutputTimestamp is missing, with no outputLatency", () => {
    const f = fake();
    delete (f.ctx as { getOutputTimestamp?: unknown }).getOutputTimestamp;
    f.outputLatency = undefined;
    const map = new TimeMap(f.ctx);
    expect(map.outputAt(performance.now())).toBeCloseTo(f.ctx.currentTime, 2);
  });
});

describe("TimeMap stability", () => {
  it("is stable when steady, false after a 170 ms step, and a watch latches false", async () => {
    const f = fake();
    const map = new TimeMap(f.ctx);
    const steady = map.watch();
    await frames(1300, () => map.heard);
    expect(steady.stable).toBe(true);
    const stepped = map.watch();
    f.step(0.17);
    await frames(500, () => map.heard);
    expect(stepped.stable).toBe(false);
    // and the map follows the new level
    const t = performance.now();
    expect(map.outputAt(t)).toBeCloseTo(BASE + 0.17 + t / 1000, 2);
    steady.dispose();
    stepped.dispose();
  });

  it("reads a slew of 4 ms per second as unstable, and ignores a lone stale pair", async () => {
    const slewing = fake();
    slewing.slew = 0.004;
    const m1 = new TimeMap(slewing.ctx);
    const w1 = m1.watch();
    await frames(1800, () => m1.heard);
    expect(w1.stable).toBe(false);
    w1.dispose();

    const lone = fake();
    lone.stale = (n) => n % 40 === 11;
    const m2 = new TimeMap(lone.ctx);
    const w2 = m2.watch();
    await frames(1800, () => m2.heard);
    expect(w2.stable).toBe(true);
    w2.dispose();
  });
});

describe("TimeMap.atHeard", () => {
  it("fires near the heard moment, once, and can be cancelled", async () => {
    const f = fake();
    const map = new TimeMap(f.ctx, { graphLatency: () => 0.02 });
    await frames(100, () => map.heard);
    const target = map.heard + 0.15;
    let firedAt = -1;
    let count = 0;
    map.atHeard(target, () => {
      count++;
      firedAt = map.heard;
    });
    let cancelledRan = false;
    const cancel = map.atHeard(target, () => (cancelledRan = true));
    cancel();
    await frames(400, () => {});
    expect(count).toBe(1);
    expect(cancelledRan).toBe(false);
    expect(firedAt - target).toBeGreaterThan(-0.003);
    expect(firedAt - target).toBeLessThan(0.02);
  });

  it("fires soon for a time already heard, and dispose cancels what is pending", async () => {
    const f = fake();
    const map = new TimeMap(f.ctx);
    let past = false;
    map.atHeard(map.heard - 1, () => (past = true));
    let future = false;
    map.atHeard(map.heard + 0.2, () => (future = true));
    map.dispose();
    await frames(350, () => {});
    expect(past).toBe(false); // the zero-delay timer was cancelled by dispose too
    expect(future).toBe(false);
  });
});

describe("engine.time", () => {
  it("is shared per context, includes the engine's graph latency, and perceivedTime is the same number", async () => {
    const engine = new AudioEngine();
    await engine.resume();
    try {
      expect(engine.time).toBe(timeMapOf(engine.context));
      expect(Math.abs(engine.perceivedTime - engine.time.heard)).toBeLessThan(0.005);
      // On a real context the pair, the render clock and outputLatency all describe the same stage within tens of ms.
      const gap = engine.context.currentTime - engine.time.heard;
      expect(gap).toBeGreaterThan(-0.02);
      expect(gap).toBeLessThan(0.5);
    } finally {
      engine.dispose();
    }
  });

  it("engine.dispose cancels pending atHeard callbacks", async () => {
    const engine = new AudioEngine();
    await engine.resume();
    let ran = false;
    engine.time.atHeard(engine.time.heard + 0.1, () => (ran = true));
    engine.dispose();
    await frames(250, () => {});
    expect(ran).toBe(false);
  });
});
