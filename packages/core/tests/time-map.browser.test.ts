import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  state: "running" | "suspended";
  calls: number; // getOutputTimestamp calls so far
  /** Sets `state` and fires `statechange`. */
  setState(state: "running" | "suspended"): void;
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
    state: "running" as "running" | "suspended",
    calls: 0,
    setState: (state: "running" | "suspended") => {
      f.state = state;
      for (const h of handlers) h();
    },
    step: (s: number) => {
      extra += s;
    },
  } as Fake;
  const block = () => Math.floor(performance.now() / BLOCK_MS);
  const handlers = new Set<() => void>();
  const ctx = {
    get state() {
      return f.state;
    },
    addEventListener: (_type: string, h: () => void) => handlers.add(h),
    removeEventListener: (_type: string, h: () => void) => handlers.delete(h),
    sampleRate: 48000,
    get currentTime() {
      return BASE + (block() * BLOCK_MS) / 1000 + extra;
    },
    get outputLatency() {
      return f.outputLatency;
    },
    getOutputTimestamp() {
      f.calls++;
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

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
  it("draws without a staircase: frame-to-frame error stays under 1 ms when 1 frame in 20 reads a stale pair", async () => {
    const f = fake();
    // Chosen by frame: a count of pairs includes those the map's own timer reads, and the stale ones could all be among them.
    let frame = 0;
    let drawing = false;
    f.stale = () => drawing && frame % 20 === 7;
    const map = new TimeMap(f.ctx);
    const smooth: number[] = [];
    const raw: number[] = [];
    const render: number[] = [];
    let prev: { at: number; s: number; r: number; c: number } | null = null;
    await frames(1500, () => {
      frame++;
      drawing = true;
      const at = performance.now();
      const s = map.heardAt(at);
      const pair = f.ctx.getOutputTimestamp();
      const r = pair.contextTime! + (at - pair.performanceTime!) / 1000;
      drawing = false;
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
    expect(p99(render)).toBeGreaterThan(p99(smooth)); // and the render clock steps in whole blocks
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

describe("TimeMap without another reader", () => {
  it("heardAt is accurate for a keys-only app: a key every 0.6 s, no frame loop, no watch, every other read a stale pair", async () => {
    const f = fake();
    let reading = false;
    f.stale = () => reading; // the pair a key press reads is stale; a timer's read is not
    const map = new TimeMap(f.ctx);
    await wait(700);
    const errors: number[] = [];
    for (let i = 0; i < 8; i++) {
      await wait(600);
      const t = performance.now() - 12;
      reading = i % 2 === 0;
      const heard = map.heardAt(t);
      reading = false;
      errors.push(Math.abs(heard - (BASE + t / 1000)) * 1000);
    }
    expect(Math.max(...errors)).toBeLessThan(0.5);
    map.dispose();
  });

  it("samples while the context runs, and stops when it is not running", async () => {
    const f = fake();
    f.state = "suspended";
    const map = new TimeMap(f.ctx);
    await wait(250);
    expect(f.calls).toBe(0);
    f.setState("running");
    await wait(300);
    const running = f.calls;
    expect(running).toBeGreaterThanOrEqual(4);
    expect(running).toBeLessThanOrEqual(10); // about 20 reads a second, not a busy loop
    f.setState("suspended");
    const calls = f.calls;
    await wait(250);
    expect(f.calls).toBe(calls);
    f.setState("running");
    await wait(150);
    expect(f.calls).toBeGreaterThan(calls);
    // dispose cancels what is pending but leaves the shared map sampling, like a borrowed context that keeps running
    map.dispose();
    const after = f.calls;
    await wait(150);
    expect(f.calls).toBeGreaterThan(after);
    f.setState("suspended");
  });
});

describe("TimeMap fallback", () => {
  beforeEach(() => void vi.spyOn(performance, "now").mockReturnValue(performance.now()));
  afterEach(() => void vi.restoreAllMocks());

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

describe("TimeWatch report", () => {
  it("gives the reason and the numbers of a step, and how long ago it was", async () => {
    const f = fake();
    const map = new TimeMap(f.ctx);
    await frames(700, () => map.heard);
    const before = performance.now() - 100;
    f.step(0.17);
    await frames(600, () => map.heard);
    const watch = map.watch({ since: before });
    expect(watch.stable).toBe(false);
    expect(watch.reason).toMatch(/stepped 1[67]\d(\.\d)? ms/);
    expect(watch.stats.step).toBeGreaterThan(0.16);
    expect(watch.stats.step).toBeLessThan(0.18);
    expect(watch.stats.sinceStep).toBeGreaterThan(0.3);
    expect(watch.stats.sinceStep).toBeLessThan(1.2);
    expect(watch.stats.pairs).toBeGreaterThan(5);
    expect(watch.stats.duration).toBeGreaterThan(0.5);
    watch.dispose();
    map.dispose();
  });

  it("is not stuck unstable after a short step that has settled: a watch opened 0.7 s later reads steady", async () => {
    const f = fake();
    const map = new TimeMap(f.ctx);
    await frames(700, () => map.heard);
    f.step(0.17);
    await frames(700, () => map.heard);
    const watch = map.watch();
    await frames(1300, () => map.heard);
    expect(watch.stable).toBe(true);
    expect(watch.reason).toMatch(/^steady/);
    expect(watch.stats.step).toBe(0);
    expect(watch.stats.slew).toBeLessThan(0.0015);
    expect(watch.stats.spread).toBeLessThan(0.001);
    watch.dispose();
    map.dispose();
  });

  it("names a slew and its rate, and a suspended context", async () => {
    const f = fake();
    f.slew = 0.004;
    const map = new TimeMap(f.ctx);
    const watch = map.watch();
    await frames(1800, () => map.heard);
    expect(watch.stable).toBe(false);
    expect(watch.reason).toMatch(/slewing 3\.\d ms per second|slewing 4\.\d ms per second/);
    expect(watch.stats.slew).toBeGreaterThan(0.003);
    expect(watch.stats.slew).toBeLessThan(0.005);
    watch.dispose();

    f.slew = 0;
    f.setState("suspended");
    const idle = map.watch();
    expect(idle.stable).toBe(false);
    expect(idle.reason).toMatch(/not running/);
    idle.dispose();
    map.dispose();
  });

  it("dispose freezes the report", async () => {
    const f = fake();
    const map = new TimeMap(f.ctx);
    const watch = map.watch();
    await frames(300, () => map.heard);
    watch.dispose();
    const { reason, stats } = watch;
    f.step(0.2);
    await frames(300, () => map.heard);
    expect(watch.stable).toBe(true);
    expect(watch.reason).toBe(reason);
    expect(watch.stats).toEqual(stats);
    map.dispose();
  });
});

describe("TimeMap.atHeard", () => {
  afterEach(() => void vi.useRealTimers());

  it("fires near the heard moment, once, and can be cancelled", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const f = fake();
    const map = new TimeMap(f.ctx, { graphLatency: () => 0.02 });
    await vi.advanceTimersByTimeAsync(100);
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
    await vi.advanceTimersByTimeAsync(400);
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
  it("is shared per context, samples from construction, and includes the engine's graph latency", async () => {
    const engine = new AudioEngine();
    await engine.resume();
    try {
      expect(engine.time).toBe(timeMapOf(engine.context));
      expect(engine).not.toHaveProperty("perceivedTime");
      // On a real context the pair, the render clock and outputLatency all describe the same stage within tens of ms.
      const at = performance.now();
      const gap = engine.context.currentTime - engine.time.heardAt(at);
      expect(gap).toBeGreaterThan(-0.02);
      expect(gap).toBeLessThan(0.5);
    } finally {
      engine.dispose();
    }
  });

  it("the engine's map reads the output timestamp by itself once the context runs, with nobody asking", async () => {
    const engine = new AudioEngine();
    let calls = 0;
    const read = engine.context.getOutputTimestamp.bind(engine.context);
    engine.context.getOutputTimestamp = () => {
      calls++;
      return read();
    };
    await engine.resume();
    const before = calls;
    await wait(400);
    expect(calls - before).toBeGreaterThanOrEqual(4);
    expect(calls - before).toBeLessThanOrEqual(14);
    engine.dispose();
    await wait(100);
    const after = calls;
    await wait(300);
    expect(calls).toBe(after); // a closed context stops the sampler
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
