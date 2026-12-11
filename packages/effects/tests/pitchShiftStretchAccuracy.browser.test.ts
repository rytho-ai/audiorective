import { describe, expect, it } from "vitest";
import { PitchShift } from "../src";
import { cents, peakHz } from "./helpers/pitchMeasure";

// The stretch engine realises a requested shift only to within a fraction of its analysis bin (1 / blockMs), and
// the error depends on where the shifted partial falls between bins, not on the requested amount. These tests
// measure that error through `PitchShift` itself (docs/effects.md, "Stretch accuracy") and pin its envelope.

const SR = 48000;
const SECONDS = 8;
const F0 = 266;

function signal(kind: "sine" | "harmonic", f0: number): Float32Array {
  const out = new Float32Array(SR * SECONDS);
  const harmonics = kind === "sine" ? 1 : 24;
  for (let h = 1; h <= harmonics; h++) {
    const amp = kind === "sine" ? 0.5 : 0.2 / h;
    for (let i = 0; i < out.length; i++) out[i]! += amp * Math.sin((2 * Math.PI * f0 * h * i) / SR);
  }
  return out;
}

/** Error in cents of the realised fundamental against the requested shift, measured on the steady tail. */
async function bias(kind: "sine" | "harmonic", f0: number, semitones: number, blockMs: number): Promise<number> {
  const ctx = new OfflineAudioContext(1, SR * SECONDS, SR);
  const fx = new PitchShift(ctx, { engine: "stretch", pitch: semitones, stretch: { blockMs } });
  await fx.ready;
  const buffer = ctx.createBuffer(1, SR * SECONDS, SR);
  buffer.copyToChannel(signal(kind, f0) as Float32Array<ArrayBuffer>, 0);
  const source = new AudioBufferSourceNode(ctx, { buffer });
  source.connect(fx.input);
  fx.output.connect(ctx.destination);
  source.start();
  const tail = (await ctx.startRendering()).getChannelData(0).subarray(SR * 3);
  fx.dispose(); // a page that leaks one worklet node per render stalls after about a hundred
  const want = f0 * 2 ** (semitones / 12);
  return cents(peakHz(tail, SR, want * 0.8, want * 1.2), want);
}

describe("PitchShift (stretch) realised shift", () => {
  it("the measurement itself resolves a steady 440.37 Hz sine to well under a cent", () => {
    const n = 1 << 16;
    const x = new Float32Array(n).map((_, i) => Math.sin((2 * Math.PI * 440.37 * i) / SR));
    expect(Math.abs(cents(peakHz(x, SR, 400, 480), 440.37))).toBeLessThan(0.2);
  });

  // Measured at 266 Hz, +30 and -50 cents. The bound per block is the measured worst case plus margin: the point
  // is that a user can rely on it, not that the engine reaches it exactly.
  const envelope: Record<number, number> = { 20: 45, 40: 32, 80: 10 };
  for (const blockMs of [20, 40, 80] as const) {
    it(`blockMs ${blockMs}: +30 and -50 cents on a sine and a harmonic tone stay within ${envelope[blockMs]} cents`, async () => {
      const row: Record<string, number> = {};
      for (const kind of ["sine", "harmonic"] as const) {
        for (const semitones of [0.3, -0.5]) row[`${kind} ${semitones > 0 ? "+" : ""}${semitones * 100}c`] = await bias(kind, F0, semitones, blockMs);
      }
      console.info(
        `TABLE blockMs ${blockMs}: ${Object.entries(row)
          .map(([k, v]) => `${k} ${v.toFixed(1)}`)
          .join(" | ")}`,
      );
      for (const err of Object.values(row)) expect(Math.abs(err)).toBeLessThan(envelope[blockMs]!);
    }, 60000);
  }

  it("does not get worse with a longer block", async () => {
    const e = async (blockMs: number) => Math.abs(await bias("sine", F0, -0.5, blockMs));
    expect(await e(80)).toBeLessThan(await e(40));
  }, 60000);

  // Opt-in sweep that produced the table in docs/effects.md, one cell per run (a page that renders about a hundred
  // worklet contexts stalls, so each blockMs and signal gets its own run):
  //   VITE_ACCURACY_SWEEP=40:sine pnpm --filter @audiorective/effects exec vitest run pitchShiftStretchAccuracy
  const sweep = /^(\d+):(sine|harmonic)$/.exec(String((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_ACCURACY_SWEEP ?? ""));
  it.skipIf(!sweep)(
    "sweeps fundamentals 130-440 Hz and shifts of 0.3-3.4 semitones",
    async () => {
      const blockMs = Number(sweep![1]);
      const kind = sweep![2] as "sine" | "harmonic";
      const errs: number[] = [];
      for (const f0 of [130, 196, 266, 330, 440])
        for (const st of [0.3, -0.5, 1.7, -1.3, 0.8, -2.6, 2.2, -3.4]) errs.push(Math.abs(await bias(kind, f0, st, blockMs)));
      console.info(
        `SWEEP blockMs ${blockMs} ${kind}: mean ${(errs.reduce((a, b) => a + b, 0) / errs.length).toFixed(1)} max ${Math.max(...errs).toFixed(1)}`,
      );
    },
    300000,
  );
});
