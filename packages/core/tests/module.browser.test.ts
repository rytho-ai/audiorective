import { describe, expect, it } from "vitest";
import { createCatalog, createEngine, defineGraph, defineModule, jack, Module, param, type ModuleOf } from "../src";

// A worklet with two audio inputs, one output and two AudioParams.
//   out = a * level + b + cutoff            (cutoff is added so a signal moved into it is audible)
// A message { reset: true } sets `resets`, reported on the next message back.
const SOURCE = `
class Mixer extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "level", defaultValue: 1, automationRate: "a-rate" },
      { name: "cutoff", defaultValue: 0, automationRate: "a-rate" },
    ];
  }
  constructor() {
    super();
    this.resets = 0;
    this.port.onmessage = (e) => { if (e.data && e.data.reset) { this.resets++; this.port.postMessage({ resets: this.resets }); } };
  }
  process(inputs, outputs, params) {
    const a = inputs[0] && inputs[0][0], b = inputs[1] && inputs[1][0], out = outputs[0][0];
    const level = params.level, cutoff = params.cutoff;
    for (let i = 0; i < out.length; i++) {
      out[i] = (a ? a[i] : 0) * (level.length > 1 ? level[i] : level[0]) + (b ? b[i] : 0) + (cutoff.length > 1 ? cutoff[i] : cutoff[0]);
    }
    return true;
  }
}
registerProcessor("test-mixer", Mixer);
`;

const Mixer = defineModule({
  type: "mixer",
  title: "Mixer",
  description: "Adds two inputs.",
  params: {
    level: param.number({ default: 1, min: 0, max: 2, label: "Level" }),
    mode: param.choice({ default: "add", choices: ["add", "sub"] }),
    mute: param.toggle({ default: false }),
  },
  jacks: {
    a: jack.audioIn({ label: "A", description: "First input" }),
    b: jack.audioIn({ label: "B" }),
    out: jack.audioOut({ label: "Out" }),
  },
  worklet: { name: "test-mixer", source: SOURCE },
});
// the same worklet with a control input that moves its "cutoff" param
const MixerWithCutoff = defineModule({
  type: "mixer2",
  title: "Mixer 2",
  params: { level: param.number({ default: 1, min: 0, max: 2 }), cutoff: param.number({ default: 0, min: 0, max: 1000, unit: "Hz" }) },
  jacks: {
    a: jack.audioIn(),
    b: jack.audioIn(),
    cut: jack.controlIn({ moves: "cutoff", depth: 10 }),
    half: jack.controlIn({ moves: "cutoff" }),
    out: jack.audioOut(),
  },
  worklet: { name: "test-mixer", source: SOURCE },
});

async function render(frames: number, build: (ctx: OfflineAudioContext) => void): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, frames, 48000);
  await Mixer.load(ctx);
  await MixerWithCutoff.load(ctx);
  build(ctx);
  return (await ctx.startRendering()).getChannelData(0);
}
const constant = (ctx: BaseAudioContext, offset: number) => {
  const s = new ConstantSourceNode(ctx, { offset });
  s.start();
  return s;
};

describe("defineModule", () => {
  it("returns a class with static type, title and a plain-JSON describe() that needs no instance", () => {
    expect(Mixer.type).toBe("mixer");
    expect(Mixer.title).toBe("Mixer");
    const d = Mixer.describe();
    expect(JSON.parse(JSON.stringify(d))).toEqual(d);
    expect(d.description).toBe("Adds two inputs.");
    expect(d.params.level).toMatchObject({ kind: "number", label: "Level", default: 1, min: 0, max: 2 });
    expect(d.params.mode).toMatchObject({ kind: "choice", default: "add", choices: ["add", "sub"] });
    expect(d.params.mute).toMatchObject({ kind: "toggle", default: false });
    expect(d.jacks.a).toMatchObject({ label: "A", description: "First input", direction: "in", signal: "audio" });
    expect(MixerWithCutoff.describe().jacks.cut).toMatchObject({ direction: "in", signal: "control", moves: "cutoff", depth: 10 });
    expect(d.jacks.out).toMatchObject({ direction: "out", signal: "audio" });
  });

  it("describes the default paths: every input reaches every output, delay-free", () => {
    expect(Mixer.describe().paths).toEqual([
      { from: "a", to: "out", delays: false },
      { from: "b", to: "out", delays: false },
    ]);
  });

  it("describes declared paths with their delay flag", () => {
    const Echo = defineModule({
      type: "echoish",
      title: "Echoish",
      params: {},
      jacks: { in: jack.audioIn(), time: jack.controlIn(), out: jack.audioOut() },
      paths: [{ from: "in", to: "out", delays: true }],
      build: ({ jacks }) => {
        jacks.in.connect(jacks.out);
      },
    });
    expect(Echo.describe().paths).toEqual([{ from: "in", to: "out", delays: true }]);
  });

  it("gives a log param without depth a default of half its range and says so in describe()", () => {
    const Filter = defineModule({
      type: "filt",
      title: "Filt",
      params: { cutoff: param.number({ default: 1000, min: 20, max: 20020, scale: "log", unit: "Hz" }) },
      jacks: { cv: jack.controlIn({ moves: "cutoff" }), out: jack.audioOut() },
      build: () => {},
    });
    expect(Filter.describe().jacks.cv!.depth).toBe(10000);
  });

  it("refuses to construct a worklet module before load(), then constructs synchronously after it", async () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    expect(() => new Mixer(ctx)).toThrow(/Module "mixer" is not loaded for this context.*load\(context\)/s);
    await Mixer.load(ctx);
    await Mixer.load(ctx); // idempotent
    const m = new Mixer(ctx);
    expect(m.type).toBe("mixer");
    m.dispose();
  });

  it("constructs a build module without load()", () => {
    const Pass = defineModule({
      type: "pass",
      title: "Pass",
      params: {},
      jacks: { in: jack.audioIn(), out: jack.audioOut() },
      build: ({ jacks }) => {
        jacks.in.connect(jacks.out);
      },
    });
    const ctx = new OfflineAudioContext(1, 128, 48000);
    const m = new Pass(ctx);
    m.dispose();
  });

  it("makes every jack a GainNode the module owns, found by name or by the typed record", async () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    await Mixer.load(ctx);
    const m = new Mixer(ctx, { id: "mix1" });
    expect(m.id).toBe("mix1");
    expect(m.title).toBe("Mixer");
    for (const j of Object.values(m.jacks)) expect(j.node).toBeInstanceOf(GainNode);
    expect(m.jacks.out.node).not.toBe(m.jacks.a.node);
    expect(m.jack("a")).toBe(m.jacks.a);
    expect(m.jack("nope")).toBeUndefined();
    expect(m.jacks.a.owner).toBe(m);
    expect(m.jacks.a.direction).toBe("in");
    expect(m.jacks.out.direction).toBe("out");
    expect(m.input).toBe(m.jacks.a.node);
    expect(m.output).toBe(m.jacks.out.node);
    m.dispose();
  });

  it("routes jacks to the worklet by declaration order and scales a moves jack into its AudioParam", async () => {
    // a * level + b + cutoff, where cutoff is moved by `cut` with depth 10
    const data = await render(2048, (ctx) => {
      const m = new MixerWithCutoff(ctx);
      constant(ctx, 0.5).connect(m.jacks.a.node);
      constant(ctx, 0.25).connect(m.jacks.b.node);
      constant(ctx, 0.1).connect(m.jacks.cut.node);
      m.jacks.out.node.connect(ctx.destination);
      m.params.level.value = 2;
    });
    expect(data[1500]).toBeCloseTo(0.5 * 2 + 0.25 + 0.1 * 10, 5);
  });

  it("binds number params to the worklet AudioParam of the same name and accepts initial values", async () => {
    const data = await render(2048, (ctx) => {
      const m = new MixerWithCutoff(ctx, { params: { level: 0.5, cutoff: 3 } });
      constant(ctx, 1).connect(m.jacks.a.node);
      m.jacks.out.node.connect(ctx.destination);
      expect(m.params.level.value).toBe(0.5);
    });
    expect(data[1500]).toBeCloseTo(0.5 + 3, 5);
  });

  it("uses half the range as the default depth of a moves jack", async () => {
    const data = await render(2048, (ctx) => {
      const m = new MixerWithCutoff(ctx);
      constant(ctx, 1).connect(m.jacks.half.node);
      m.jacks.out.node.connect(ctx.destination);
    });
    expect(data[1500]).toBeCloseTo(500, 3);
  });

  it("keeps choice and toggle params as plain params and throws on a bad initial value", async () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    await Mixer.load(ctx);
    const m = new Mixer(ctx);
    expect(m.params.mode.value).toBe("add");
    m.params.mode.value = "sub";
    expect(m.params.mute.value).toBe(false);
    m.dispose();
    expect(() => new Mixer(ctx, { params: { level: 5 } })).toThrow(/Module "mixer": param "level": 5 is outside 0 to 2/);
    expect(() => new Mixer(ctx, { params: { nope: 1 } as never })).toThrow(/Module "mixer" has no param "nope"; it has: level, mode, mute/);
  });

  it("describe() on an instance carries the current values and the id", async () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    await Mixer.load(ctx);
    const m = new Mixer(ctx, { id: "m1", params: { level: 1.5, mode: "sub" } });
    const d = m.describe();
    expect(d.id).toBe("m1");
    expect(d.type).toBe("mixer");
    expect(d.params.level!.value).toBe(1.5);
    expect(d.params.mode!.value).toBe("sub");
    expect(JSON.parse(JSON.stringify(d))).toEqual(d);
    m.dispose();
  });

  it("iterates params and jacks of a module typed only as Module, without casts", async () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    await Mixer.load(ctx);
    const typed = new Mixer(ctx);
    const generic: Module = typed;
    const names: string[] = [];
    for (const [name, p] of Object.entries(generic.params)) names.push(`${name}=${p.value}`);
    for (const [name, j] of Object.entries(generic.jacks)) names.push(`${name}:${j.direction}`);
    expect(names).toContain("level=1");
    expect(names).toContain("out:out");
    const same: ModuleOf<typeof Mixer> = typed;
    expect(same.params.level.value).toBe(1);
    typed.dispose();
  });

  it("reset() tells a worklet module's processor", async () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    await Mixer.load(ctx);
    const m = new Mixer(ctx);
    const node = m.worklet;
    expect(node).toBeDefined();
    const reply = new Promise<number>((resolve) => {
      node!.port.onmessage = (e) => resolve(e.data.resets);
    });
    m.reset();
    ctx.startRendering();
    expect(await reply).toBe(1);
    m.dispose();
  });

  it("lets a subclass create a worklet the module owns and closes", async () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    await Mixer.load(ctx);
    class WithTap extends Mixer {
      readonly tap: AudioWorkletNode;
      constructor(context: BaseAudioContext) {
        super(context);
        this.tap = this.createWorklet("test-mixer");
        this.tap.port.onmessage = () => {};
      }
    }
    const m = new WithTap(ctx);
    const subclass: ModuleOf<typeof WithTap> = m; // a subclass keeps its own type
    expect(subclass.tap).toBe(m.tap);
    expect(m.tap.port.onmessage).not.toBeNull();
    m.dispose();
    expect(m.tap.port.onmessage).toBeNull();
  });

  it("tells the build function the instance's id", () => {
    const seen: (string | undefined)[] = [];
    const T = defineModule({ type: "ids", title: "Ids", params: {}, jacks: { out: jack.audioOut() }, build: ({ id }) => void seen.push(id) });
    const ctx = new OfflineAudioContext(1, 128, 48000);
    new T(ctx, { id: "x1" }).dispose();
    new T(ctx).dispose();
    expect(seen).toEqual(["x1", undefined]);
  });

  it("runs the build module's reset hook and disposer", () => {
    const calls: string[] = [];
    const T = defineModule({
      type: "hooks",
      title: "Hooks",
      params: {},
      jacks: { out: jack.audioOut() },
      build: () => ({ reset: () => calls.push("reset"), dispose: () => calls.push("dispose") }),
    });
    const m = new T(new OfflineAudioContext(1, 128, 48000));
    m.reset();
    m.dispose();
    m.dispose();
    expect(calls).toEqual(["reset", "dispose"]);
  });

  it("feeds a native module's moves jack into its param's AudioParam, summed with the knob", async () => {
    const Gain = defineModule({
      type: "gainish",
      title: "Gainish",
      params: { level: param.number({ default: 0.25, min: 0, max: 1 }) },
      jacks: { in: jack.audioIn(), cv: jack.controlIn({ moves: "level", depth: 0.5 }), out: jack.audioOut() },
      build: ({ context, signals, jacks }) => {
        const g = new GainNode(context, { gain: 0 });
        signals.level.connect(g.gain);
        jacks.in.connect(g).connect(jacks.out);
      },
    });
    const ctx = new OfflineAudioContext(1, 2048, 48000);
    const m = new Gain(ctx);
    constant(ctx, 1).connect(m.jacks.in.node);
    constant(ctx, 1).connect(m.jacks.cv.node);
    m.jacks.out.node.connect(ctx.destination);
    const data = (await ctx.startRendering()).getChannelData(0);
    expect(data[1500]).toBeCloseTo(0.25 + 0.5, 5);
  });

  it("is a graph endpoint through its jacks", async () => {
    const data = await render(2048, (ctx) => {
      const m = new Mixer(ctx);
      const src = constant(ctx, 0.5);
      defineGraph(
        () => [
          [src, m.jacks.a],
          [m.jacks.out, ctx.destination],
        ],
        { context: ctx },
      );
    });
    expect(data[1500]).toBeCloseTo(0.5, 5);
  });

  it("registers with and leaves an engine like any processor", async () => {
    const ctx = new OfflineAudioContext(1, 128, 48000);
    await Mixer.load(ctx);
    const engine = createEngine(() => ({}), { context: ctx as unknown as AudioContext }).core;
    const m = engine.register(new Mixer(ctx));
    expect(engine.resources().processors).toBe(1);
    m.dispose();
    expect(engine.resources().processors).toBe(0);
    engine.dispose();
  });
});

describe("defineModule validation", () => {
  const base = { type: "bad", title: "Bad", params: { a: param.number({ default: 0, min: 0, max: 1 }) } };
  const ok = { jacks: { out: jack.audioOut() }, build: () => {} };

  it("needs exactly one of worklet and build", () => {
    expect(() => defineModule({ ...base, jacks: { out: jack.audioOut() } } as never)).toThrow(
      /defineModule "bad": give exactly one of worklet, build and dsp/,
    );
    expect(() => defineModule({ ...base, ...ok, worklet: { name: "x", source: "" } } as never)).toThrow(
      /defineModule "bad": give exactly one of worklet, build and dsp/,
    );
  });

  it("refuses port together with moves", () => {
    expect(() => defineModule({ ...base, jacks: { cv: jack.controlIn({ moves: "a", port: 1 }), out: jack.audioOut() }, build: () => {} })).toThrow(
      /defineModule "bad": jack "cv" has both port and moves/,
    );
  });

  it("refuses moves that names no number param", () => {
    expect(() => defineModule({ ...base, jacks: { cv: jack.controlIn({ moves: "zzz" }), out: jack.audioOut() }, build: () => {} })).toThrow(
      /defineModule "bad": jack "cv" moves "zzz", which is not a number param; number params: a/,
    );
    expect(() =>
      defineModule({
        type: "bad",
        title: "Bad",
        params: { m: param.choice({ default: "x", choices: ["x", "y"] }) },
        jacks: { cv: jack.controlIn({ moves: "m" }), out: jack.audioOut() },
        build: () => {},
      }),
    ).toThrow(/jack "cv" moves "m", which is not a number param/);
  });

  it("refuses a depth that is not a finite number or an { octaves } with a finite number", () => {
    for (const depth of [Number.NaN, { octaves: Number.NaN }, { octaves: "1" }, "2"]) {
      expect(() =>
        defineModule({
          ...base,
          jacks: { cv: jack.controlIn({ moves: "a", depth: depth as never }), out: jack.audioOut() },
          build: () => {},
        }),
      ).toThrow(/defineModule "bad": jack "cv" depth must be a finite number in the param's unit, or \{ octaves: number \}/);
    }
  });

  it("refuses paths that name unknown jacks or run the wrong way", () => {
    expect(() =>
      defineModule({ ...base, jacks: { in: jack.audioIn(), out: jack.audioOut() }, paths: [{ from: "in", to: "nope" }], build: () => {} } as never),
    ).toThrow(/defineModule "bad": path in -> nope: "nope" is not an output jack/);
    expect(() =>
      defineModule({ ...base, jacks: { in: jack.audioIn(), out: jack.audioOut() }, paths: [{ from: "out", to: "out" }], build: () => {} } as never),
    ).toThrow(/defineModule "bad": path out -> out: "out" is not an input jack/);
  });

  it("refuses two jacks on one worklet port", () => {
    expect(() =>
      defineModule({
        ...base,
        jacks: { a: jack.audioIn({ port: 0 }), b: jack.audioIn({ port: 0 }), out: jack.audioOut() },
        worklet: { name: "x", source: "" },
      }),
    ).toThrow(/defineModule "bad": jacks "a" and "b" both use input port 0/);
  });

  it("names a worklet AudioParam that is missing", async () => {
    const T = defineModule({
      type: "missing",
      title: "Missing",
      params: { nothere: param.number({ default: 0, min: 0, max: 1 }) },
      jacks: { out: jack.audioOut() },
      worklet: { name: "test-mixer", source: SOURCE },
    });
    const ctx = new OfflineAudioContext(1, 128, 48000);
    await T.load(ctx);
    expect(() => new T(ctx)).toThrow(/Module "missing": worklet "test-mixer" has no AudioParam "nothere"/);
  });
});

describe("createCatalog", () => {
  it("gets a type by name, describes all and loads all", async () => {
    const catalog = createCatalog([Mixer, MixerWithCutoff]);
    expect(catalog.types).toEqual([Mixer, MixerWithCutoff]);
    expect(catalog.get("mixer")).toBe(Mixer);
    expect(catalog.get("zzz")).toBeUndefined();
    expect(catalog.describe().map((d) => d.type)).toEqual(["mixer", "mixer2"]);
    const ctx = new OfflineAudioContext(1, 128, 48000);
    await catalog.load(ctx);
    new Mixer(ctx).dispose();
    new MixerWithCutoff(ctx).dispose();
  });

  it("refuses two types with one name", () => {
    expect(() => createCatalog([Mixer, Mixer])).toThrow(/createCatalog: two module types are named "mixer"/);
  });
});
