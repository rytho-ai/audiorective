import { describe, expect, it } from "vitest";
import { createVco, Vco } from "../src";
import { aliasRejectionDb, cents, control, frequencyOf, RATE, render } from "./measure";

const C4 = 261.6255653005986;
const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

describe("Vco pitch", () => {
  it("follows a 1 per octave pitch input within 1 cent from C1 to C7", async () => {
    let worst = 0;
    for (let midi = 24; midi <= 96; midi += 6) {
      const [saw, sqr, tri] = await render(1.2, ["saw", "sqr", "tri"], async (ctx) => {
        await Vco.load(ctx);
        const vco = new Vco(ctx);
        control(ctx, [[0, (midi - 60) / 12]]).connect(vco.jacks.voct.node);
        return vco;
      });
      for (const wave of [saw!, sqr!, tri!]) {
        const error = Math.abs(cents(frequencyOf(wave, RATE), midiHz(midi)));
        worst = Math.max(worst, error);
        expect(error).toBeLessThan(1);
      }
    }
    console.info(`vco pitch: worst error ${worst.toFixed(4)} cent over C1..C7`);
  });

  it("puts 0 at C4: the frequency param is the pitch at 0 and its default is C4", async () => {
    expect(Vco.describe().params.frequency!.default).toBeCloseTo(C4, 6);
    const [saw] = await render(1, ["saw"], async (ctx) => {
      await Vco.load(ctx);
      return new Vco(ctx);
    });
    expect(Math.abs(cents(frequencyOf(saw!, RATE), C4))).toBeLessThan(1);
  });

  it("tunes with the fine param in cents", async () => {
    const [saw] = await render(1, ["saw"], async (ctx) => {
      await Vco.load(ctx);
      return new Vco(ctx, { params: { fine: 50 } });
    });
    expect(Math.abs(cents(frequencyOf(saw!, RATE), C4 * Math.pow(2, 50 / 1200)))).toBeLessThan(1);
  });
});

describe("Vco aliasing", () => {
  it("keeps aliasing at least 60 dB below the fundamental at C6 on saw, square and triangle", async () => {
    const f0 = midiHz(84);
    const waves = await render(1.2, ["saw", "sqr", "tri"], async (ctx) => {
      await Vco.load(ctx);
      return new Vco(ctx, { params: { frequency: f0 } });
    });
    const db = waves.map((w) => aliasRejectionDb(w, RATE, f0));
    console.info(`vco aliasing at C6 (saw, sqr, tri): ${db.map((d) => d.toFixed(1)).join(", ")} dB`);
    for (const d of db) expect(d).toBeGreaterThan(60);
  });
});

describe("Vco shapes", () => {
  it("outputs unit-amplitude sine, triangle, saw and square", async () => {
    const [sin, tri, saw, sqr] = await render(0.6, ["sin", "tri", "saw", "sqr"], async (ctx) => {
      await Vco.load(ctx);
      return new Vco(ctx, { params: { frequency: 220 } });
    });
    for (const w of [sin!, tri!, saw!, sqr!]) {
      let peak = 0;
      for (let i = RATE * 0.2; i < w.length; i++) peak = Math.max(peak, Math.abs(w[i]!));
      // a band-limited saw or square overshoots its ideal level by the Gibbs ripple (about 16 %)
      expect(peak).toBeGreaterThan(0.9);
      expect(peak).toBeLessThan(1.25);
    }
  });

  it("is polyphonic: voice v follows channel v of the pitch input", async () => {
    const ctx = new OfflineAudioContext(2, RATE, RATE);
    await Vco.load(ctx);
    const vco = new Vco(ctx, { voices: 2 });
    const octaves = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    control(ctx, [[0, 0]]).connect(octaves, 0, 0);
    control(ctx, [[0, 1]]).connect(octaves, 0, 1);
    octaves.connect(vco.jacks.voct.node);
    vco.jacks.saw.node.connect(ctx.destination);
    const out = await ctx.startRendering();
    expect(Math.abs(cents(frequencyOf(out.getChannelData(0), RATE), C4))).toBeLessThan(1);
    expect(Math.abs(cents(frequencyOf(out.getChannelData(1), RATE), 2 * C4))).toBeLessThan(1);
  });

  it("scales the pitch input to a rack that uses another convention", async () => {
    const Scaled = createVco({ scale: { octave: 0.2 } });
    const [saw] = await render(1, ["saw"], async (ctx) => {
      await Scaled.load(ctx);
      const vco = new Scaled(ctx);
      control(ctx, [[0, 0.2]]).connect(vco.jacks.voct.node);
      return vco;
    });
    expect(Math.abs(cents(frequencyOf(saw!, RATE), 2 * C4))).toBeLessThan(1);
  });
});

describe("Vco state sent to the worklet", () => {
  it("stops computing a wave nobody listens to and says when the processor has the state", async () => {
    const ctx = new OfflineAudioContext(2, RATE / 2, RATE);
    await Vco.load(ctx);
    const vco = new Vco(ctx, { voices: 2 });
    vco.setWaves({ tri: false });
    vco.activeVoices = 1;
    await vco.settled();
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    vco.jacks.tri.node.connect(merger, 0, 0);
    vco.jacks.saw.node.connect(merger, 0, 1);
    merger.connect(ctx.destination);
    const out = await ctx.startRendering();
    const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak(out.getChannelData(0))).toBe(0);
    // voice 1 mixed down with the silent voice 2 by the merger input: about half of the saw's 1.15 peak
    expect(peak(out.getChannelData(1))).toBeGreaterThan(0.5);
  });

  it("takes a prelude and worklet options for its worklet, and two preludes can share a context", async () => {
    const A = createVco({ prelude: "const TAG_A = 1;" });
    const B = createVco({ prelude: "const TAG_B = 2;", scale: { octave: 0.2 } });
    const ctx = new OfflineAudioContext(1, RATE / 4, RATE);
    await Promise.all([A.load(ctx), B.load(ctx)]);
    const a = new A(ctx);
    new B(ctx);
    a.jacks.saw.node.connect(ctx.destination);
    const out = await ctx.startRendering();
    expect(out.getChannelData(0).some((v) => v !== 0)).toBe(true);
  });
});
