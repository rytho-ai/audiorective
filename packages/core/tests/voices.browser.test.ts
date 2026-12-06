import { describe, expect, it } from "vitest";
import { cell, createEngine, defineGraph, defineModule, jack, param, type GraphEdge } from "../src";

// A module whose voices output carries (v + 1) * 0.1 on voice v, built from one constant per voice.
const Source = defineModule({
  type: "vsource",
  title: "Voice source",
  params: {},
  jacks: { out: jack.audioOut({ voices: true }), mono: jack.audioOut() },
  build: ({ context, jacks, voices }) => {
    const merger = new ChannelMergerNode(context, { numberOfInputs: voices });
    const consts: ConstantSourceNode[] = [];
    for (let v = 0; v < voices; v++) {
      const c = new ConstantSourceNode(context, { offset: (v + 1) * 0.1 });
      c.start();
      c.connect(merger, 0, v);
      consts.push(c);
    }
    merger.connect(jacks.out);
    const m = new ConstantSourceNode(context, { offset: 0.5 });
    m.start();
    m.connect(jacks.mono);
    return {
      dispose: () => {
        for (const c of [...consts, m]) {
          c.stop();
          c.disconnect();
        }
        merger.disconnect();
      },
    };
  },
});

// A pass-through with a voices input and a voices output, and a mono input and output beside them.
const Pass = defineModule({
  type: "vpass",
  title: "Voice pass",
  params: {},
  jacks: {
    in: jack.audioIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
    monoIn: jack.audioIn(),
    monoOut: jack.audioOut(),
  },
  paths: [{ from: "in", to: "out" }],
  build: ({ jacks }) => {
    jacks.in.connect(jacks.out);
    jacks.monoIn.connect(jacks.monoOut);
  },
});

const constant = (ctx: BaseAudioContext, offset: number) => {
  const s = new ConstantSourceNode(ctx, { offset });
  s.start();
  return s;
};

/** Renders `channels` channels of whatever `build` wires to the context's destination; channel v is voice v. */
async function render(channels: number, build: (ctx: OfflineAudioContext) => GraphEdge[] | void): Promise<Float32Array[]> {
  const ctx = new OfflineAudioContext(channels, 1024, 48000);
  const edges = build(ctx) ?? [];
  const engine = createEngine(() => ({}), { context: ctx as unknown as AudioContext });
  engine.core.defineGraph(() => edges);
  const out = await ctx.startRendering();
  return Array.from({ length: channels }, (_, c) => out.getChannelData(c));
}
const last = (a: Float32Array) => a[a.length - 1]!;

describe("voices on jacks", () => {
  it("a module has a voices count, 1 by default, and a voices jack says so in its description", () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    expect(new Source(ctx).voices).toBe(1);
    expect(new Source(ctx, { voices: 4 }).voices).toBe(4);
    expect(Source.describe().jacks.out!.voices).toBe(true);
    expect(Source.describe().jacks.mono!.voices).toBeUndefined();
    expect(new Source(ctx, { voices: 4 }).jacks.out.voices).toBe(true);
    expect(new Source(ctx).jacks.mono.voices).toBe(false);
  });

  it("refuses a voices count that is not a whole number from 1 to 16", () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    for (const bad of [0, 1.5, 17, -2, NaN]) expect(() => new Source(ctx, { voices: bad })).toThrow(/voices must be a whole number from 1 to 16/);
  });

  it("carries one channel per voice from a voices output to a voices input", async () => {
    const ch = await render(4, (ctx) => {
      const src = new Source(ctx, { voices: 4 });
      const pass = new Pass(ctx, { voices: 4 });
      pass.jacks.out.node.connect(ctx.destination);
      return [[src.jacks.out, pass.jacks.in]];
    });
    for (let v = 0; v < 4; v++) expect(last(ch[v]!)).toBeCloseTo((v + 1) * 0.1, 6);
  });

  it("copies a mono output to every voice of a voices input", async () => {
    const ch = await render(5, (ctx) => {
      const pass = new Pass(ctx, { voices: 5 });
      pass.jacks.out.node.connect(ctx.destination);
      return [[constant(ctx, 0.5), pass.jacks.in]];
    });
    for (let v = 0; v < 5; v++) expect(last(ch[v]!)).toBeCloseTo(0.5, 6);
  });

  it("copies a mono jack of another module to every voice too", async () => {
    const ch = await render(3, (ctx) => {
      const src = new Source(ctx, { voices: 3 });
      const pass = new Pass(ctx, { voices: 3 });
      pass.jacks.out.node.connect(ctx.destination);
      return [[src.jacks.mono, pass.jacks.in]];
    });
    for (let v = 0; v < 3; v++) expect(last(ch[v]!)).toBeCloseTo(0.5, 6);
  });

  it("a mono cable and a voices cable on one jack both reach every voice, for any voice count", async () => {
    for (const n of [2, 3, 5, 7, 8, 16]) {
      const ch = await render(n, (ctx) => {
        const src = new Source(ctx, { voices: n });
        const pass = new Pass(ctx, { voices: n });
        pass.jacks.out.node.connect(ctx.destination);
        return [
          [src.jacks.out, pass.jacks.in],
          [constant(ctx, 0.5), pass.jacks.in],
        ];
      });
      for (let v = 0; v < n; v++) expect(last(ch[v]!)).toBeCloseTo(0.5 + (v + 1) * 0.1, 6);
    }
  });

  it("a voices jack of a module with one voice takes a mono cable on its only channel", async () => {
    const ch = await render(1, (ctx) => {
      const pass = new Pass(ctx);
      pass.jacks.out.node.connect(ctx.destination);
      return [[constant(ctx, 0.25), pass.jacks.in]];
    });
    expect(last(ch[0]!)).toBeCloseTo(0.25, 6);
  });

  it("drops the voices a smaller receiver lacks and leaves the extra voices of a larger one silent", async () => {
    const small = await render(2, (ctx) => {
      const src = new Source(ctx, { voices: 4 });
      const pass = new Pass(ctx, { voices: 2 });
      pass.jacks.out.node.connect(ctx.destination);
      return [[src.jacks.out, pass.jacks.in]];
    });
    expect([last(small[0]!), last(small[1]!)]).toEqual([expect.closeTo(0.1, 6), expect.closeTo(0.2, 6)]);
    const large = await render(4, (ctx) => {
      const src = new Source(ctx, { voices: 2 });
      const pass = new Pass(ctx, { voices: 4 });
      pass.jacks.out.node.connect(ctx.destination);
      return [[src.jacks.out, pass.jacks.in]];
    });
    expect(large.map(last)).toEqual([expect.closeTo(0.1, 6), expect.closeTo(0.2, 6), 0, 0]);
  });

  it("disconnects a mono cable that is removed: its copy leaves every voice", async () => {
    const ctx = new OfflineAudioContext(3, 4096, 48000);
    const pass = new Pass(ctx, { voices: 3 });
    pass.jacks.out.node.connect(ctx.destination);
    const src = constant(ctx, 0.5);
    const on = cell(true);
    const engine = createEngine(() => ({}), { context: ctx as unknown as AudioContext });
    engine.core.defineGraph(() => (on.value ? [[src, pass.jacks.in]] : []));
    on.value = false;
    const out = await ctx.startRendering();
    for (let v = 0; v < 3; v++) expect(Math.abs(last(out.getChannelData(v)))).toBe(0);
  });
});

// A module that folds its voices input into one mono output with the library's own sum.
const Fold = defineModule({
  type: "vfold",
  title: "Fold",
  params: {},
  jacks: { in: jack.audioIn({ voices: true }), out: jack.audioOut() },
  build: ({ jacks, sum }) => {
    sum(jacks.in).connect(jacks.out);
  },
});

describe("folding voices inside a build module", () => {
  it("sums every voice of a voices input exactly, for every voice count from 1 to 16", async () => {
    for (let n = 1; n <= 16; n++) {
      const ch = await render(1, (ctx) => {
        const src = new Source(ctx, { voices: n });
        const fold = new Fold(ctx, { voices: n });
        fold.jacks.out.node.connect(ctx.destination);
        return [[src.jacks.out, fold.jacks.in]];
      });
      expect(last(ch[0]!)).toBeCloseTo((0.1 * n * (n + 1)) / 2, 5);
    }
  });

  it("adds a mono cable to every voice before the sum", async () => {
    const ch = await render(1, (ctx) => {
      const src = new Source(ctx, { voices: 3 });
      const fold = new Fold(ctx, { voices: 3 });
      fold.jacks.out.node.connect(ctx.destination);
      return [
        [src.jacks.out, fold.jacks.in],
        [constant(ctx, 1), fold.jacks.in],
      ];
    });
    expect(last(ch[0]!)).toBeCloseTo(0.1 + 0.2 + 0.3 + 3, 5);
  });
});

// A folding input: a mono cable lands on voice 1 only, so the module can sum its voices without counting the copies.
const Folder = defineModule({
  type: "vfolder",
  title: "Folder",
  params: {},
  jacks: { in: jack.audioIn({ voices: true, copy: false }), out: jack.audioOut() },
  build: ({ jacks, sum }) => {
    sum(jacks.in).connect(jacks.out);
  },
});

describe("a voices input with copy: false", () => {
  it("takes a mono cable on voice 1 only and a voices cable on every voice, so the sum is each cable once", async () => {
    const mono = await render(1, (ctx) => {
      const f = new Folder(ctx, { voices: 8 });
      f.jacks.out.node.connect(ctx.destination);
      return [[constant(ctx, 0.5), f.jacks.in]];
    });
    expect(last(mono[0]!)).toBeCloseTo(0.5, 6);
    const both = await render(1, (ctx) => {
      const f = new Folder(ctx, { voices: 4 });
      f.jacks.out.node.connect(ctx.destination);
      return [
        [new Source(ctx, { voices: 4 }).jacks.out, f.jacks.in],
        [constant(ctx, 0.5), f.jacks.in],
      ];
    });
    expect(last(both[0]!)).toBeCloseTo(0.1 + 0.2 + 0.3 + 0.4 + 0.5, 6);
  });

  it("is described, and has no spread entry", () => {
    expect(Folder.describe().jacks.in).toMatchObject({ voices: true, copy: false });
    const ctx = new OfflineAudioContext(1, 128, 48000);
    expect(new Folder(ctx, { voices: 4 }).jacks.in.spread).toBeUndefined();
  });

  it("rejects copy on a jack that is not a voices input", () => {
    expect(() => defineModule({ type: "badcopy", title: "x", params: {}, jacks: { a: jack.audioIn({ copy: false }) }, build: () => {} })).toThrow(
      /jack "a" has copy but is not a voices input/,
    );
  });
});

describe("sumVoices", () => {
  it("returns a mono node with the exact sum of the voices of any voices jack, owned by the module", async () => {
    const ch = await render(1, (ctx) => {
      const src = new Source(ctx, { voices: 5 });
      const pass = new Pass(ctx, { voices: 5 });
      pass.sumVoices(pass.jacks.out).connect(ctx.destination);
      pass.sumVoices(pass.jacks.in); // a second sum of another jack is fine
      return [[src.jacks.out, pass.jacks.in]];
    });
    expect(last(ch[0]!)).toBeCloseTo(0.1 * 15, 5);
  });

  it("refuses a jack that carries no voices", () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    const pass = new Pass(ctx, { voices: 2 });
    expect(() => pass.sumVoices(pass.jacks.monoOut)).toThrow(/sumVoices: jack "monoOut" does not carry voices/);
  });
});

describe("the voices edge rule", () => {
  it("refuses a voices output into a mono input, saying to fold the voices down first", () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    const src = new Source(ctx, { id: "keys", voices: 4 });
    const pass = new Pass(ctx, { id: "amp", voices: 4 });
    const engine = createEngine(() => ({}), { context: ctx as unknown as AudioContext });
    const handle = engine.core.defineGraph(() => []);
    const verdict = handle.check([src.jacks.out, pass.jacks.monoIn]);
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.reason).toBe("voices");
    expect(verdict.message).toContain("keys.out");
    expect(verdict.message).toContain("amp.monoIn");
    expect(verdict.message).toMatch(/fold the voices down first/);
  });

  it("lists the refused edge on the graph and does not connect it", async () => {
    const ctx = new OfflineAudioContext(1, 1024, 48000);
    const src = new Source(ctx, { voices: 4 });
    const pass = new Pass(ctx, { voices: 4 });
    pass.jacks.monoOut.node.connect(ctx.destination);
    const engine = createEngine(() => ({}), { context: ctx as unknown as AudioContext });
    const handle = engine.core.defineGraph(() => [[src.jacks.out, pass.jacks.monoIn]]);
    expect(handle.refused.value.map((r) => r.reason)).toEqual(["voices"]);
    expect(handle.refused.value[0]!.message).toMatch(/fold the voices down first/);
    const out = await ctx.startRendering();
    expect(Math.abs(last(out.getChannelData(0)))).toBe(0);
  });

  it("also refuses a voices output into a plain node, a processor input and an AudioParam", () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    const src = new Source(ctx, { voices: 2 });
    const gain = new GainNode(ctx);
    const engine = createEngine(() => ({}), { context: ctx as unknown as AudioContext });
    const handle = engine.core.defineGraph(() => []);
    for (const sink of [gain, gain.gain, ctx.destination]) {
      const v = handle.check([src.jacks.out, sink]);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.reason).toBe("voices");
    }
  });

  it("accepts a mono output into a voices input, a voices output into a voices input, and mono into mono", () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    const src = new Source(ctx, { voices: 2 });
    const pass = new Pass(ctx, { voices: 2 });
    const engine = createEngine(() => ({}), { context: ctx as unknown as AudioContext });
    const handle = engine.core.defineGraph(() => []);
    expect(handle.check([src.jacks.mono, pass.jacks.in]).ok).toBe(true);
    expect(handle.check([src.jacks.out, pass.jacks.in]).ok).toBe(true);
    expect(handle.check([src.jacks.mono, pass.jacks.monoIn]).ok).toBe(true);
  });

  it("treats a module used as an endpoint by its first output and first input jack", () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    const src = new Source(ctx, { voices: 2 });
    const gain = new GainNode(ctx);
    const handle = defineGraph(() => [], { context: ctx });
    const v = handle.check([src, gain]);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toBe("voices");
  });
});

describe("voices in a definition", () => {
  it("rejects a control input that moves a param on a voices jack of a build module", () => {
    expect(() =>
      defineModule({
        type: "bad-moves",
        title: "Bad",
        params: { level: param.number({ default: 0, min: 0, max: 1 }) },
        jacks: { cv: jack.controlIn({ moves: "level", voices: true }), out: jack.audioOut() },
        build: () => {},
      }),
    ).toThrow(/voices.*moves.*dsp/);
  });
});
