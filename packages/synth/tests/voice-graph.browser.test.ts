import { describe, expect, it } from "vitest";
import { defineGraph } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { Env, Vca, Vco } from "../src";
import { cents, frequencyOf, RATE } from "./measure";

// A MidiToCv, Vco, Env and Vca wired with defineGraph and no rack: the modules speak the convention MidiToCv writes (1 per octave from C4, gates 0 or 1).
describe("synth modules in a defineGraph voice", () => {
  it("plays a note from MidiToCv at its pitch, shaped by the envelope, and is silent after the release", async () => {
    const ctx = new OfflineAudioContext(1, RATE * 2, RATE);
    await Promise.all([MidiToCv.load(ctx), Vco.load(ctx), Env.load(ctx), Vca.load(ctx)]);
    const keys = new MidiToCv(ctx, { voices: 2 });
    const vco = new Vco(ctx, { voices: 2 });
    const env = new Env(ctx, { voices: 2, params: { attack: 0.01, decay: 0.05, sustain: 0.8, release: 0.1 } });
    const vca = new Vca(ctx, { voices: 2, params: { level: 0, cv: 1 } });
    const sum = new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit", channelInterpretation: "discrete" });
    defineGraph(
      () => [
        [keys.jacks.pitch, vco.jacks.voct],
        [keys.jacks.gate, env.jacks.gate],
        [env.jacks.env, vca.jacks.cv],
        [vco.jacks.saw, vca.jacks.in],
        [vca.jacks.out.node as AudioNode, sum] as const,
        [sum, ctx.destination],
      ],
      { context: ctx },
    );
    keys.noteOn(69, { when: 0.2 }); // A4
    keys.noteOff(69, 1);
    const out = (await ctx.startRendering()).getChannelData(0);
    const held = out.slice(Math.round(0.4 * RATE), Math.round(0.9 * RATE));
    expect(Math.abs(cents(frequencyOf(held, RATE, 0, 0), 440))).toBeLessThan(2);
    const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    // voice 1 at sustain 0.8, mixed down to the mono destination with the silent voice 2: about 0.46
    expect(peak(held)).toBeGreaterThan(0.3);
    expect(peak(out.slice(0, Math.round(0.19 * RATE)))).toBe(0);
    expect(peak(out.slice(Math.round(1.6 * RATE)))).toBeLessThan(0.01);
  });
});
