import { describe, expect, it } from "vitest";
import { createEngine, defineModule, jack, VoiceMix, type GraphEdge } from "../src";

// A voices source: voice v is (v + 1) * 0.1.
const Poly = defineModule({
  type: "mixpoly",
  title: "Poly",
  params: {},
  jacks: { out: jack.audioOut({ voices: true }) },
  build: ({ context, jacks, voices }) => {
    const merger = new ChannelMergerNode(context, { numberOfInputs: voices });
    for (let v = 0; v < voices; v++) {
      const c = new ConstantSourceNode(context, { offset: (v + 1) * 0.1 });
      c.start();
      c.connect(merger, 0, v);
    }
    merger.connect(jacks.out);
  },
});

/** Renders the stereo output of a VoiceMix fed by `voices` voices; returns the last sample of left and right. */
async function mix(voices: number, options: { level?: number; spread?: number; mono?: number; fed?: number } = {}): Promise<[number, number]> {
  const ctx = new OfflineAudioContext(2, 1024, 48000);
  await VoiceMix.load(ctx);
  await Poly.load(ctx);
  const m = new VoiceMix(ctx, { voices, params: { level: options.level ?? 1, spread: options.spread ?? 0 } });
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  m.jacks.left.node.connect(merger, 0, 0);
  m.jacks.right.node.connect(merger, 0, 1);
  merger.connect(ctx.destination);
  const edges: GraphEdge[] = [];
  if (options.fed !== 0) edges.push([new Poly(ctx, { voices }).jacks.out, m.jacks.in]);
  if (options.mono !== undefined) {
    const c = new ConstantSourceNode(ctx, { offset: options.mono });
    c.start();
    edges.push([c, m.jacks.in]);
  }
  createEngine(() => ({}), { context: ctx as unknown as AudioContext }).core.defineGraph(() => edges);
  const out = await ctx.startRendering();
  return [out.getChannelData(0)[1023]!, out.getChannelData(1)[1023]!];
}

describe("VoiceMix", () => {
  it("sums every voice into both channels at unity when spread is 0", async () => {
    const [l, r] = await mix(4);
    expect(l).toBeCloseTo(1.0, 5);
    expect(r).toBeCloseTo(1.0, 5);
  });

  it("scales both channels by level", async () => {
    const [l, r] = await mix(4, { level: 0.5 });
    expect(l).toBeCloseTo(0.5, 5);
    expect(r).toBeCloseTo(0.5, 5);
  });

  it("spreads voice 1 to the left and the last voice to the right, keeping the near side at full level", async () => {
    // pan of voice v is spread * (2v / (n - 1) - 1); left gain min(1, 1 - pan), right gain min(1, 1 + pan)
    const [l, r] = await mix(4, { spread: 1 });
    expect(l).toBeCloseTo(0.1 + 0.2 + 0.3 * (2 / 3), 5);
    expect(r).toBeCloseTo(0.2 * (2 / 3) + 0.3 + 0.4, 5);
  });

  it("spreads by the amount of spread", async () => {
    const [l, r] = await mix(2, { spread: 0.5 });
    // voices at pan -0.5 and +0.5
    expect(l).toBeCloseTo(0.1 + 0.2 * 0.5, 5);
    expect(r).toBeCloseTo(0.1 * 0.5 + 0.2, 5);
  });

  it("puts a single voice in the centre whatever the spread", async () => {
    const [l, r] = await mix(1, { spread: 1 });
    expect(l).toBeCloseTo(0.1, 5);
    expect(r).toBeCloseTo(0.1, 5);
  });

  it("copies a mono cable to every voice before it sums", async () => {
    const [l, r] = await mix(3, { fed: 0, mono: 0.5 });
    expect(l).toBeCloseTo(1.5, 5);
    expect(r).toBeCloseTo(1.5, 5);
  });

  it("is exact for any voice count", async () => {
    for (const n of [3, 5, 7, 9, 16]) {
      const [l, r] = await mix(n);
      expect(l).toBeCloseTo((0.1 * n * (n + 1)) / 2, 4);
      expect(r).toBeCloseTo((0.1 * n * (n + 1)) / 2, 4);
    }
  });

  it("describes itself with a voices input and a left and right output", () => {
    const d = VoiceMix.describe();
    expect(d.type).toBe("voice-mix");
    expect(d.jacks.in).toMatchObject({ direction: "in", voices: true });
    expect(d.jacks.left).toMatchObject({ direction: "out" });
    expect(d.jacks.right).toMatchObject({ direction: "out" });
    expect(Object.keys(d.params)).toEqual(["level", "spread"]);
  });
});
