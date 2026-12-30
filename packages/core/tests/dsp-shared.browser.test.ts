import { describe, it, expect } from "vitest";
import { defineModule, dsp, jack, param } from "../src";
import { dspWorkletSource, type DspSpec } from "../src/dsp";

const Bank = defineModule({
  type: "bank",
  title: "Bank",
  params: { level: param.number({ default: 1, min: 0, max: 10 }) },
  jacks: { cv: jack.controlIn({ voices: true, moves: "level", depth: 2 }), out: jack.audioOut(), tap: jack.audioOut({ voices: true }) },
  dsp: dsp({
    tables: { gain: { length: 2, init: () => 1 } },
    shared: ({ sampleRate }) => ({ sum: 0, previous: sampleRate / 48000 }),
    state: () => ({ age: 0 }),
    sample({ state, shared, outputs, params, tables }) {
      outputs.tap = shared.previous + state.age++;
      shared.sum += params.level * tables.gain.at(0);
      outputs.out = -1;
    },
    body({ shared, params, outputs, tables, report }) {
      outputs.out = shared.sum + params.level * tables.gain.at(0);
      shared.previous = outputs.out;
      shared.sum = 0;
      outputs.tap = -1;
      report({ level: params.level });
    },
  }),
});

describe("a body shared by a module's voices", () => {
  it("collects active voices immediately, leaves knobs dry and feeds back one sample later, separately for each instance", async () => {
    const ctx = new OfflineAudioContext(4, 512, 48000);
    await Bank.load(ctx);
    const a = new Bank(ctx, { voices: 3 }),
      b = new Bank(ctx, { voices: 3, params: { level: 2 } });
    a.activeVoices = 2;
    const cv = ctx.createChannelMerger(3);
    for (let i = 0; i < 3; i++) {
      const src = new ConstantSourceNode(ctx, { offset: i + 1 });
      src.start();
      src.connect(cv, 0, i);
    }
    cv.connect(a.jacks.cv.node);
    const merge = ctx.createChannelMerger(4),
      split = ctx.createChannelSplitter(3);
    a.jacks.out.node.connect(merge, 0, 0);
    b.jacks.out.node.connect(merge, 0, 1);
    a.jacks.tap.node.connect(split);
    split.connect(merge, 1, 2);
    split.connect(merge, 2, 3);
    merge.connect(ctx.destination);
    await a.tables.gain.set(new Float32Array([2, 2]), { at: 64 / 48000, fade: 32 / 48000 });
    await Promise.all([a.settled(), b.settled()]);
    const paused = ctx.suspend(256 / 48000);
    const rendered = ctx.startRendering();
    await paused;
    a.reset();
    await ctx.resume();
    const out = await rendered;
    const mono = out.getChannelData(0),
      tap = out.getChannelData(2);
    expect(mono[0]).toBe(9);
    expect(mono[80]).toBeCloseTo(13.5);
    expect(mono[256]).toBe(18);
    expect([...tap.slice(0, 2)]).toEqual([1, 10]);
    expect([...tap.slice(256, 258)]).toEqual([1, 19]);
    expect(out.getChannelData(1).every((x) => x === 8)).toBe(true);
    expect(out.getChannelData(3).every((x) => x === 0)).toBe(true);
    await expect.poll(() => a.state.value.level).toBe(1);
  });

  it("supports either field alone, preserving the first voice's mono output without a body", async () => {
    const spec = { title: "Test", params: {}, jacks: { tap: jack.audioOut({ voices: true }), out: jack.audioOut() } };
    const Shared = defineModule({
      ...spec,
      type: "shared-only",
      dsp: dsp({
        shared: () => ({ n: 0 }),
        sample({ shared, outputs }) {
          outputs.out = ++shared.n;
        },
      }),
    });
    const Body = defineModule({
      ...spec,
      type: "body-only",
      dsp: dsp({
        sample({ outputs }) {
          outputs.out = 7;
        },
        body({ outputs, sampleRate }) {
          outputs.out = sampleRate / 12000;
        },
      }),
    });
    const ctx = new OfflineAudioContext(2, 128, 48000),
      merge = ctx.createChannelMerger(2);
    merge.connect(ctx.destination);
    for (const [i, Type] of [Shared, Body].entries()) {
      await Type.load(ctx);
      new Type(ctx, { voices: 2 }).jacks.out.node.connect(merge, 0, i);
    }
    const out = await ctx.startRendering();
    expect([...out.getChannelData(0).slice(0, 3)]).toEqual([1, 3, 5]);
    expect(out.getChannelData(1).every((x) => x === 4)).toBe(true);
  });

  it.each(["shared", "body"])("names a malformed %s", (key) => {
    expect(() => defineModule({ type: "bad", title: "Bad", params: {}, jacks: {}, dsp: { sample() {}, [key]: null } })).toThrow(
      "dsp " + key + " must be a function",
    );
  });

  it("keeps the previous worklet source byte for byte without either field", async () => {
    // Digests of the same fixture before shared bodies. A Function keeps bundlers from rewriting the sample text.
    const spec: DspSpec = {
      type: "legacy",
      kernel: { sample: new Function("io", "io.outputs.out = io.params.gain;") as DspSpec["kernel"]["sample"] },
      inputs: [{ key: "amp", voices: true }],
      outputs: [{ key: "out", voices: false }],
      params: [{ key: "gain", kind: "number", default: 1, min: 0, max: 2 }],
      mods: [{ port: 0, param: "gain", depth: 1 }],
    };
    async function digest() {
      const bytes = new TextEncoder().encode(dspWorkletSource("legacy", spec));
      return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (n) => n.toString(16).padStart(2, "0")).join("");
    }
    expect(await digest()).toBe("ad3fc48c17bfb86867464a507e4bdb72f0ba8aab460f2d038778dcf6d31bb83b");
    spec.kernel.tables = { wave: { length: 2 } };
    expect(await digest()).toBe("058210a8adfba22ca6bd236aeb191d91100fd54b0abf3efd43bf9004af847340");
  });
});
