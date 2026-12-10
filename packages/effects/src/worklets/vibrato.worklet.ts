import { DELAY_LINE_SOURCE } from "../internal/delay-line";

export const VIBRATO_WORKLET_NAME = "audiorective-vibrato";

// A vibrato: a short delay line whose delay is swept by a sine LFO, so the pitch of the delayed signal moves and nothing else does. One input,
// one output, as many channels as the input carries (the channels share one LFO). `processorOptions.centre`: the resting delay, in samples.
// The delay is centre + A * sin(phase). Its rate of change is the pitch bend, so a peak deviation of `depth` cents at `rate` Hz needs
// A = (2^(depth/1200) - 1) / (2 * pi * rate) seconds; A is computed per sample from the smoothed rate and depth, so the cents stay right while
// either one moves. A is capped at the centre delay (a low rate with a deep depth tops out there instead of reading before the signal).
// `rate` (Hz) and `depth` (cents) are k-rate and glide with a 10 ms time constant; the LFO phase never jumps, so a change cannot click.
export const VIBRATO_WORKLET = /* js */ `
${DELAY_LINE_SOURCE}
class VibratoProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "rate", defaultValue: 5, minValue: 0.05, maxValue: 40, automationRate: "k-rate" },
      { name: "depth", defaultValue: 30, minValue: 0, maxValue: 1200, automationRate: "k-rate" },
    ];
  }
  constructor(options) {
    super();
    this.centre = options.processorOptions.centre;
    this.mask = ringSize(Math.ceil(2 * this.centre) + 8) - 1;
    this.lines = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new Float64Array(this.mask + 1));
    this.glide = 1 - Math.exp(-1 / (0.01 * sampleRate));
    this.rate = -1;
    this.depth = 0;
    this.phase = 0;
    this.t = 0;
    this.disposed = false;
    this.port.onmessage = (e) => {
      if (e.data && e.data.dispose) {
        this.disposed = true;
        this.port.close();
      }
    };
  }
  process(inputs, outputs, p) {
    if (this.disposed) return false;
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const input = inputs[0] || [];
    const n = output[0].length;
    const mask = this.mask, centre = this.centre;
    if (this.rate < 0) {
      this.rate = p.rate[0];
      this.depth = p.depth[0];
    }
    for (let i = 0; i < n; i++) {
      this.rate += (p.rate[0] - this.rate) * this.glide;
      this.depth += (p.depth[0] - this.depth) * this.glide;
      const rate = this.rate < 0.05 ? 0.05 : this.rate;
      let a = ((Math.pow(2, this.depth / 1200) - 1) * sampleRate) / (2 * Math.PI * rate);
      a = a > centre ? centre : a;
      const delay = centre + a * Math.sin(2 * Math.PI * this.phase);
      this.phase += rate / sampleRate;
      if (this.phase >= 1) this.phase -= 1;
      const t = this.t;
      for (let c = 0; c < output.length; c++) {
        const line = this.lines[c];
        line[t & mask] = input[c] ? input[c][i] : 0;
        output[c][i] = tap(line, mask, t, delay, t);
      }
      this.t = t + 1;
    }
    return true;
  }
}
registerProcessor(${JSON.stringify(VIBRATO_WORKLET_NAME)}, VibratoProcessor);
`;
