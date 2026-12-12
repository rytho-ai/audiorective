import { describe, expect, it } from "vitest";
import { PitchShift } from "../src";
import { CLICK_THRESHOLD, measureClicks } from "./helpers/clickMeter";
import { cents, peakHz } from "./helpers/pitchMeasure";
import { renderEffect, sine } from "./helpers/render";

// The granular engine joins grains with a crossfade between two swept delay lines. A join is a click when the output
// has an edge that does not belong to the signal. `measureClicks` (helpers/clickMeter.ts) finds those orphan edges
// on a periodic signal; the controls below show it flags a step and leaves the dry signals alone, so a "no clicks"
// result is a measurement, not blindness. Orphan height is in full-scale units (1.0).
//
// Measured before the fix (peak orphan height, 48 kHz): see the TABLE lines this file logs. The harmonic tone reached
// 0.25 at -2 semitones and 0.2 at -5, 0.42 on a shift that changes sign; after, every cell is 0.06 or less.

const SR = 48000;
const SECONDS = 6;
/** Skip the first second: the grains fill their delay lines, and a shift that starts at 0 is not under test. */
const FROM = 1;

/** 20 harmonics at 1/h: a sharp, edge-rich tone with f0 = 200 Hz. */
function harmonic(): Float32Array {
  const x = new Float32Array(SR * SECONDS);
  for (let h = 1; h <= 20; h++) for (let i = 0; i < x.length; i++) x[i]! += (0.4 / h) * Math.sin((2 * Math.PI * 200 * h * i) / SR);
  return x;
}

/** A voiced vowel with vibrato (140 Hz, 5.5 Hz, +/-3 percent): a glottal-flow derivative, whose sharp closure leaves a steep edge every period, through three formants. */
function vowel(): Float32Array {
  const n = SR * SECONDS;
  const flow = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase = (phase + (140 * (1 + 0.03 * Math.sin((2 * Math.PI * 5.5 * i) / SR))) / SR) % 1;
    flow[i] = phase < 0.6 ? Math.sin((Math.PI * phase) / 0.6) ** 2 : 0;
  }
  const x = new Float32Array(n);
  for (let i = 1; i < n; i++) x[i] = flow[i]! - flow[i - 1]!;
  for (const [fc, bw] of [
    [700, 400],
    [1200, 500],
    [2600, 700],
  ] as const) {
    const r = Math.exp((-Math.PI * bw) / SR);
    const c1 = 2 * r * Math.cos((2 * Math.PI * fc) / SR);
    const c2 = -r * r;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < n; i++) {
      const y = (1 - r) * x[i]! + c1 * y1 + c2 * y2;
      y2 = y1;
      y1 = y;
      x[i] = y;
    }
  }
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return x.map((v) => (0.6 * v) / peak);
}

const signals = { harmonic: harmonic(), vowel: vowel() };

async function shifted(dry: Float32Array, start: number, steps: { at: number; to: number }[] = []): Promise<Float32Array> {
  const { L } = await renderEffect<PitchShift>((ctx) => new PitchShift(ctx, { pitch: start }), {
    sampleRate: SR,
    seconds: SECONDS,
    input: [dry],
    steps: steps.map(({ at, to }) => ({ at, run: (fx) => (fx.params.pitch.value = to) })),
  });
  return L;
}

describe("PitchShift (granular) click measurement controls", () => {
  for (const [name, dry] of Object.entries(signals)) {
    it(`${name}: the dry signal is not flagged`, () => {
      expect(measureClicks(dry, SR, FROM).peak).toBeLessThan(0.02);
    });
    it(`${name}: a 0.2 step injected into the dry signal is flagged`, () => {
      const hit = dry.slice();
      for (let i = 3 * SR; i < hit.length; i++) hit[i]! += 0.2;
      const r = measureClicks(hit, SR, FROM);
      expect(r.peak).toBeGreaterThan(0.15);
      expect(r.at).toBeCloseTo(3, 1);
    });
  }
});

describe("PitchShift (granular) joins", () => {
  const shifts = [-12, -7, -5, -2, -0.5, 0.5, 3, 7, 12];
  for (const [name, dry] of Object.entries(signals)) {
    it(`${name}: a constant shift stays under ${CLICK_THRESHOLD} orphan height (${shifts.join(", ")} semitones)`, async () => {
      const peaks: number[] = [];
      for (const st of shifts) peaks.push(measureClicks(await shifted(dry, st), SR, FROM).peak);
      const row = shifts.map((st, i) => `${st}:${peaks[i]!.toFixed(3)}`).join(" ");
      console.info(`TABLE constant shift orphan peak, ${name}: ${row}`);
      expect(Math.max(...peaks), row).toBeLessThan(CLICK_THRESHOLD);
    });

    it(`${name}: steps of shift, through zero and across it, stay under ${CLICK_THRESHOLD}`, async () => {
      const steps = [
        { at: 1.5, to: 5 },
        { at: 2.5, to: -4 },
        { at: 3.5, to: 3 },
        { at: 4.5, to: -2 },
        { at: 5.2, to: -6 },
      ];
      const r = measureClicks(await shifted(dry, 0, steps), SR, FROM);
      console.info(`TABLE shift steps orphan peak, ${name}: ${r.peak.toFixed(3)} at ${r.at.toFixed(2)} s`);
      expect(r.peak, `at ${r.at.toFixed(2)} s`).toBeLessThan(CLICK_THRESHOLD);
    });

    it(`${name}: a glide from -7 to +7 semitones and back, in 20 ms JS-rate steps, stays under ${CLICK_THRESHOLD}`, async () => {
      const steps: { at: number; to: number }[] = [];
      for (let t = 1; t < 5; t += 0.02) steps.push({ at: t, to: -7 + 14 * (1 - Math.abs(1 - (t - 1) / 2)) });
      const r = measureClicks(await shifted(dry, -7, steps), SR, FROM);
      console.info(`TABLE glide orphan peak, ${name}: ${r.peak.toFixed(3)} at ${r.at.toFixed(2)} s`);
      expect(r.peak, `at ${r.at.toFixed(2)} s`).toBeLessThan(CLICK_THRESHOLD);
    });
  }
});

describe("PitchShift (granular) realised shift", () => {
  it("is within 5 cents of the request at every shift, up and down", async () => {
    const row: string[] = [];
    for (const st of [-12, -7, -5, -1, 1, 3, 7, 12]) {
      const L = await shifted(sine(300, SECONDS, SR) as Float32Array, st);
      const want = 300 * 2 ** (st / 12);
      const c = cents(peakHz(L.subarray(SR), SR, want * 0.5, want * 1.6), want);
      row.push(`${st}:${c.toFixed(1)}`);
      expect(Math.abs(c), `${st} semitones`).toBeLessThan(5);
    }
    console.info(`TABLE realised cents error: ${row.join(" ")}`);
  });
});
