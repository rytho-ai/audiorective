import { afterEach, describe, expect, it } from "vitest";
import { AudioEngine, cell, defineModule, dsp, jack, param, type GraphEdge, type Module } from "../src";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const contexts: AudioContext[] = [];
afterEach(async () => {
  for (const c of contexts.splice(0)) if (c.state !== "closed") await c.close();
});
const live = () => {
  const ctx = new AudioContext();
  contexts.push(ctx);
  return ctx;
};
/** A browser only runs a worklet whose output reaches the destination. */
const pulled = <M extends Module>(m: M): M => {
  const mute = new GainNode(m.context, { gain: 0 });
  m.output!.connect(mute).connect(m.context.destination);
  return m;
};
const constant = (ctx: BaseAudioContext, offset: number) => {
  const s = new ConstantSourceNode(ctx, { offset });
  s.start();
  return s;
};
/** Resolves when `ok(module.state.value)` holds. */
function until(m: Module, ok: (s: Readonly<Record<string, unknown>>) => boolean, ms = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ok(m.state.value)) return resolve();
    const stop = m.state.subscribe((s) => {
      if (ok(s)) {
        stop();
        clearTimeout(timer);
        resolve();
      }
    });
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`state never matched; last ${JSON.stringify(m.state.value)}`));
    }, ms);
  });
}

// Reports which of its inputs have a cable, and counts samples.
const Probe = defineModule({
  type: "ctx-probe",
  title: "Probe",
  params: {},
  jacks: { clock: jack.controlIn(), poly: jack.controlIn({ voices: true }), out: jack.controlOut() },
  dsp: dsp({
    sample({ connected, voice, report }) {
      if (voice === 0) report({ clock: connected.clock, poly: connected.poly });
    },
  }),
});

// A sequencer in miniature: its own clock unless something is patched to `clock`, reports its step.
const Seq = defineModule({
  type: "ctx-seq",
  title: "Seq",
  params: { rate: param.number({ default: 1000, min: 1, max: 20000 }) },
  jacks: { clock: jack.controlIn(), cv: jack.controlOut() },
  dsp: dsp({
    state: () => ({ phase: 0, last: 0, step: 0 }),
    sample({ inputs, outputs, params, state, sampleRate, connected, report }) {
      let edge = false;
      if (connected.clock) {
        edge = inputs.clock > 0.5 && state.last <= 0.5;
        state.last = inputs.clock;
      } else {
        state.phase += params.rate / sampleRate;
        if (state.phase >= 1) {
          state.phase -= 1;
          edge = true;
        }
      }
      if (edge) {
        state.step = (state.step + 1) % 8;
        report({ step: state.step, clocked: connected.clock });
      }
      outputs.cv = state.step;
    },
  }),
});

describe("dsp kernels know their inputs and report state", () => {
  it("tells a kernel which input jacks have a cable, a mono cable on a voices jack included", async () => {
    const ctx = live();
    await Probe.load(ctx);
    const engine = new AudioEngine(ctx);
    const probe = pulled(new Probe(ctx, { voices: 3 }));
    const edges = cell<GraphEdge[]>([]);
    engine.defineGraph(() => edges.value);
    await ctx.resume();
    await until(probe, (s) => s.clock === false && s.poly === false);
    const src = constant(ctx, 1);
    edges.value = [[src, probe.jacks.clock]];
    await until(probe, (s) => s.clock === true && s.poly === false);
    expect(probe.jacks.clock.connected.value).toBe(true);
    expect(probe.jacks.poly.connected.value).toBe(false);
    edges.value = [
      [src, probe.jacks.clock],
      [src, probe.jacks.poly],
    ];
    await until(probe, (s) => s.clock === true && s.poly === true);
    edges.value = [[src, probe.jacks.poly]];
    await until(probe, (s) => s.clock === false && s.poly === true);
    edges.value = [];
    await until(probe, (s) => s.clock === false && s.poly === false);
    expect(probe.jacks.poly.connected.value).toBe(false);
    engine.dispose();
  });

  it("counts a jack as connected while any of its cables stays", async () => {
    const ctx = live();
    await Probe.load(ctx);
    const engine = new AudioEngine(ctx);
    const probe = pulled(new Probe(ctx));
    const a = constant(ctx, 1);
    const b = constant(ctx, 1);
    const edges = cell<GraphEdge[]>([
      [a, probe.jacks.clock],
      [b, probe.jacks.clock],
    ]);
    engine.defineGraph(() => edges.value);
    await until(probe, (s) => s.clock === true);
    edges.value = [[a, probe.jacks.clock]];
    await wait(100);
    expect(probe.jacks.clock.connected.value).toBe(true);
    expect(probe.state.value.clock).toBe(true);
    engine.dispose();
  });

  it("lets a sequencer run on its own clock until something clocks it, and report its step", async () => {
    const ctx = live();
    await Seq.load(ctx);
    const engine = new AudioEngine(ctx);
    const seq = pulled(new Seq(ctx));
    const edges = cell<GraphEdge[]>([]);
    engine.defineGraph(() => edges.value);
    await ctx.resume();
    await until(seq, (s) => typeof s.step === "number" && s.clocked === false);
    const steps = new Set<unknown>();
    const stop = seq.state.subscribe((s) => steps.add(s.step));
    await wait(400);
    stop();
    expect(steps.size).toBeGreaterThan(2); // it ran by itself
    // patch a clock that never rises: the step must stop moving
    edges.value = [[constant(ctx, 0), seq.jacks.clock]];
    await wait(300); // the cable's news and the last free-running step have arrived
    const frozen = seq.state.value.step;
    await wait(300);
    expect(seq.state.value.step).toBe(frozen);
    engine.dispose();
  });

  it("posts at most reportRate times a second, and nothing while the values stay equal", async () => {
    const ctx = live();
    const Counter = defineModule({
      type: "ctx-counter",
      title: "Counter",
      params: {},
      jacks: { out: jack.controlOut() },
      dsp: dsp({
        state: () => ({ n: 0 }),
        reportRate: 10,
        sample({ state, report, voice }) {
          state.n++;
          if (voice === 0) report({ fast: state.n, constant: 7 });
        },
      }),
    });
    await Counter.load(ctx);
    const engine = new AudioEngine(ctx);
    const m = pulled(new Counter(ctx));
    let posts = 0;
    m.state.subscribe(() => posts++);
    await ctx.resume();
    await wait(1100);
    expect(posts).toBeGreaterThan(3);
    expect(posts).toBeLessThanOrEqual(13); // 10 a second, with the start-up slack of a render quantum
    expect(m.state.value.constant).toBe(7);

    const Quiet = defineModule({
      type: "ctx-quiet",
      title: "Quiet",
      params: {},
      jacks: { out: jack.controlOut() },
      dsp: dsp({ sample: ({ report }) => report({ a: 1, b: "x", c: true, d: null }) }),
    });
    await Quiet.load(ctx);
    const q = pulled(new Quiet(ctx));
    await until(q, (s) => s.a === 1);
    expect(q.state.value).toEqual({ a: 1, b: "x", c: true, d: null });
    let quietPosts = 0;
    q.state.subscribe(() => quietPosts++);
    await wait(400);
    expect(quietPosts).toBe(0); // the same values every sample post once, then never
    engine.dispose();
  });

  it("clears the reported state on reset and has an empty state for other modules", async () => {
    const ctx = live();
    const Once = defineModule({
      type: "ctx-once",
      title: "Once",
      params: {},
      jacks: { out: jack.controlOut() },
      dsp: dsp({
        state: () => ({ done: false }),
        sample({ state, report }) {
          if (!state.done) {
            state.done = true;
            report({ hello: 1 });
          }
        },
      }),
    });
    const Plain = defineModule({ type: "ctx-plain", title: "Plain", params: {}, jacks: { out: jack.controlOut() }, build: () => {} });
    await Once.load(ctx);
    const once = pulled(new Once(ctx));
    const plain = new Plain(ctx);
    expect(plain.state.value).toEqual({});
    expect(once.state.value).toEqual({});
    await ctx.resume();
    await until(once, (s) => s.hello === 1);
    once.reset();
    await until(once, (s) => s.hello === 1);
    expect(Object.isFrozen(once.state.value)).toBe(true);
    once.dispose();
  });

  it("tracks a build module's jacks too", async () => {
    const ctx = live();
    const Plain = defineModule({
      type: "ctx-plain2",
      title: "Plain",
      params: {},
      jacks: { in: jack.audioIn(), out: jack.audioOut() },
      build: () => {},
    });
    const m = new Plain(ctx);
    const edges = cell<GraphEdge[]>([]);
    const engine = new AudioEngine(ctx);
    engine.defineGraph(() => edges.value);
    expect(m.jacks.in.connected.value).toBe(false);
    edges.value = [[constant(ctx, 1), m.jacks.in]];
    expect(m.jacks.in.connected.value).toBe(true);
    edges.value = [];
    expect(m.jacks.in.connected.value).toBe(false);
    engine.dispose();
  });

  it("refuses a reportRate out of range", () => {
    expect(() =>
      defineModule({ type: "ctx-bad", title: "Bad", params: {}, jacks: { out: jack.controlOut() }, dsp: dsp({ reportRate: 0, sample() {} }) }),
    ).toThrow('defineModule "ctx-bad": dsp reportRate must be from 1 to 120 per second; got 0');
  });
});

describe("a cable patched the moment the module is made", () => {
  it("reaches the kernel although its processor may not exist yet", async () => {
    for (let round = 0; round < 6; round++) {
      const ctx = live();
      await Probe.load(ctx);
      const engine = new AudioEngine(ctx);
      const probe = pulled(new Probe(ctx));
      const src = constant(ctx, 1);
      engine.defineGraph(() => [[src, probe.jacks.clock]]); // synchronous: the cable exists before the processor can
      await until(probe, (s) => s.clock === true, 2000);
      engine.dispose();
    }
  });
});

// out = 1 while a cable reaches `in`, else 0: the first sample of an offline render shows what the kernel knew then
const Gate = defineModule({
  type: "ctx-gate",
  title: "Gate",
  params: {},
  jacks: { in: jack.controlIn(), out: jack.controlOut() },
  dsp: dsp({
    sample({ connected, outputs }) {
      outputs.out = connected.in ? 1 : 0;
    },
  }),
});

// a worklet written by hand that follows the same port protocol: ready, connected + seq answered by ack, and state
const Hand = defineModule({
  type: "ctx-hand",
  title: "Hand",
  params: {},
  jacks: { in: jack.controlIn(), out: jack.controlOut() },
  worklet: {
    name: "ctx-hand",
    source: `class Hand extends AudioWorkletProcessor {
      constructor() {
        super();
        this.on = false;
        this.port.postMessage({ ready: true });
        this.port.onmessage = (e) => {
          const m = e.data;
          if (m.connected) { this.on = !!m.connected.in; this.port.postMessage({ state: { on: this.on } }); }
          if (m.linkSeq) this.port.postMessage({ linkAck: m.linkSeq });
        };
      }
      process(inputs, outputs) { outputs[0][0].fill(this.on ? 1 : 0); return true; }
    }
    registerProcessor("ctx-hand", Hand);`,
  },
});

describe("settled", () => {
  it("makes an offline render start with the cables that were patched before it", async () => {
    for (let round = 0; round < 5; round++) {
      const ctx = new OfflineAudioContext(1, 256, 48000);
      await Gate.load(ctx);
      const gate = new Gate(ctx);
      const engine = new AudioEngine(ctx as unknown as AudioContext);
      engine.defineGraph(() => [[constant(ctx, 1), gate.jacks.in]]);
      gate.output!.connect(ctx.destination);
      await gate.settled();
      const out = (await ctx.startRendering()).getChannelData(0);
      expect(out[0]).toBe(1); // the kernel knew from the first sample
      expect(out[255]).toBe(1);
      engine.dispose();
    }
  });

  it("resolves at once for a module with no worklet and speaks the protocol for a worklet written by hand", async () => {
    const ctx = live();
    const Plain = defineModule({ type: "ctx-plain3", title: "Plain", params: {}, jacks: { out: jack.controlOut() }, build: () => {} });
    await expect(new Plain(ctx).settled()).resolves.toBeUndefined();
    await Hand.load(ctx);
    const engine = new AudioEngine(ctx);
    const hand = pulled(new Hand(ctx));
    engine.defineGraph(() => [[constant(ctx, 1), hand.jacks.in]]);
    await hand.settled();
    await until(hand, (s) => s.on === true);
    expect(hand.jacks.in.connected.value).toBe(true);
    engine.dispose();
  });
});
