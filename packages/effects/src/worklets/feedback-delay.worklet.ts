import { DELAY_LINE_SOURCE } from "../internal/delay-line";

export const FEEDBACK_DELAY_WORKLET_NAME = "audiorective-feedback-delay";

// A delay line with feedback that runs at the sample, so every repeat lands exactly `delayTime` after the one before (a native DelayNode in a
// feedback loop adds a render quantum, 128 samples, on every pass). One input, one output, two channels.
// `processorOptions`: `maxDelay` (seconds) and `pingPong` (false: each channel has its own line, true: the input is summed to mono, enters the
// left line and the repeats alternate left and right).
// Params: `delayTime` (seconds, a-rate; glides with a 15 ms time constant on top of the AudioParam's own smoothing), `feedback` (0..1, a-rate;
// capped at 0.999 so the loop always decays), `tone` (Hz, k-rate; one-pole low-pass in the loop, 20000 and above is a plain wire).
// In the loop: tone low-pass, then a 5 Hz DC blocker, so a DC offset cannot build up. The loop reads back delayTime minus the tone filter's low-frequency
// delay, so the spacing holds with the filter in. The loop reads at least one sample back, and the output tap reads after the write, so `delayTime` 0 with no feedback is a plain wire.
export const FEEDBACK_DELAY_WORKLET = /* js */ `
${DELAY_LINE_SOURCE}
const MAX_FEEDBACK = 0.999;
class FeedbackDelayProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "delayTime", defaultValue: 0.25, minValue: 0, maxValue: 60, automationRate: "a-rate" },
      { name: "feedback", defaultValue: 0.35, minValue: 0, maxValue: 1, automationRate: "a-rate" },
      { name: "tone", defaultValue: 20000, minValue: 20, maxValue: 24000, automationRate: "k-rate" },
    ];
  }
  constructor(options) {
    super();
    const o = options.processorOptions;
    this.pingPong = !!o.pingPong;
    this.maxSamples = Math.floor(o.maxDelay * sampleRate);
    this.mask = ringSize(this.maxSamples + 8) - 1;
    this.lines = [0, 1].map(() => new Float64Array(this.mask + 1));
    this.lp = new Float64Array(2);
    this.dcX = new Float64Array(2);
    this.dcY = new Float64Array(2);
    this.dcR = 1 - (2 * Math.PI * 5) / sampleRate;
    this.glide = 1 - Math.exp(-1 / (0.015 * sampleRate));
    this.d = -1;
    this.t = 0;
    this.disposed = false;
    this.port.onmessage = (e) => {
      if (e.data && e.data.dispose) {
        this.disposed = true;
        this.port.close();
      }
    };
  }
  // The loop's feedback path for line c: tone low-pass, DC blocker, gain.
  loop(c, v, cTone, fb) {
    if (!(v === v) || v > 1e6 || v < -1e6) v = 0;
    this.lp[c] += cTone * (v - this.lp[c]);
    const y = this.lp[c] - this.dcX[c] + this.dcR * this.dcY[c];
    this.dcX[c] = this.lp[c];
    this.dcY[c] = y;
    return fb * y;
  }
  process(inputs, outputs, p) {
    if (this.disposed) return false;
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const n = out[0].length;
    const inp = inputs[0] || [];
    const zero = null;
    const inL = inp[0] || zero;
    const inR = inp[1] || inL;
    const outL = out[0];
    const outR = out[1] || out[0];
    const dt = p.delayTime, fbp = p.feedback;
    const cTone = p.tone[0] >= 19999 ? 1 : 1 - Math.exp((-2 * Math.PI * p.tone[0]) / sampleRate);
    // The tone filter delays what passes through it by (1 - c) / c samples at low frequencies; the loop reads that much earlier, so a repeat that
    // went through the filter still lands a whole delayTime after the one before.
    const lag = (1 - cTone) / cTone;
    const lines = this.lines, mask = this.mask;
    for (let i = 0; i < n; i++) {
      let target = (dt.length > 1 ? dt[i] : dt[0]) * sampleRate;
      target = target < 0 ? 0 : target > this.maxSamples ? this.maxSamples : target;
      if (this.d < 0) this.d = target;
      this.d += (target - this.d) * this.glide;
      if (Math.abs(target - this.d) < 1e-4) this.d = target;
      const d = this.d, back = d - lag < 1 ? 1 : d - lag;
      let fb = fbp.length > 1 ? fbp[i] : fbp[0];
      fb = fb > MAX_FEEDBACK ? MAX_FEEDBACK : fb < 0 ? 0 : fb;
      const t = this.t, a = lines[0], b = lines[1];
      const xl = inL ? inL[i] : 0, xr = inR ? inR[i] : 0;
      if (this.pingPong) {
        const fromR = this.loop(1, tap(b, mask, t, back, t - 1), cTone, fb);
        const fromL = this.loop(0, tap(a, mask, t, back, t - 1), cTone, fb);
        a[t & mask] = 0.5 * (xl + xr) + fromR;
        b[t & mask] = fromL;
      } else {
        a[t & mask] = xl + this.loop(0, tap(a, mask, t, back, t - 1), cTone, fb);
        b[t & mask] = xr + this.loop(1, tap(b, mask, t, back, t - 1), cTone, fb);
      }
      outL[i] = tap(a, mask, t, d, t);
      outR[i] = tap(b, mask, t, d, t);
      this.t = t + 1;
    }
    return true;
  }
}
registerProcessor(${JSON.stringify(FEEDBACK_DELAY_WORKLET_NAME)}, FeedbackDelayProcessor);
`;
