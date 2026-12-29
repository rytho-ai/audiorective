import { it, expect, describe } from "vitest";
import { Keys } from "../src/piano-model.js";

const energy = (x) => x.reduce((sum, v) => sum + v * v, 0);
describe.each([44100, 48000])("Piano at %i Hz", (sr) => {
  const play = (p, t) => {
    const l = new Float32Array(Math.round(sr * t)),
      r = new Float32Array(l.length);
    p.processStereo(l, r, 0, l.length);
    for (const x of [l, r]) expect(x.every(Number.isFinite)).toBe(true);
    return l;
  };
  it("gives the same hammer stroke progressively more high frequencies", () => {
    const k = new Keys(sr);
    const brightness = ["felt", "studio", "bright"].map((value, id) => {
      k.event({ type: "tone", value });
      k.event({ type: "on", midi: 60, id, velocity: 0.8 });
      const x = play(k, 0.2);
      k.event({ type: "hush" });
      play(k, 0.25);
      expect(energy(x)).toBeGreaterThan(0.1);
      return energy(x.slice(1).map((v, i) => v - x[i])) / energy(x);
    });
    expect(brightness[1]).toBeGreaterThan(1.5 * brightness[0]);
    expect(brightness[2]).toBeGreaterThan(1.5 * brightness[1]);
  });
  it("holds released strings under the pedal and damps them on lift", () => {
    const k = new Keys(sr);
    const pedal = (value) => k.event({ type: "set", key: "pedal", value });
    pedal(1);
    k.event({ type: "on", midi: 57, id: 1, velocity: 0.76 });
    play(k, 0.11);
    k.event({ type: "off", id: 1 });
    k.event({ type: "tone", value: "felt" });
    const held = energy(play(k, 0.65).slice(-4096));
    expect(held).toBeGreaterThan(0.001);
    pedal(0);
    expect(energy(play(k, 0.65).slice(-4096))).toBeLessThan(0.01 * held);
  });
});
