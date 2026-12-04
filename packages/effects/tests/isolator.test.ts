import { describe, expect, it } from "vitest";
import { Filter } from "../src";

// Mirrors the "Three-band isolator with kill" recipe in docs/effects.md.
function createIsolator(ctx: BaseAudioContext, lowHz = 250, highHz = 2500) {
  const BUTTERWORTH_DB = 20 * Math.log10(Math.SQRT1_2); // lowpass/highpass Q in dB; two stages in series make an LR4 corner
  const lr4 = (type: "lowpass" | "highpass", frequency: number) => new Filter(ctx, { type, frequency, rolloff: -24, Q: BUTTERWORTH_DB });

  const input = new GainNode(ctx);
  const output = new GainNode(ctx);
  const gains = { low: new GainNode(ctx), mid: new GainNode(ctx), high: new GainNode(ctx) };

  const belowHigh = lr4("lowpass", highHz);
  const high = lr4("highpass", highHz);
  const low = lr4("lowpass", lowHz);
  const mid = lr4("highpass", lowHz);
  // the high band never crosses the low split, so give it that crossover's phase shift: a 2nd-order allpass at the same corner
  const align = new Filter(ctx, { type: "allpass", frequency: lowHz, Q: Math.SQRT1_2 });

  input.connect(belowHigh.input);
  input.connect(high.input);
  belowHigh.output.connect(low.input);
  belowHigh.output.connect(mid.input);
  high.output.connect(align.input);
  low.output.connect(gains.low).connect(output);
  mid.output.connect(gains.mid).connect(output);
  align.output.connect(gains.high).connect(output);

  return { input, output, gains, dispose: () => [belowHigh, high, low, mid, align].forEach((f) => f.dispose()) };
}

const centre = { low: 50, mid: Math.sqrt(250 * 2500), high: 10000 };

/** Level of a sine through the isolator relative to the sine itself, in dB. */
async function levelDb(hz: number, setup: (iso: ReturnType<typeof createIsolator>) => void = () => {}): Promise<number> {
  const ctx = new OfflineAudioContext(1, 44100, 44100);
  const iso = createIsolator(ctx);
  setup(iso);
  const osc = new OscillatorNode(ctx, { frequency: hz });
  osc.connect(iso.input);
  iso.output.connect(ctx.destination);
  osc.start();
  const d = (await ctx.startRendering()).getChannelData(0);
  let sum = 0;
  for (let i = d.length / 2; i < d.length; i++) sum += d[i]! * d[i]!;
  return 20 * Math.log10(Math.sqrt(sum / (d.length / 2)) / Math.SQRT1_2);
}

describe("three-band isolator recipe", () => {
  it("sums flat within 0.1 dB with every gain at 1", async () => {
    for (const hz of [40, 100, 250, 500, 800, 1500, 2500, 4000, 10000]) expect(Math.abs(await levelDb(hz)), `${hz} Hz`).toBeLessThan(0.1);
  });

  it.each(["low", "mid", "high"] as const)("kill on %s: the band's own centre falls and the other bands stay", async (band) => {
    const killed = await levelDb(centre[band], (iso) => (iso.gains[band].gain.value = 0));
    expect(killed).toBeLessThan(band === "mid" ? -30 : -50);
    for (const other of (["low", "mid", "high"] as const).filter((b) => b !== band)) {
      expect(await levelDb(centre[other], (iso) => (iso.gains[band].gain.value = 0)), `${other} stays`).toBeGreaterThan(-1.5);
    }
  });
});
