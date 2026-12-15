import { describe, expect, it } from "vitest";
import { renderOffline } from "@audiorective/core";
import { FxChain, DEFAULT_ORDER, makeImpulseResponse, type InsertKey } from "../../src/demos/fx-chain/audio/FxChain";
import { FX, FX_KEYS } from "../../src/demos/fx-chain/audio/fxParams";
import { applySettings, readSettings } from "../../src/demos/fx-chain/audio/exportBars";
import { createDrumKit } from "../../src/demos/sequencer/audio/drumKit";

const peak = (b: AudioBuffer) => {
  let m = 0;
  for (let c = 0; c < b.numberOfChannels; c++) for (const v of b.getChannelData(c)) m = Math.max(m, Math.abs(v));
  return m;
};
const db = (x: number) => 20 * Math.log10(x);

async function renderChain(configure: (chain: FxChain) => void, order?: readonly InsertKey[]) {
  return renderOffline({ seconds: 2 }, async (ctx) => {
    const chain = new FxChain(ctx, { kit: createDrumKit(ctx), loop: null, order });
    chain.output.connect(ctx.destination);
    await chain.ready;
    configure(chain);
    chain.scheduleBars(1, 120, 0);
  });
}

describe("FxChain", () => {
  it("renders one bar of pads, non-silent and under the limiter ceiling", async () => {
    const buf = await renderChain((chain) => {
      chain.limiter.params.threshold.value = -3;
    });
    expect(peak(buf)).toBeGreaterThan(0.05);
    expect(db(peak(buf))).toBeLessThanOrEqual(-3 + 0.1);
  });
  it("wet = 0 on every insert reproduces the plain pad sum (aligned by PDC)", async () => {
    const dry = await renderChain((chain) => {
      for (const fx of Object.values(chain.inserts)) fx.params.wet.value = 0;
      chain.compressor.params.wet.value = 0;
      chain.limiter.params.wet.value = 0;
    });
    const ref = await renderOffline({ seconds: 2 }, (ctx) => {
      const kit = createDrumKit(ctx);
      const chain = new FxChain(ctx, { kit, loop: null }); // only for its schedule; route pads straight out
      for (const pad of Object.values(chain.pads)) pad.output.connect(ctx.destination);
      chain.scheduleBars(1, 120, 0);
    });
    const a = dry.getChannelData(0),
      b = ref.getChannelData(0);
    // the chain's graph has latency L (pitch window + lookahead); compare after shifting by it
    let best = Infinity,
      bestShift = 0;
    for (let shift = 0; shift < 12000; shift += 1) {
      let e = 0;
      for (let i = 0; i < 20000; i += 7) e += Math.abs((a[i + shift] ?? 0) - b[i]!);
      if (e < best) {
        best = e;
        bestShift = shift;
      }
    }
    expect(best / (20000 / 7)).toBeLessThan(1e-3);
    expect(bestShift).toBeGreaterThan(0);
  });
  it("makeImpulseResponse decays", () => {
    const ctx = new OfflineAudioContext(2, 128, 44100);
    const ir = makeImpulseResponse(ctx, 1, 4);
    const d = ir.getChannelData(0);
    expect(Math.abs(d[100]!)).toBeGreaterThan(Math.abs(d[d.length - 100]!) * 10);
  });

  const NEW_INSERTS = ["equalizer", "bitCrusher", "autoWah", "vibrato", "feedbackDelay"] as const;
  const silenceAll = (chain: FxChain) => {
    for (const fx of Object.values(chain.inserts)) fx.params.wet.value = 0;
    chain.compressor.params.wet.value = 0;
    chain.limiter.params.wet.value = 0;
  };
  const maxDiff = (a: AudioBuffer, b: AudioBuffer) => {
    const x = a.getChannelData(0),
      y = b.getChannelData(0);
    let m = 0;
    for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]! - y[i]!));
    return m;
  };

  it.each(NEW_INSERTS)("%s at wet 0 leaves the output equal to dry, whatever its params", async (key) => {
    const dry = await renderChain(silenceAll);
    const off = await renderChain((chain) => {
      silenceAll(chain);
      FX[key].a(chain).value = 1e9; // clamped to the param's extreme
      FX[key].b(chain).value = -1e9;
      chain.inserts[key].params.wet.value = 0;
    });
    expect(maxDiff(dry, off)).toBeLessThan(1e-4);
  });

  it.each(NEW_INSERTS)("%s at wet 1 changes the sound", async (key) => {
    const dry = await renderChain(silenceAll);
    const wet = await renderChain((chain) => {
      silenceAll(chain);
      chain.inserts[key].params.wet.value = 1;
    });
    expect(maxDiff(dry, wet)).toBeGreaterThan(0.01);
  });

  it("readSettings / applySettings round-trips every effect, including the new ones", async () => {
    await renderOffline({ seconds: 0.1 }, async (ctx) => {
      const a = new FxChain(ctx, { kit: createDrumKit(ctx), loop: null });
      const b = new FxChain(ctx, { kit: createDrumKit(ctx), loop: null });
      await Promise.all([a.ready, b.ready]);
      a.inserts.equalizer.bands[1]!.frequency.value = 3000;
      a.inserts.equalizer.bands[1]!.gain.value = -7;
      a.inserts.bitCrusher.params.bits.value = 3;
      a.inserts.bitCrusher.params.downsample.value = 12;
      a.inserts.autoWah.params.baseFrequency.value = 800;
      a.inserts.autoWah.params.sensitivity.value = 0.2;
      a.inserts.vibrato.params.rate.value = 9;
      a.inserts.vibrato.params.depth.value = 70;
      a.inserts.feedbackDelay.params.delayTime.value = 0.4;
      a.inserts.feedbackDelay.params.feedback.value = 0.6;
      a.sends.reverb.send.params.gain.value = 0.7;
      a.reverbTone.params.frequency.value = 3000;
      a.compressor.params.wet.value = 1;
      for (const k of NEW_INSERTS) a.inserts[k].params.wet.value = 0.5;
      const settings = readSettings(a);
      applySettings(b, settings);
      expect(readSettings(b)).toEqual(settings);
      expect(settings.fx.bitCrusher.b).toBe(12);
      expect(Object.keys(settings.fx).sort()).toEqual([...FX_KEYS].sort());
    });
  });

  it("a reordered chain renders, keeps its settings, and differs from the default order", async () => {
    const order = [...DEFAULT_ORDER].reverse();
    const configure = (chain: FxChain) => {
      silenceAll(chain);
      chain.inserts.distortion.params.wet.value = 1;
      chain.inserts.filter.params.wet.value = 1;
      chain.inserts.filter.params.frequency.value = 900;
    };
    const normal = await renderChain(configure);
    const reordered = await renderChain(configure, order);
    expect(peak(reordered)).toBeGreaterThan(0.05);
    expect(maxDiff(normal, reordered)).toBeGreaterThan(0.005);

    await renderOffline({ seconds: 0.1 }, async (ctx) => {
      const a = new FxChain(ctx, { kit: createDrumKit(ctx), loop: null });
      configure(a);
      const settings = readSettings(a);
      const b = new FxChain(ctx, { kit: createDrumKit(ctx), loop: null, order });
      await b.ready;
      applySettings(b, settings);
      expect(b.order).toEqual(order);
      expect(readSettings(b).fx).toEqual(settings.fx);
    });
  });
  it("rejects an order that misses an insert", () => {
    const ctx = new OfflineAudioContext(2, 128, 44100);
    expect(() => new FxChain(ctx, { kit: createDrumKit(ctx), loop: null, order: DEFAULT_ORDER.slice(1) })).toThrow(/order/);
  });
});
