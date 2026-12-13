import { describe, expect, test } from "vitest";
import { scanClicks } from "@audiorective/devtools";
import { CLICK_EXCESS, clickReport } from "../src/engine/click-meter";

const SR = 48000;

/** A steep, voice-like signal: 24 harmonics at 1/k, a slow vibrato and a fractional period (so edges never repeat on the same sample). */
function voice(seconds: number, f0 = 262.7, vibratoHz = 5.5, depth = 0.01): Float32Array {
  const n = Math.round(seconds * SR);
  const x = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const f = f0 * (1 + depth * Math.sin((2 * Math.PI * vibratoHz * i) / SR));
    phase += f / SR;
    let s = 0;
    for (let k = 1; k <= 24; k++) s += Math.sin(2 * Math.PI * k * phase) / k;
    x[i] = 0.5 * s;
  }
  return x;
}

const jump = (x: Float32Array) => {
  let m = 0;
  for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
};
/** The old click ratio: largest sample-to-sample jump of the output over that of the dry input. */
const oldRatio = (out: Float32Array, dry: Float32Array) => jump(out) / jump(dry);

const delayed = (x: Float32Array, d: number) => {
  const y = new Float32Array(x.length);
  y.set(x.subarray(0, x.length - d), d);
  return y;
};
const withStep = (x: Float32Array, at: number, amp: number) => {
  const y = x.slice();
  for (let i = at; i < y.length; i++) y[i]! += amp;
  return y;
};

describe("click-meter on a steep voice", () => {
  const dry = voice(1.5);
  const lat = 1920;
  const out = delayed(dry, lat); // an ideal shifter: the voice, late
  const positions = [30000, 41000, 47777, 52000, 58123];

  test("negative control: the untouched output has no excess", () => {
    const r = scanClicks(out, { sampleRate: SR, dry: { samples: dry, latencySamples: lat, spreadSamples: lat }, startSeconds: 6000 / SR });
    expect(r.peak).toBeLessThan(0.02);
    expect(clickReport(out, dry, SR, lat, lat).verdict).toBe("none");
  });

  test("positive control: a 0.4 step is flagged everywhere while the old click ratio still reads about 1", () => {
    for (const p of positions) {
      const y = withStep(out, p, 0.4);
      expect(oldRatio(y, dry)).toBeLessThan(1.5); // blind: the voice's own edge is steeper than the step
      const r = clickReport(y, dry, SR, lat, lat);
      expect(r.verdict).toBe("click");
      expect(r.excess).toBeGreaterThan(CLICK_EXCESS);
      expect(Math.abs(r.at_s * SR - p)).toBeLessThan(400);
    }
  });

  test("a one-sample spike is flagged too", () => {
    const y = out.slice();
    y[40001]! += 0.4;
    expect(clickReport(y, dry, SR, lat, lat).verdict).toBe("click");
  });

  test("a hard switch between two pitches is an orphan edge", () => {
    const a = delayed(voice(1.5, 262.7), lat);
    const b = delayed(voice(1.5, 277.4), lat);
    const y = a.slice();
    y.set(b.subarray(50000), 50000);
    const refs = [a, b];
    expect(scanClicks(y, { sampleRate: SR, references: refs, startSeconds: 6000 / SR }).peak).toBeGreaterThan(0.05);
    expect(scanClicks(a, { sampleRate: SR, references: [b], startSeconds: 6000 / SR }).peak).toBeLessThan(0.02);
  });

  test("steps are orphans, not edges: twin edges one period away cancel", () => {
    const peaks = scanClicks(out, { sampleRate: SR }).perFrame;
    const settled = Array.from(peaks).slice(60);
    expect(Math.max(...settled)).toBeLessThan(0.02);
  });
});
