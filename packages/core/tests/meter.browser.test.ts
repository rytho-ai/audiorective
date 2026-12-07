import { afterEach, describe, expect, it } from "vitest";
import { AudioEngine, defineModule, jack, loadMeters, param, type Meter } from "../src";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const contexts: AudioContext[] = [];
const fresh = () => {
  const ctx = new AudioContext();
  contexts.push(ctx);
  return ctx;
};
afterEach(async () => {
  for (const c of contexts.splice(0)) if (c.state !== "closed") await c.close();
});

const constant = (ctx: BaseAudioContext, offset: number) => {
  const s = new ConstantSourceNode(ctx, { offset });
  s.start();
  return s;
};

// A voices output: voice v carries (v + 1) * scale.
const Poly = defineModule({
  type: "meter-poly",
  title: "Poly",
  params: { scale: param.number({ default: 0.1, min: 0, max: 10 }) },
  jacks: { out: jack.audioOut({ voices: true }) },
  build: ({ context, jacks, voices, params }) => {
    const merger = new ChannelMergerNode(context, { numberOfInputs: voices });
    for (let v = 0; v < voices; v++) constant(context, (v + 1) * params.scale.value).connect(merger, 0, v);
    merger.connect(jacks.out);
  },
});

/** Resolves with the value the meter holds once `ok` is true of it, or rejects after `ms`. */
function until(meter: Meter, ok: (levels: Meter["value"]) => boolean, ms = 3000): Promise<Meter["value"]> {
  return new Promise((resolve, reject) => {
    if (ok(meter.value)) return resolve(meter.value);
    const stop = meter.subscribe((v) => {
      if (ok(v)) {
        stop();
        clearTimeout(timer);
        resolve(v);
      }
    });
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`meter never matched; last ${JSON.stringify(meter.value)}`));
    }, ms);
  });
}

describe("meters", () => {
  it("reports the peak, rms and decaying peak of a node, and starts before the worklet is loaded", async () => {
    const engine = new AudioEngine(fresh());
    const src = constant(engine.context, 0.5);
    const meter = engine.meter(src);
    expect(meter.value).toEqual([{ peak: 0, rms: 0, hold: 0 }]); // nothing measured yet
    await meter.ready;
    const levels = await until(meter, (l) => l[0]!.peak > 0);
    expect(levels[0]!.peak).toBeCloseTo(0.5, 5);
    expect(levels[0]!.rms).toBeCloseTo(0.5, 5);
    expect(levels[0]!.hold).toBeCloseTo(0.5, 5);
    expect(meter.peak).toBeCloseTo(0.5, 5);
    expect(meter.rms).toBeCloseTo(0.5, 5);
    engine.dispose();
  });

  it("lets the decaying peak fall to zero after the signal stops, then posts nothing more", async () => {
    const ctx = fresh();
    await loadMeters(ctx);
    const engine = new AudioEngine(ctx);
    const src = constant(ctx, 0.8);
    const gain = new GainNode(ctx);
    src.connect(gain);
    const meter = engine.meter(gain, { decay: 0.1 });
    await until(meter, (l) => l[0]!.hold > 0.7);
    gain.gain.value = 0;
    const final = await until(meter, (l) => l[0]!.hold === 0 && l[0]!.peak === 0);
    expect(final[0]!.rms).toBe(0);
    let posts = 0;
    meter.subscribe(() => posts++);
    await wait(400);
    expect(posts).toBe(0);
    engine.dispose();
  });

  it("posts nothing while a steady signal does not change", async () => {
    const ctx = fresh();
    await loadMeters(ctx);
    const engine = new AudioEngine(ctx);
    const meter = engine.meter(constant(ctx, 0.25));
    await until(meter, (l) => l[0]!.peak > 0);
    await wait(150); // the first interval may still be filling
    let posts = 0;
    meter.subscribe(() => posts++);
    await wait(500);
    expect(posts).toBe(0);
    engine.dispose();
  });

  it("reports every voice of a voices jack, and `voices` limits how many", async () => {
    const ctx = fresh();
    await Poly.load(ctx);
    const engine = new AudioEngine(ctx);
    const poly = new Poly(ctx, { voices: 4 });
    const all = engine.meter(poly.jacks.out);
    expect(all.value).toHaveLength(4);
    const two = engine.meter(poly.jacks.out, { voices: 2 });
    const levels = await until(all, (l) => l.length === 4 && l[3]!.peak > 0);
    for (let v = 0; v < 4; v++) expect(levels[v]!.peak).toBeCloseTo((v + 1) * 0.1, 5);
    const limited = await until(two, (l) => l[0]!.peak > 0);
    expect(limited).toHaveLength(2);
    // the module itself is a target: its first output
    const viaModule = engine.meter(poly);
    expect((await until(viaModule, (l) => l.length === 4 && l[0]!.peak > 0))[2]!.peak).toBeCloseTo(0.3, 5);
    poly.dispose();
    engine.dispose();
  });

  it("follows the module's activeVoices unless `voices` pins the count", async () => {
    const ctx = fresh();
    await Poly.load(ctx);
    await loadMeters(ctx);
    const engine = new AudioEngine(ctx);
    const poly = new Poly(ctx, { voices: 4 });
    const followed = engine.meter(poly.jacks.out);
    const pinned = engine.meter(poly.jacks.out, { voices: 3 });
    await until(followed, (l) => l.length === 4 && l[3]!.peak > 0);
    poly.activeVoices = 2;
    const two = await until(followed, (l) => l.length === 2 && l[1]!.peak > 0);
    expect(two[1]!.peak).toBeCloseTo(0.2, 5);
    expect(pinned.value).toHaveLength(3);
    poly.activeVoices = 4;
    expect((await until(followed, (l) => l.length === 4 && l[3]!.peak > 0))[3]!.peak).toBeCloseTo(0.4, 5);
    poly.dispose();
    engine.dispose();
  });

  it("shares one worklet node among taps and frees it when the last tap goes", async () => {
    const ctx = fresh();
    await loadMeters(ctx);
    const created: unknown[] = [];
    const Original = globalThis.AudioWorkletNode;
    globalThis.AudioWorkletNode = class extends Original {
      constructor(...args: ConstructorParameters<typeof Original>) {
        super(...args);
        created.push(this);
      }
    } as typeof AudioWorkletNode;
    try {
      const engine = new AudioEngine(ctx);
      const src = constant(ctx, 0.5);
      const meters = Array.from({ length: 40 }, () => engine.meter(src));
      expect(created).toHaveLength(0); // nobody reads them yet: nothing is tapped
      meters.forEach((m) => m.value);
      expect(created).toHaveLength(2); // 32 taps per node
      await until(meters[39]!, (l) => l[0]!.peak > 0);
      for (const m of meters) m.dispose();
      const again = engine.meter(src);
      again.value;
      expect(created).toHaveLength(3); // the emptied banks were released; a new tap makes a new node
      await until(again, (l) => l[0]!.peak > 0);
      engine.dispose();
    } finally {
      globalThis.AudioWorkletNode = Original;
    }
  });

  it("stops reporting once disposed, and the engine disposes its meters", async () => {
    const ctx = fresh();
    await loadMeters(ctx);
    const engine = new AudioEngine(ctx);
    const gain = new GainNode(ctx);
    constant(ctx, 0.5).connect(gain);
    const meter = engine.meter(gain);
    await until(meter, (l) => l[0]!.peak > 0);
    meter.dispose();
    meter.dispose();
    const frozen = meter.value;
    gain.gain.value = 0.1;
    await wait(200);
    expect(meter.value).toBe(frozen);
    const other = engine.meter(gain);
    await until(other, (l) => l[0]!.peak > 0);
    engine.dispose();
    const kept = other.value;
    await wait(150);
    expect(other.value).toBe(kept);
  });

  it("refuses options out of range and a target without an output", () => {
    const ctx = fresh();
    const engine = new AudioEngine(ctx);
    const node = new GainNode(ctx);
    expect(() => engine.meter(node, { rate: 0 })).toThrow("meter: rate must be from 1 to 120");
    expect(() => engine.meter(node, { decay: 0 })).toThrow("meter: decay must be a positive");
    expect(() => engine.meter(node, { voices: 0 })).toThrow("meter: voices must be a whole number from 1 to 16");
    engine.dispose();
    expect(() => engine.meter(node)).toThrow();
  });
});
