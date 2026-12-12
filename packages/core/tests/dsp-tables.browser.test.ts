import { describe, expect, it } from "vitest";
import { createEngine, defineModule, dsp, jack, param, type Module } from "../src";
import { dspWorkletSource, type DspSpec } from "../src/dsp";

const LEN = 64;
const RATE = 48000;
const VOICES = 6;
const square = (i: number, n: number) => (i < n / 2 ? 0.8 : -0.8);
const tableOf = (f: (i: number, n: number) => number) => Float32Array.from({ length: LEN }, (_, i) => f(i, LEN));

/** One oscillator voice per channel: voice v runs at (v + 1) * hz and reads the table `wave` as a wavetable. */
const Wt = defineModule({
  type: "wt",
  title: "Wt",
  params: { hz: param.number({ default: 750, min: 0, max: 20000 }) },
  jacks: { out: jack.audioOut({ voices: true }) },
  dsp: dsp({
    tables: { wave: { length: LEN, init: (i, n) => Math.sin((2 * Math.PI * i) / n) } },
    state: () => ({ phase: 0 }),
    sample({ outputs, params, state, tables, sampleRate, voice }) {
      outputs.out = tables.wave.read(state.phase);
      state.phase += (params.hz * (voice + 1)) / sampleRate;
      state.phase -= Math.floor(state.phase);
    },
  }),
});

/** Renders `frames` frames of `VOICES` voices of the module after `prepare` has run on it and `settled()` has resolved. */
async function render(frames: number, prepare: (m: Module) => Promise<unknown> | void = () => {}) {
  const ctx = new OfflineAudioContext(VOICES, frames, RATE);
  await Wt.load(ctx);
  const m = new Wt(ctx, { voices: VOICES });
  m.jacks.out.node.connect(ctx.destination);
  const engine = createEngine(() => ({}), { context: ctx as unknown as AudioContext });
  void engine;
  await prepare(m as unknown as Module);
  await m.settled();
  const out = await ctx.startRendering();
  return Array.from({ length: VOICES }, (_, c) => out.getChannelData(c));
}
const maxDiff = (a: Float32Array, b: Float32Array, from = 0, to = a.length) => {
  let d = 0;
  for (let i = from; i < to; i++) d = Math.max(d, Math.abs(a[i]! - b[i]!));
  return d;
};

describe("dsp tables: replace while playing", () => {
  it("swaps on the exact frame when the fade is 0", async () => {
    const AT = 300;
    const old = await render(1024);
    const next = await render(1024, (m) => m.tables.wave!.set(tableOf(square), { at: 0, fade: 0 }));
    const cut = await render(1024, (m) => m.tables.wave!.set(tableOf(square), { at: AT / RATE, fade: 0 }));
    for (let v = 0; v < VOICES; v++) {
      expect(maxDiff(cut[v]!, old[v]!, 0, AT)).toBe(0);
      expect(maxDiff(cut[v]!, next[v]!, AT, 1024)).toBe(0);
    }
    // the two sounds really differ at the frame before and the frame of the swap
    expect(Math.abs(old[0]![AT]! - next[0]![AT]!)).toBeGreaterThan(0.01);
  });

  it("crossfades over the fade, equal to the analytic mix of the old-only and new-only renders, for 6 voices", async () => {
    const AT = 300;
    const FADE = 240; // 5 ms at 48 kHz, the default
    const old = await render(1024);
    const next = await render(1024, (m) => m.tables.wave!.set(tableOf(square), { at: 0, fade: 0 }));
    const faded = await render(1024, (m) => m.tables.wave!.set(tableOf(square), { at: AT / RATE }));
    // mid-fade is neither sound alone
    expect(Math.abs(faded[0]![400]! - old[0]![400]!)).toBeGreaterThan(0.01);
    expect(Math.abs(faded[0]![400]! - next[0]![400]!)).toBeGreaterThan(0.01);
    for (let v = 0; v < VOICES; v++) {
      for (let f = 0; f < 1024; f++) {
        const m = Math.min(1, Math.max(0, (f - AT) / FADE));
        const want = (1 - m) * old[v]![f]! + m * next[v]![f]!;
        expect(Math.abs(faded[v]![f]! - want)).toBeLessThan(1e-6);
      }
    }
  });

  it("takes a replace that arrives mid-fade from the mix so far, and drops the old table when the fade ends", async () => {
    // sine -> square (fade 240 from frame 100), then a triangle at frame 220 (fade 100): the second fade starts from the sine/square mix at that frame, already baked into one table.
    const tri = (i: number, n: number) => 4 * Math.abs(i / n - 0.5) - 1;
    const old = await render(2048);
    const sq = await render(2048, (m) => m.tables.wave!.set(tableOf(square), { at: 0, fade: 0 }));
    const tr = await render(2048, (m) => m.tables.wave!.set(tableOf(tri), { at: 0, fade: 0 }));
    const both = await render(2048, async (m) => {
      void m.tables.wave!.set(tableOf(square), { at: 100 / RATE, fade: 240 / RATE });
      void m.tables.wave!.set(tableOf(tri), { at: 220 / RATE, fade: 100 / RATE });
    });
    for (let v = 0; v < VOICES; v++) {
      for (let f = 0; f < 2048; f++) {
        let want: number;
        if (f < 100) want = old[v]![f]!;
        else if (f < 220) {
          const m = (f - 100) / 240;
          want = (1 - m) * old[v]![f]! + m * sq[v]![f]!;
        } else {
          // the running mix at frame 220 is baked into one table (the same table for the whole second fade), which fades to the triangle over 100 frames
          const mb = (220 - 100) / 240;
          const baked = (1 - mb) * old[v]![f]! + mb * sq[v]![f]!;
          const m2 = Math.min(1, (f - 220) / 100);
          want = (1 - m2) * baked + m2 * tr[v]![f]!;
        }
        expect(Math.abs(both[v]![f]! - want)).toBeLessThan(1e-6);
      }
    }
  });

  it("survives a replace every 2 ms: finite, bounded, and the worklet keeps no more than the table and its fade target", async () => {
    const ctxFrames = 48000 / 2;
    const out = await render(ctxFrames, async (m) => {
      const sets: Array<Promise<unknown>> = [];
      for (let k = 0; k < 120; k++) {
        const wave = tableOf((i, n) => Math.sin((2 * Math.PI * i * (1 + (k % 5))) / n) * (k % 2 ? 1 : -1));
        sets.push(m.tables.wave!.set(wave, { at: (k * 96) / RATE, fade: 0.005 }));
      }
      await Promise.all(sets);
    });
    for (const ch of out) for (const x of ch) expect(Math.abs(x)).toBeLessThanOrEqual(1 + 1e-6);

    // the same traffic straight into the generated processor: nothing queued or fading at the end, the old tables are not kept
    const spec = specOf();
    const inst = makeProcessor(spec);
    const T = inst.tabs.wave;
    for (let k = 0; k < 120; k++) inst.post({ table: "wave", data: tableOf((i) => k + i), at: k * 96, fade: 240, seq: k + 1 });
    for (let q = 0; q < 200; q++) {
      inst.process(q * 128);
      expect(T.pend.length).toBeLessThanOrEqual(120);
      for (const x of inst.out) expect(Number.isFinite(x)).toBe(true);
    }
    expect(T.pend.length).toBe(0);
    expect(T.b).toBeNull();
    expect(Array.from(T.a as Float32Array)).toEqual(Array.from({ length: LEN }, (_, i) => 119 + i));
  });

  it("is heard from the frame `at` in a render that starts after `await module.settled()`, and says when `at` is late", async () => {
    const AT = 480;
    const old = await render(1024);
    let result: { frame: number; late: boolean } | undefined;
    const heard = await render(1024, async (m) => {
      result = await m.tables.wave!.set(tableOf(square), { at: AT / RATE, fade: 0 });
    });
    expect(result).toEqual({ frame: AT, late: false });
    expect(maxDiff(heard[0]!, old[0]!, 0, AT)).toBe(0);
    expect(maxDiff(heard[0]!, old[0]!, AT, 1024)).toBeGreaterThan(0.1);
    // a pending set is part of settled(): the render started right after an un-awaited set still hears it
    const unawaited = await render(1024, (m) => {
      void m.tables.wave!.set(tableOf(square), { at: AT / RATE, fade: 0 });
    });
    expect(maxDiff(unawaited[0]!, heard[0]!)).toBe(0);
    let late: { frame: number; late: boolean } | undefined;
    await render(256, async (m) => {
      // the context is at frame 0 here, so only a negative time has passed
      late = await m.tables.wave!.set(tableOf(square), { at: -1, fade: 0 });
    });
    expect(late?.late).toBe(true);
  });

  it("keeps the table content through module.reset() and rejects bad calls with the declared names", async () => {
    const ctx = new OfflineAudioContext(VOICES, 256, RATE);
    await Wt.load(ctx);
    const m = new Wt(ctx, { voices: VOICES });
    m.jacks.out.node.connect(ctx.destination);
    await m.tables.wave!.set(tableOf(square), { at: 0, fade: 0 });
    m.reset();
    await m.settled();
    const first = (await ctx.startRendering()).getChannelData(0);
    // sine would be 0 at the first frame and the square is 0.8 there
    expect(first[0]).toBeCloseTo(0.8, 6);
    expect(() => m.tables.wavee).toThrow(/has no table "wavee"; its tables: wave/);
    expect(() => m.tables.wave!.set(new Float32Array(LEN - 1))).toThrow(RangeError);
    expect(() => m.tables.wave!.set(new Float32Array(LEN - 1))).toThrow(`table "wave" takes exactly ${LEN} samples; got ${LEN - 1}`);
    expect(() => m.tables.wave!.set(new Float32Array(LEN), { fade: -1 })).toThrow(/fade must be/);
    const bad = new Float32Array(LEN);
    bad[5] = NaN;
    expect(() => m.tables.wave!.set(bad)).toThrow(/not finite at index 5/);
    expect(m.tables.wave!.length).toBe(LEN);
  });
});

describe("dsp tables: reading", () => {
  const Reader = defineModule({
    type: "reader",
    title: "Reader",
    params: { p: param.number({ default: 0, min: -10, max: 10 }), i: param.number({ default: 0, min: -10, max: 1000 }) },
    jacks: { r: jack.audioOut(), a: jack.audioOut(), n: jack.audioOut() },
    dsp: dsp({
      tables: { t: { length: 8, init: (i, n) => i * i + (i === n - 1 ? 0.5 : 0) } },
      sample({ outputs, params, tables }) {
        outputs.r = tables.t.read(params.p);
        outputs.a = tables.t.at(params.i);
        outputs.n = tables.t.length;
      },
    }),
  });
  const data = Array.from({ length: 8 }, (_, i) => i * i + (i === 7 ? 0.5 : 0));
  const direct = (ph: number) => {
    const x = (ph - Math.floor(ph)) * 8;
    const i0 = Math.floor(x) % 8;
    const f = x - Math.floor(x);
    return data[i0]! + (data[(i0 + 1) % 8]! - data[i0]!) * f;
  };

  const read = async (p: number, i: number) => {
    const ctx = new OfflineAudioContext(3, 128, RATE);
    await Reader.load(ctx);
    const m = new Reader(ctx, { params: { p, i } });
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 3 });
    (["r", "a", "n"] as const).forEach((k, c) => m.jacks[k].node.connect(merger, 0, c));
    merger.connect(ctx.destination);
    await m.settled();
    const out = await ctx.startRendering();
    return [0, 1, 2].map((c) => out.getChannelData(c)[127]!);
  };

  it("interpolates linearly and wraps, as direct maths does, and fills the table from init", async () => {
    for (const p of [0, 0.1234, 0.5, 0.875, 0.9, 0.99999, 1, 1.25, -0.3, 3.7]) {
      const [r] = await read(p, 0);
      expect(r).toBeCloseTo(direct(p), 4);
    }
  });

  it("reads a sample at a whole index, 0 outside the table, and reports the length", async () => {
    for (const [i, want] of [
      [0, 0],
      [3, 9],
      [3.9, 9],
      [7, 49.5],
      [8, 0],
      [-1, 0],
    ] as const) {
      const [, a, n] = await read(0, i);
      expect(a).toBeCloseTo(want, 4);
      expect(n).toBe(8);
    }
  });
});

describe("dsp tables: definitions", () => {
  it("probes a kernel that reads io.tables on silence, and still explains an outside variable", () => {
    expect(() =>
      defineModule({
        type: "probe-ok",
        title: "ProbeOk",
        params: {},
        jacks: { out: jack.audioOut() },
        dsp: dsp({
          tables: { w: { length: 4 } },
          sample({ outputs, tables }) {
            outputs.out = tables.w.read(0.3) + tables.w.at(1);
          },
        }),
      }),
    ).not.toThrow();
    expect(() =>
      defineModule({
        type: "probe-bad",
        title: "ProbeBad",
        params: {},
        jacks: { out: jack.audioOut() },
        dsp: dsp({
          tables: { w: { length: 4 } },
          sample({ outputs, tables }) {
            // @ts-expect-error nothing named leaked exists in the worklet
            outputs.out = tables.w.read(leaked);
          },
        }),
      }),
    ).toThrow(/uses "leaked"/);
  });

  it("refuses a table with a bad length or init", () => {
    const make = (tables: Record<string, unknown>) => () =>
      defineModule({
        type: "bad-table",
        title: "Bad",
        params: {},
        jacks: { out: jack.audioOut() },
        dsp: dsp({ tables: tables as never, sample() {} }),
      });
    expect(make({ w: { length: 1 } })).toThrow(
      'defineModule "bad-table": dsp table "w" needs a length that is a whole number from 2 to 1048576; got 1',
    );
    expect(make({ w: { length: 2.5 } })).toThrow(/whole number from 2 to 1048576; got 2.5/);
    expect(make({ w: { length: 4, init: 3 } })).toThrow('defineModule "bad-table": dsp table "w" init must be a function; got number');
  });
});

// Drives the generated processor without a context: the class that `dspWorkletSource` registers, with `currentFrame` and a port that records posts.
function specOf(): DspSpec {
  return {
    type: "wt",
    kernel: tablesKernel,
    inputs: [],
    outputs: [{ key: "out", voices: false }],
    params: [{ key: "hz", kind: "number", default: 750, min: 0, max: 20000 }],
    mods: [],
  };
}
const tablesKernel = dsp({
  tables: { wave: { length: LEN, init: (i, n) => Math.sin((2 * Math.PI * i) / n) } },
  sample({ outputs, tables }) {
    outputs.out = tables.wave.read(0.37);
  },
}) as DspSpec["kernel"];

function makeProcessor(spec: DspSpec) {
  const source = dspWorkletSource("t", spec);
  let Cls!: new (o: unknown) => {
    port: { onmessage: ((e: { data: unknown }) => void) | null };
    tabs: Record<string, any>;
    process(i: unknown, o: unknown, p: unknown): unknown;
  }; // eslint-disable-line @typescript-eslint/no-explicit-any
  let frame = 0;
  class Base {
    port: { onmessage: ((e: { data: unknown }) => void) | null; postMessage(m: unknown): void } = { onmessage: null, postMessage() {} };
  }
  const state = {
    get currentFrame() {
      return frame;
    },
  };
  new Function(
    "AudioWorkletProcessor",
    "registerProcessor",
    "sampleRate",
    "frameBox",
    `const currentFrameGetter = () => frameBox.currentFrame; ${source.replace(/\bcurrentFrame\b/g, "frameBox.currentFrame")}`,
  )(Base, (_: string, c: unknown) => (Cls = c as typeof Cls), RATE, state);
  const inst = new Cls({ processorOptions: { voices: 1 } });
  const out = new Float32Array(128);
  return {
    tabs: inst.tabs,
    out,
    post: (data: unknown) => inst.port.onmessage?.({ data }),
    process: (f: number) => {
      frame = f;
      inst.process([], [[out]], { hz: new Float32Array([750]), __voices: new Float32Array([1]) });
    },
  };
}
