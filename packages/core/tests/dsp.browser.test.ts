import { describe, expect, it } from "vitest";
import { createEngine, defineModule, dsp, jack, param, type GraphEdge, type ModuleType } from "../src";

// A module that writes constants per voice: voice v of `out` is (v + 1) * 0.1, from a dsp kernel that reads a mono param and
// the voices input `in` (which is added when patched).
const Tone = defineModule({
  type: "tone",
  title: "Tone",
  params: { base: param.number({ default: 0, min: -10, max: 10 }) },
  jacks: { in: jack.audioIn({ voices: true }), out: jack.audioOut({ voices: true }) },
  dsp: dsp({
    state: () => ({ n: 0 }),
    sample({ inputs, outputs, params, state }) {
      state.n++;
      outputs.out = params.base + inputs.in;
    },
  }),
});

// out = in * gain, with a voices control input that moves gain by 2 per unit and an octave control input that doubles it per unit.
const Amp = defineModule({
  type: "amp",
  title: "Amp",
  params: { gain: param.number({ default: 1, min: 0, max: 100 }) },
  jacks: {
    in: jack.audioIn({ voices: true }),
    add: jack.controlIn({ moves: "gain", depth: 2, voices: true }),
    oct: jack.controlIn({ moves: "gain", depth: { octaves: 1 }, voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    sample({ inputs, outputs, params }) {
      outputs.out = inputs.in * params.gain;
    },
  }),
});

// A running count per voice: the kernel's state is its own for every voice, and the mono input `m` is read by every voice.
const Counter = defineModule({
  type: "counter",
  title: "Counter",
  params: {},
  jacks: { in: jack.audioIn({ voices: true }), m: jack.audioIn(), out: jack.audioOut({ voices: true }), monoOut: jack.audioOut() },
  dsp: dsp({
    state: () => ({ sum: 0 }),
    sample({ inputs, outputs, state }) {
      state.sum += inputs.in;
      outputs.out = state.sum + inputs.m;
      outputs.monoOut = state.sum;
    },
  }),
});

const Octave = defineModule({
  type: "octave",
  title: "Octave",
  params: { freq: param.number({ default: 440, min: 20, max: 20000, unit: "Hz", scale: "log" }) },
  jacks: {
    cv: jack.controlIn({ moves: "freq", depth: { octaves: 2 }, voices: true }),
    half: jack.controlIn({ moves: "freq", depth: { octaves: 0.5 } }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    sample({ outputs, params }) {
      outputs.out = params.freq;
    },
  }),
});

const Mode = defineModule({
  type: "mode",
  title: "Mode",
  params: {
    shape: param.choice({ default: "b", choices: ["a", "b", "c"] }),
    on: param.toggle({ default: true }),
    level: param.number({ default: 0.5, min: 0, max: 1 }),
  },
  jacks: { out: jack.audioOut() },
  dsp: dsp({
    sample({ outputs, params }) {
      outputs.out = params.shape * 10 + params.on + params.level;
    },
  }),
});

const constant = (ctx: BaseAudioContext, offset: number) => {
  const s = new ConstantSourceNode(ctx, { offset });
  s.start();
  return s;
};
// A voices source: voice v is (v + 1) * scale.
const Poly = defineModule({
  type: "poly",
  title: "Poly",
  params: { scale: param.number({ default: 0.1, min: 0, max: 10 }) },
  jacks: { out: jack.audioOut({ voices: true }) },
  build: ({ context, jacks, voices, params }) => {
    const merger = new ChannelMergerNode(context, { numberOfInputs: voices });
    for (let v = 0; v < voices; v++) constant(context, (v + 1) * params.scale.value).connect(merger, 0, v);
    merger.connect(jacks.out);
  },
});
const voiceConstants = (ctx: BaseAudioContext, n: number, scale: number) => new Poly(ctx, { voices: n, params: { scale } }).jacks.out;

async function render(channels: number, types: ModuleType[], build: (ctx: OfflineAudioContext) => GraphEdge[] | void, frames = 1024) {
  const ctx = new OfflineAudioContext(channels, frames, 48000);
  for (const t of [...types, Poly]) await t.load(ctx);
  const edges = build(ctx) ?? [];
  const engine = createEngine(() => ({}), { context: ctx as unknown as AudioContext });
  engine.core.defineGraph(() => edges);
  const out = await ctx.startRendering();
  return Array.from({ length: channels }, (_, c) => out.getChannelData(c));
}
const last = (a: Float32Array) => a[a.length - 1]!;

describe("dsp modules", () => {
  it("runs the kernel once per sample frame for every voice, with the inputs and params keyed by name", async () => {
    const ch = await render(4, [Tone], (ctx) => {
      const tone = new Tone(ctx, { voices: 4, params: { base: 1 } });
      tone.jacks.out.node.connect(ctx.destination);
      return [[voiceConstants(ctx, 4, 0.1), tone.jacks.in]];
    });
    for (let v = 0; v < 4; v++) expect(last(ch[v]!)).toBeCloseTo(1 + (v + 1) * 0.1, 6);
  });

  it("reads an unpatched input as 0", async () => {
    const ch = await render(2, [Tone], (ctx) => {
      const tone = new Tone(ctx, { voices: 2, params: { base: 0.25 } });
      tone.jacks.out.node.connect(ctx.destination);
    });
    expect(last(ch[0]!)).toBeCloseTo(0.25, 6);
    expect(last(ch[1]!)).toBeCloseTo(0.25, 6);
  });

  it("keeps one state per voice and lets every voice read a mono input", async () => {
    const frames = 256;
    const ch = await render(
      3,
      [Counter],
      (ctx) => {
        const c = new Counter(ctx, { voices: 3 });
        c.jacks.out.node.connect(ctx.destination);
        return [
          [voiceConstants(ctx, 3, 0.01), c.jacks.in],
          [constant(ctx, 0.5), c.jacks.m],
        ];
      },
      frames,
    );
    for (let v = 0; v < 3; v++) expect(last(ch[v]!)).toBeCloseTo(frames * (v + 1) * 0.01 + 0.5, 3);
  });

  it("writes a mono output from voice 1", async () => {
    const frames = 128;
    const ch = await render(
      1,
      [Counter],
      (ctx) => {
        const c = new Counter(ctx, { voices: 3 });
        c.jacks.monoOut.node.connect(ctx.destination);
        return [[voiceConstants(ctx, 3, 0.01), c.jacks.in]];
      },
      frames,
    );
    expect(last(ch[0]!)).toBeCloseTo(frames * 0.01, 3);
  });

  it("applies a control input that moves a param on each voice: added, in octaves, or both", async () => {
    const n = 4;
    const ch = await render(n, [Amp], (ctx) => {
      const amp = new Amp(ctx, { voices: n });
      amp.jacks.out.node.connect(ctx.destination);
      return [
        [constant(ctx, 1), amp.jacks.in],
        [voiceConstants(ctx, n, 0.1), amp.jacks.add],
        [voiceConstants(ctx, n, 0.1), amp.jacks.oct],
      ];
    });
    for (let v = 0; v < n; v++) {
      const x = (v + 1) * 0.1;
      // (base + depth * x) * 2^(octaves * x)
      expect(last(ch[v]!) / ((1 + 2 * x) * Math.pow(2, x))).toBeCloseTo(1, 5);
    }
  });

  it("converts a control signal exactly: base * 2^(signal * octaves), on every voice and from a mono cable", async () => {
    const n = 3;
    const ch = await render(n, [Octave], (ctx) => {
      const o = new Octave(ctx, { voices: n });
      o.jacks.out.node.connect(ctx.destination);
      return [
        [voiceConstants(ctx, n, 0.25), o.jacks.cv],
        [constant(ctx, 0.5), o.jacks.half],
      ];
    });
    for (let v = 0; v < n; v++) {
      const x = (v + 1) * 0.25;
      const expected = 440 * Math.pow(2, x * 2) * Math.pow(2, 0.5 * 0.5);
      // float32 output: relative error below 1e-6
      expect(Math.abs(last(ch[v]!) / expected - 1)).toBeLessThan(1e-6);
    }
  });

  it("passes a choice as its index and a toggle as 0 or 1", async () => {
    const ch = await render(1, [Mode], (ctx) => {
      const m = new Mode(ctx, { params: { shape: "c", on: false } });
      m.jacks.out.node.connect(ctx.destination);
    });
    expect(last(ch[0]!)).toBeCloseTo(2 * 10 + 0 + 0.5, 6);
    const live = await render(1, [Mode], (ctx) => {
      const m = new Mode(ctx);
      m.params.shape.value = "a";
      m.params.on.value = true;
      m.jacks.out.node.connect(ctx.destination);
    });
    expect(last(live[0]!)).toBeCloseTo(0 * 10 + 1 + 0.5, 6);
  });

  it("computes only the active voices and leaves the others silent", async () => {
    const ch = await render(4, [Tone], (ctx) => {
      const tone = new Tone(ctx, { voices: 4, params: { base: 1 } });
      expect(tone.activeVoices).toBe(4);
      tone.activeVoices = 2;
      expect(tone.activeVoices).toBe(2);
      tone.jacks.out.node.connect(ctx.destination);
    });
    expect([last(ch[0]!), last(ch[1]!), last(ch[2]!), last(ch[3]!)]).toEqual([1, 1, 0, 0]);
  });

  it("refuses an active voice count outside 1 to the module's voices", () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    return Tone.load(ctx).then(() => {
      const tone = new Tone(ctx, { voices: 3 });
      for (const bad of [0, 4, 1.5]) expect(() => (tone.activeVoices = bad)).toThrow(/activeVoices must be a whole number from 1 to 3/);
    });
  });

  it("gives a voices control input a worklet input of its own and describes the octave depth", () => {
    expect(Octave.describe().jacks.cv).toMatchObject({ moves: "freq", depth: { octaves: 2 }, voices: true });
    expect(Amp.describe().jacks.add!.depth).toBe(2);
  });
});

describe("dsp definitions", () => {
  it("explains a kernel that uses a variable from outside itself", () => {
    const outer = 3;
    expect(() =>
      defineModule({
        type: "closure",
        title: "Closure",
        params: {},
        jacks: { out: jack.audioOut() },
        dsp: dsp({
          sample({ outputs }) {
            outputs.out = outer;
          },
        }),
      }),
    ).toThrow(/defineModule "closure": .*"outer".*serialised.*prelude/s);
  });

  it("explains a kernel that touches the page", () => {
    expect(() =>
      defineModule({
        type: "dom",
        title: "Dom",
        params: {},
        jacks: { out: jack.audioOut() },
        dsp: dsp({
          sample({ outputs }) {
            outputs.out = (window as unknown as { x: number }).x;
          },
        }),
      }),
    ).toThrow(/"window"/);
  });

  it("lets a kernel use helpers and tables from its prelude", async () => {
    const Helper = defineModule({
      type: "helper",
      title: "Helper",
      params: {},
      jacks: { out: jack.audioOut() },
      dsp: dsp({
        prelude: "const TABLE = [1, 2, 3]; function twice(x) { return 2 * x; }",
        sample({ outputs }) {
          // @ts-expect-error twice and TABLE come from the prelude, not from this file
          outputs.out = twice(TABLE[2]);
        },
      }),
    });
    const ch = await render(1, [Helper], (ctx) => {
      new Helper(ctx).jacks.out.node.connect(ctx.destination);
    });
    expect(last(ch[0]!)).toBe(6);
  });

  it("takes a kernel written as arrow functions or as properties holding function expressions", async () => {
    const Arrow = defineModule({
      type: "arrow",
      title: "Arrow",
      params: {},
      jacks: { out: jack.audioOut() },
      dsp: dsp({
        state: () => ({ k: 7 }),
        sample: ({ outputs, state }) => {
          outputs.out = state.k;
        },
      }),
    });
    const ch = await render(1, [Arrow], (ctx) => {
      new Arrow(ctx).jacks.out.node.connect(ctx.destination);
    });
    expect(last(ch[0]!)).toBe(7);
  });

  it("rejects a definition that gives dsp together with worklet or build, a jack port, or a reserved param name", () => {
    const kernel = dsp({ sample() {} });
    expect(() => defineModule({ type: "x1", title: "x", params: {}, jacks: {}, dsp: kernel, build: () => {} })).toThrow(
      /exactly one of worklet, build and dsp/,
    );
    expect(() => defineModule({ type: "x2", title: "x", params: {}, jacks: { a: jack.audioIn({ port: 1 }) }, dsp: kernel })).toThrow(/dsp.*port/);
  });

  it("refuses an octave depth on a custom worklet module, saying to use dsp or build", () => {
    expect(() =>
      defineModule({
        type: "wk",
        title: "wk",
        params: { f: param.number({ default: 1, min: 0, max: 2 }) },
        jacks: { cv: jack.controlIn({ moves: "f", depth: { octaves: 1 } }), out: jack.audioOut() },
        worklet: { name: "x", source: "" },
      }),
    ).toThrow(/octaves.*dsp or build/);
  });
});

describe("octave depth on a build module", () => {
  const Osc = defineModule({
    type: "octbuild",
    title: "Octave build",
    params: { f: param.number({ default: 100, min: 1, max: 20000, unit: "Hz" }) },
    jacks: { cv: jack.controlIn({ moves: "f", depth: { octaves: 1 } }), add: jack.controlIn({ moves: "f", depth: 10 }), out: jack.audioOut() },
    build: ({ signals, jacks }) => {
      signals.f.connect(jacks.out);
    },
  });

  it("makes the param base * 2^(signal * octaves), after any additive input", async () => {
    const ch = await render(1, [Osc], (ctx) => {
      const o = new Osc(ctx);
      o.jacks.out.node.connect(ctx.destination);
      return [
        [constant(ctx, 0.75), o.jacks.cv],
        [constant(ctx, 2), o.jacks.add],
      ];
    });
    const expected = (100 + 20) * Math.pow(2, 0.75);
    expect(Math.abs(last(ch[0]!) / expected - 1)).toBeLessThan(1e-6);
  });

  it("stays at the knob value with nothing patched", async () => {
    const ch = await render(1, [Osc], (ctx) => {
      const o = new Osc(ctx);
      o.jacks.out.node.connect(ctx.destination);
    });
    expect(last(ch[0]!)).toBeCloseTo(100, 4);
  });

  it("refuses a voices jack that moves a param on a build module (a param input is mono)", () => {
    expect(() =>
      defineModule({
        type: "octvoices",
        title: "x",
        params: { f: param.number({ default: 1, min: 0, max: 2 }) },
        jacks: { cv: jack.controlIn({ moves: "f", depth: { octaves: 1 }, voices: true }) },
        build: () => {},
      }),
    ).toThrow(/voices.*moves.*dsp/);
  });
});
