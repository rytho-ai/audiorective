import { describe, expect, it } from "vitest";
import { AudioProcessor, registerWorklet, renderOffline } from "../src";

// A worklet that is silent until a `{ level }` message reaches it, then plays that constant level.
// Without `{ settle: n }` the processor never answers, so a processor that does not opt in is not waited for.
const SRC = `class SyncProbe extends AudioWorkletProcessor {
  constructor() { super(); this.alive = true; this.level = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.dispose) this.alive = false;
      if (d.level !== undefined) this.level = d.level;
      if (d.settle !== undefined) this.port.postMessage({ settled: d.settle });
    };
  }
  process(_i, outputs) { outputs[0][0].fill(this.level); return this.alive; }
}
registerProcessor("sync-probe", SyncProbe);`;

class Probe extends AudioProcessor<{}, {}> {
  readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext, settles: boolean) {
    let node!: AudioWorkletNode;
    super(ctx, ({ worklet }) => {
      node = worklet("sync-probe", { outputChannelCount: [1] }, { settles });
      return {};
    });
    this.node = node;
  }
  get output() {
    return this.node;
  }
}

const peak = (b: AudioBuffer) => b.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe("custom worklets and offline render", () => {
  it("a message posted during setup has landed before the render starts (settles: true)", async () => {
    // 0.01 s is 441 frames, 3.4 render quanta: far shorter than a message takes to arrive.
    // Without the wait this was racy: [0.5, 0, 0, 0, 0] over five renders on Chromium, so repeat.
    for (let i = 0; i < 8; i++) {
      const buf = await renderOffline({ seconds: 0.01, channels: 1 }, async (ctx) => {
        await registerWorklet(ctx, "sync-probe", SRC);
        const p = new Probe(ctx, true);
        p.node.connect(ctx.destination);
        p.node.port.postMessage({ level: 0.5 });
      });
      expect(peak(buf), `render ${i}`).toBeCloseTo(0.5, 6);
    }
  });

  it("settled() resolves after every earlier message has been taken, for a manual startRendering", async () => {
    const ctx = new OfflineAudioContext(1, 441, 44100);
    await registerWorklet(ctx, "sync-probe", SRC);
    const p = new Probe(ctx, true);
    p.node.connect(ctx.destination);
    p.node.port.postMessage({ level: 0.25 });
    await p.settled();
    expect(peak(await ctx.startRendering())).toBeCloseTo(0.25, 6);
  });

  it("settled() resolves at once for a processor with no settling worklet", async () => {
    const ctx = new OfflineAudioContext(1, 441, 44100);
    await registerWorklet(ctx, "sync-probe", SRC);
    const p = new Probe(ctx, false);
    const t = performance.now();
    await p.settled();
    expect(performance.now() - t).toBeLessThan(500);
  });

  it("a settling worklet that never answers does not hang settled()", async () => {
    const ctx = new OfflineAudioContext(1, 441, 44100);
    await registerWorklet(
      ctx,
      "mute-probe",
      `class M extends AudioWorkletProcessor { process() { return true; } } registerProcessor("mute-probe", M);`,
    );
    class Mute extends AudioProcessor<{}, {}> {
      node!: AudioWorkletNode;
      constructor() {
        let n!: AudioWorkletNode;
        super(ctx, ({ worklet }) => ((n = worklet("mute-probe", undefined, { settles: true })), {}));
        this.node = n;
      }
      get output() {
        return this.node;
      }
    }
    const m = new Mute();
    await expect(m.settled(50)).rejects.toThrow(/did not answer/);
  });
});

describe("custom worklet errors", () => {
  const THROWING = `class Boom extends AudioWorkletProcessor {
    constructor() { super(); this.n = 0; }
    process(_i, o) { if (++this.n > 2) throw new Error("kaput"); o[0][0].fill(0.1); return true; }
  }
  registerProcessor("boom-probe", Boom);`;

  class Boom extends AudioProcessor<{}, {}> {
    node!: AudioWorkletNode;
    constructor(ctx: BaseAudioContext, bare = false) {
      let n!: AudioWorkletNode;
      super(ctx, ({ worklet }) => {
        if (!bare) n = worklet("boom-probe", { outputChannelCount: [1] });
        return {};
      });
      if (bare) n = this.watchWorklet(new AudioWorkletNode(ctx, "boom-probe", { outputChannelCount: [1] }), { label: "mine" });
      this.node = n;
    }
    get output() {
      return this.node;
    }
  }

  async function run(bare: boolean) {
    const ctx = new OfflineAudioContext(1, 4410, 44100);
    await registerWorklet(ctx, "boom-probe", THROWING);
    const b = new Boom(ctx, bare);
    b.node.connect(ctx.destination);
    expect(b.workletError.value).toBeNull();
    await ctx.startRendering();
    await new Promise((r) => setTimeout(r, 50));
    return b;
  }

  it("surfaces a throw in process() of a helper-made worklet as workletError", async () => {
    const b = await run(false);
    expect(b.workletError.value).toBeInstanceOf(Error);
    expect(b.workletError.value!.message).toMatch(/Boom: AudioWorkletNode "boom-probe" threw in process\(\)/);
  });

  it("surfaces it for a node handed to watchWorklet, with the given label", async () => {
    const b = await run(true);
    expect(b.workletError.value!.message).toMatch(/"mine" threw in process\(\)/);
  });

  it("calls a handler the app had already set, and gives it back on dispose", async () => {
    const ctx = new OfflineAudioContext(1, 4410, 44100);
    await registerWorklet(ctx, "boom-probe", THROWING);
    const node = new AudioWorkletNode(ctx, "boom-probe", { outputChannelCount: [1] });
    let theirs = 0;
    node.onprocessorerror = () => theirs++;
    const mine = node.onprocessorerror;
    class W extends AudioProcessor<{}, {}> {
      constructor() {
        super(ctx, () => ({}));
        this.watchWorklet(node);
      }
      get output() {
        return node;
      }
    }
    const w = new W();
    node.connect(ctx.destination);
    await ctx.startRendering();
    await new Promise((r) => setTimeout(r, 50));
    expect(theirs).toBe(1);
    expect(w.workletError.value).toBeInstanceOf(Error);
    w.dispose();
    expect(node.onprocessorerror).toBe(mine);
  });

  it("notifies subscribers and stops watching after dispose", async () => {
    const ctx = new OfflineAudioContext(1, 4410, 44100);
    await registerWorklet(ctx, "boom-probe", THROWING);
    const b = new Boom(ctx);
    b.node.connect(ctx.destination);
    const seen: (Error | null)[] = [];
    b.workletError.subscribe((e) => seen.push(e));
    await ctx.startRendering();
    await new Promise((r) => setTimeout(r, 50));
    expect(seen.length).toBe(1);
    b.dispose();
  });
});
