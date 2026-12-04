// engine/isolator.ts: the three-band isolator from docs/effects.md ("Three-band isolator with kill"), unchanged except for the type of the
// corner frequencies. Linkwitz-Riley crossovers made of `Filter` pairs (rolloff -24, Q = -3.0103 dB); a band is killed by gain 0.
// Documented measurements: flat within 0.1 dB from 40 Hz to 10 kHz at unity gains; a kill leaves -56 dB at 50 Hz (low), -34 dB at 790 Hz
// (mid), -55 dB at 10 kHz (high) with the 250 Hz / 2.5 kHz corners.
import { Filter } from "@audiorective/effects";

export interface Isolator {
  input: GainNode;
  output: GainNode;
  gains: { low: GainNode; mid: GainNode; high: GainNode };
  dispose(): void;
}

export function createIsolator(ctx: BaseAudioContext, lowHz = 250, highHz = 2500): Isolator {
  const BUTTERWORTH_DB = 20 * Math.log10(Math.SQRT1_2);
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
