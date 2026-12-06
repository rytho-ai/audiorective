import { describe, expect, it } from "vitest";
import { AudioEngine, AudioProcessor, cell, defineGraph, defineModule, effect, jack, type EdgeList, type GraphEdge } from "../src";

const SR = 48000;

// A module that passes its input to its output through nothing: a delay-free path.
const Pass = defineModule({
  type: "pass",
  title: "Pass",
  params: {},
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  build: ({ jacks }) => {
    jacks.in.connect(jacks.out);
  },
});
// The same module whose path holds the signal for a render quantum or more.
const Hold = defineModule({
  type: "hold",
  title: "Hold",
  params: {},
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  paths: [{ from: "in", to: "out", delays: true }],
  build: ({ context, jacks }) => {
    jacks.in.connect(new DelayNode(context, { delayTime: 0.01 })).connect(jacks.out);
  },
});
// Two independent routes: in1 -> out1 and in2 -> out2.
const Two = defineModule({
  type: "two",
  title: "Two",
  params: {},
  jacks: { in1: jack.audioIn(), in2: jack.audioIn(), out1: jack.audioOut(), out2: jack.audioOut() },
  paths: [
    { from: "in1", to: "out1" },
    { from: "in2", to: "out2" },
  ],
  build: ({ jacks }) => {
    jacks.in1.connect(jacks.out1);
    jacks.in2.connect(jacks.out2);
  },
});
const TwoAll = defineModule({
  type: "twoall",
  title: "TwoAll",
  params: {},
  jacks: { in1: jack.audioIn(), in2: jack.audioIn(), out1: jack.audioOut(), out2: jack.audioOut() },
  build: ({ jacks }) => {
    jacks.in1.connect(jacks.out1);
    jacks.in2.connect(jacks.out2);
  },
});

class Plain extends AudioProcessor {
  private readonly node: GainNode;
  constructor(ctx: BaseAudioContext, latency = 0) {
    const node = new GainNode(ctx);
    super(ctx, () => ({ latency }));
    this.node = node;
  }
  override get input() {
    return this.node;
  }
  get output() {
    return this.node;
  }
}
// An input and an output that differ: a processor the solver sees as one virtual edge.
class PlainSplit extends AudioProcessor {
  private readonly a: GainNode;
  private readonly b: GainNode;
  constructor(ctx: BaseAudioContext, latency = 0) {
    const a = new GainNode(ctx);
    const b = new GainNode(ctx);
    a.connect(b);
    super(ctx, () => ({ latency }));
    this.a = a;
    this.b = b;
  }
  override get input() {
    return this.a;
  }
  get output() {
    return this.b;
  }
}

const offline = (frames = 2048) => new OfflineAudioContext(1, frames, SR);
const constant = (ctx: BaseAudioContext, offset: number) => {
  const s = new ConstantSourceNode(ctx, { offset });
  s.start();
  return s;
};

describe("GraphHandle.check", () => {
  it("is ok for an edge that closes no loop", () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const b = new Pass(ctx, { id: "b1" });
    const g = defineGraph(() => [[a.jacks.out, b.jacks.in]], { context: ctx });
    expect(g.check([b.jacks.out, ctx.destination])).toEqual({ ok: true });
  });

  it("refuses an edge that would close a delay-free loop and names the modules, in order", () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const b = new Pass(ctx, { id: "b1" });
    const c = new Pass(ctx, { id: "c1" });
    const g = defineGraph(
      () => [
        [a.jacks.out, b.jacks.in],
        [b.jacks.out, c.jacks.in],
      ],
      { context: ctx },
    );
    const verdict = g.check([c.jacks.out, a.jacks.in]);
    expect(verdict.ok).toBe(false);
    if (verdict.ok || verdict.reason !== "delay-free-loop") throw new Error("expected a loop verdict");
    expect(verdict.loop.map((m) => m.id)).toEqual(["a1", "b1", "c1"]);
    expect(verdict.message).toMatch(/a1 -> b1 -> c1 -> a1/);
    expect(verdict.message).toMatch(/delay-free loop/);
  });

  it("answers `without` on a graph made by an engine too (a cable being moved)", () => {
    const ctx = offline();
    const engine = new AudioEngine(ctx as unknown as AudioContext);
    const a = new Pass(ctx, { id: "a1" });
    const b = new Pass(ctx, { id: "b1" });
    const edge: GraphEdge = [a.jacks.out, b.jacks.in];
    const g = engine.defineGraph(() => [edge]);
    expect(g.check([b.jacks.out, a.jacks.in]).ok).toBe(false);
    expect(g.check([b.jacks.out, a.jacks.in], { without: [edge] })).toEqual({ ok: true });
    engine.dispose();
  });

  it("changes nothing: no edge is added, none refused, no node made", () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const b = new Pass(ctx, { id: "b1" });
    const g = defineGraph(() => [[a.jacks.out, b.jacks.in]], { context: ctx });
    const before = JSON.stringify(g.snapshot().edges);
    g.check([b.jacks.out, a.jacks.in]);
    g.check([b.jacks.out, a.jacks.in]);
    expect(JSON.stringify(g.snapshot().edges)).toBe(before);
    expect(g.refused.value).toEqual([]);
  });

  it("allows a loop through a module path that delays", () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const h = new Hold(ctx, { id: "h1" });
    const g = defineGraph(() => [[a.jacks.out, h.jacks.in]], { context: ctx });
    expect(g.check([h.jacks.out, a.jacks.in])).toEqual({ ok: true });
  });

  it("allows a loop through a DelayNode and a loop through a plain processor", () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const delay = new DelayNode(ctx, { delayTime: 0.01 });
    const g = defineGraph(() => [[a.jacks.out, delay]], { context: ctx });
    expect(g.check([delay, a.jacks.in])).toEqual({ ok: true });

    const plain = new PlainSplit(ctx);
    const g2 = defineGraph(() => [[a.jacks.out, plain]], { context: ctx });
    expect(g2.check([plain, a.jacks.in])).toEqual({ ok: true });
  });

  it("refuses a loop of native nodes with no DelayNode, with an empty module list", () => {
    const ctx = offline();
    const a = new GainNode(ctx);
    const b = new GainNode(ctx);
    const g = defineGraph(() => [[a, b]], { context: ctx });
    const verdict = g.check([b, a]);
    if (verdict.ok || verdict.reason !== "delay-free-loop") throw new Error("expected a loop verdict");
    expect(verdict.loop).toEqual([]);
    expect(verdict.message).toMatch(/GainNode -> GainNode/);
    expect(g.check([a, a]).ok).toBe(false);
  });

  it("follows the declared paths: independent routes do not make a loop, an all-to-all module does", () => {
    const ctx = offline();
    const two = new Two(ctx, { id: "two" });
    const all = new TwoAll(ctx, { id: "all" });
    const g = defineGraph(() => [], { context: ctx });
    expect(g.check([two.jacks.out1, two.jacks.in2])).toEqual({ ok: true });
    expect(g.check([two.jacks.out1, two.jacks.in1]).ok).toBe(false);
    expect(g.check([all.jacks.out1, all.jacks.in2]).ok).toBe(false);
  });

  it("leaves out the edges named in `without`, for a cable being moved", () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const b = new Pass(ctx, { id: "b1" });
    const old: GraphEdge = [a.jacks.out, b.jacks.in];
    const g = defineGraph(() => [old], { context: ctx });
    // b -> a closes a loop with the cable a -> b in place, and not once that cable is the one being moved
    expect(g.check([b.jacks.out, a.jacks.in]).ok).toBe(false);
    expect(g.check([b.jacks.out, a.jacks.in], { without: [old] })).toEqual({ ok: true });
    expect(g.check([a.jacks.out, b.jacks.in], { without: [old] })).toEqual({ ok: true });
  });

  it("reports the wrong jack direction and a duplicate", () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const b = new Pass(ctx, { id: "b1" });
    const g = defineGraph(() => [[a.jacks.out, b.jacks.in]], { context: ctx });
    expect(g.check([a.jacks.in, b.jacks.in])).toMatchObject({ ok: false, reason: "direction" });
    expect(g.check([a.jacks.out, b.jacks.out])).toMatchObject({ ok: false, reason: "direction" });
    expect(g.check([a.jacks.out, b.jacks.in])).toMatchObject({ ok: false, reason: "duplicate" });
  });
});

describe("defineGraph with a loop", () => {
  it("leaves out the edge that closes a delay-free loop and lists it with the reason", async () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const b = new Pass(ctx, { id: "b1" });
    const src = constant(ctx, 0.5);
    const closing: GraphEdge = [b.jacks.out, a.jacks.in, { label: "b1.out -> a1.in" }];
    const g = defineGraph(() => [[src, a.jacks.in], [a.jacks.out, b.jacks.in], closing, [b.jacks.out, ctx.destination]], { context: ctx });
    expect(g.refused.value).toHaveLength(1);
    const refused = g.refused.value[0]!;
    expect(refused.edge).toBe(closing);
    expect(refused.reason).toBe("delay-free-loop");
    expect(refused.message).toMatch(/b1\.out -> a1\.in would close a delay-free loop \(a1 -> b1 -> a1\)/);
    // the loop is not wired: the signal passes once and is not doubled by feedback
    const data = (await ctx.startRendering()).getChannelData(0);
    expect(data[1500]).toBeCloseTo(0.5, 5);
  });

  it("keeps the refused list tracked and empties it when the edge goes away", () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const b = new Pass(ctx, { id: "b1" });
    const feedback = cell(true);
    const g = defineGraph(() => [[a.jacks.out, b.jacks.in], feedback.value && [b.jacks.out, a.jacks.in]], { context: ctx });
    const seen: number[] = [];
    const stop = effect(() => {
      seen.push(g.refused.value.length);
    });
    expect(seen).toEqual([1]);
    feedback.value = false;
    expect(seen).toEqual([1, 0]);
    feedback.value = true;
    expect(seen).toEqual([1, 0, 1]);
    stop();
  });

  it("wires a loop through a DelayNode as before", async () => {
    const ctx = offline(24000);
    const a = new Pass(ctx, { id: "a1" });
    const delay = new DelayNode(ctx, { delayTime: 0.1 });
    const fb = new GainNode(ctx, { gain: 0.5 });
    const impulse = ctx.createBuffer(1, 1, SR);
    impulse.getChannelData(0)[0] = 1;
    const src = new AudioBufferSourceNode(ctx, { buffer: impulse });
    src.start();
    const g = defineGraph(
      () => [
        [src, a.jacks.in],
        [a.jacks.out, delay],
        [delay, fb],
        [fb, a.jacks.in],
        [delay, ctx.destination],
      ],
      { context: ctx },
    );
    expect(g.refused.value).toEqual([]);
    const data = (await ctx.startRendering()).getChannelData(0);
    expect(data[4800]).toBeCloseTo(1, 5);
    expect(data[9728]).toBeCloseTo(0.5, 5); // one render quantum is added to a loop
  });

  it("refuses an edge at the wrong jack and lists it", () => {
    const ctx = offline();
    const a = new Pass(ctx, { id: "a1" });
    const b = new Pass(ctx, { id: "b1" });
    const bad: GraphEdge = [a.jacks.in, b.jacks.in];
    const g = defineGraph(() => [bad], { context: ctx });
    expect(g.refused.value[0]).toMatchObject({ edge: bad, reason: "direction" });
    expect(g.refused.value[0]!.message).toMatch(/a1\.in is an input jack/);
  });
});

describe("module paths in the latency solve", () => {
  it("follows each declared path: an input that reaches only out1 leaves out2 at arrival 0", () => {
    const ctx = offline();
    const lat = new Plain(ctx, 200);
    const two = new Two(ctx);
    const all = new TwoAll(ctx);
    const src = constant(ctx, 1);
    const g = defineGraph(
      () => [
        [src, lat],
        [lat, two.jacks.in1],
        [two.jacks.out1, ctx.destination],
        [two.jacks.out2, ctx.destination],
      ],
      { context: ctx },
    );
    expect(g.arrivalOf(two.jacks.out1)).toBe(200);
    expect(g.arrivalOf(two.jacks.out2)).toBe(0);
    const g2 = defineGraph(
      () => [
        [src, lat],
        [lat, all.jacks.in1],
        [all.jacks.out1, ctx.destination],
        [all.jacks.out2, ctx.destination],
      ],
      { context: ctx },
    );
    expect(g2.arrivalOf(all.jacks.out2)).toBe(200);
  });

  it("charges a module's latency at every output jack", () => {
    const ctx = offline();
    const Latent = defineModule({
      type: "latent",
      title: "Latent",
      params: {},
      jacks: { in: jack.audioIn(), a: jack.audioOut(), b: jack.audioOut() },
      build: ({ jacks }) => {
        jacks.in.connect(jacks.a);
        jacks.in.connect(jacks.b);
        return { latency: 100 };
      },
    });
    const m = new Latent(ctx);
    const src = constant(ctx, 1);
    const g = defineGraph(
      () => [
        [src, m.jacks.in],
        [m.jacks.a, ctx.destination],
        [m.jacks.b, ctx.destination],
      ],
      { context: ctx },
    );
    expect(g.arrivalOf(m.jacks.a)).toBe(100);
    expect(g.arrivalOf(m.jacks.b)).toBe(100);
    expect(g.reaches(m.jacks.in, m.jacks.b)).toBe(true);
  });
});

describe("per-edge compensate: false", () => {
  it("adds no compensating delay for that edge and keeps it out of the join arrival math", () => {
    const ctx = offline();
    const lat = new Plain(ctx, 480);
    const join = new GainNode(ctx);
    const src = constant(ctx, 1);
    const dryEdge = (opts: object): EdgeList => [
      [src, lat],
      [lat, join],
      [src, join, opts],
      [join, ctx.destination],
    ];
    const on = defineGraph(() => dryEdge({ label: "dry" }), { context: ctx });
    expect(on.snapshot().edges.find((e) => e.label === "dry")!.compensationSamples).toBe(480);
    const off = defineGraph(() => dryEdge({ label: "dry", compensate: false }), { context: ctx });
    expect(off.snapshot().edges.find((e) => e.label === "dry")!.compensationSamples).toBe(0);
    expect(off.arrivalOf(join)).toBe(480);
  });

  it("still passes the signal", async () => {
    const ctx = offline();
    const src = constant(ctx, 0.5);
    const g = defineGraph(() => [[src, ctx.destination, { compensate: false }]], { context: ctx });
    const data = (await ctx.startRendering()).getChannelData(0);
    expect(data[1000]).toBeCloseTo(0.5, 5);
    g.dispose();
  });
});

describe("edge fade", () => {
  it("ramps a new edge in from silence over its fade", async () => {
    const ctx = offline(24000);
    const src = constant(ctx, 1);
    defineGraph(() => [[src, ctx.destination, { fade: 0.1 }]], { context: ctx });
    const data = (await ctx.startRendering()).getChannelData(0);
    expect(data[0]).toBeLessThan(0.01);
    expect(data[2400]).toBeCloseTo(0.5, 1);
    expect(data[4799]).toBeGreaterThan(0.98);
    expect(data[8000]).toBeCloseTo(1, 5);
  });

  it("uses the graph's fade for an edge that gives none, and fade 0 on an edge connects at once", async () => {
    const ctx = offline(24000);
    const src = constant(ctx, 1);
    const g = ctx.createGain();
    g.connect(ctx.destination);
    defineGraph(
      () => [
        [src, g],
        [constant(ctx, 1), ctx.destination, { fade: 0 }],
      ],
      { context: ctx, fade: 0.1 },
    );
    const data = (await ctx.startRendering()).getChannelData(0);
    // the fade-0 edge is at full level at once; the other adds its ramp on top
    expect(data[0]).toBeCloseTo(1, 1);
    expect(data[2400]).toBeCloseTo(1.5, 1);
    expect(data[8000]).toBeCloseTo(2, 5);
  });

  it("fades a removed edge to silence instead of cutting it", async () => {
    const ctx = offline(48000);
    const src = constant(ctx, 1);
    const on = cell(true);
    const g = defineGraph(() => [on.value && [src, ctx.destination, { fade: 0.1 }]], { context: ctx });
    const suspended = ctx.suspend(0.3).then(() => {
      on.value = false;
      return ctx.resume();
    });
    const data = (await ctx.startRendering()).getChannelData(0);
    await suspended;
    g.dispose();
    const at = Math.round(0.3 * SR);
    expect(data[at - 200]).toBeCloseTo(1, 5);
    // it decays from where it was, with no jump, and is silent once the fade has run
    let maxStep = 0;
    for (let i = at; i < at + 6000; i++) maxStep = Math.max(maxStep, Math.abs(data[i]! - data[i - 1]!));
    expect(maxStep).toBeLessThan(0.002);
    expect(data[at + 800]).toBeGreaterThan(0.2);
    expect(data[at + 800]).toBeLessThan(0.95);
    expect(data[at + 2400]).toBeLessThan(data[at + 800]!);
    expect(data[at + 5000]).toBeLessThan(0.01);
    expect(data[at + 8000]).toBe(0);
  });

  it("fades an edge into an AudioParam and an edge with compensate: false", async () => {
    const ctx = offline(24000);
    const gain = new GainNode(ctx, { gain: 0 });
    constant(ctx, 1).connect(gain);
    gain.connect(ctx.destination);
    const mod = constant(ctx, 1);
    defineGraph(() => [[mod, gain.gain, { fade: 0.1 }]], { context: ctx });
    const data = (await ctx.startRendering()).getChannelData(0);
    expect(data[0]).toBeLessThan(0.01);
    expect(data[2400]).toBeCloseTo(0.5, 1);
    expect(data[8000]).toBeCloseTo(1, 5);

    const ctx2 = offline(24000);
    const src = constant(ctx2, 1);
    defineGraph(() => [[src, ctx2.destination, { fade: 0.1, compensate: false }]], { context: ctx2 });
    const data2 = (await ctx2.startRendering()).getChannelData(0);
    expect(data2[0]).toBeLessThan(0.01);
    expect(data2[2400]).toBeCloseTo(0.5, 1);
  });

  it("rejects a negative fade", () => {
    const ctx = offline();
    const src = constant(ctx, 1);
    expect(() => defineGraph(() => [[src, ctx.destination, { fade: -1 }]], { context: ctx })).toThrow(
      /defineGraph: fade must be a finite number of seconds, 0 or more; got -1/,
    );
    expect(() => defineGraph(() => [], { context: ctx, fade: Number.NaN })).toThrow(/defineGraph: fade must be a finite number/);
  });
});

describe("connect and disconnect with a jack", () => {
  it("connects a processor to a jack and disconnects it again", async () => {
    const ctx = offline();
    const m = new Pass(ctx, { id: "p" });
    m.jacks.out.node.connect(ctx.destination);
    const src = new Plain(ctx);
    constant(ctx, 0.5).connect(src.input!);
    src.connect(m.jacks.in);
    const data = (await ctx.startRendering()).getChannelData(0);
    expect(data[1000]).toBeCloseTo(0.5, 5);
    src.disconnect(m.jacks.in);
    src.dispose();
    m.dispose();
  });
});
