export const BIT_CRUSHER_WORKLET_NAME = "audiorective-bit-crusher";

// Bit depth and sample-rate reduction. One input, one output, as many channels as the input carries.
// `bits` (1..16, k-rate) sets 2^(bits-1) steps either side of zero and glides with a 10 ms time constant, so a change moves the quantiser
// grid smoothly instead of jumping it; `downsample` (1..256, k-rate) holds each sample for that many frames (1 is no reduction).
// The hold position comes from the frame number (`currentFrame`), not a counter, so two renders of the same signal are identical.
export const BIT_CRUSHER_WORKLET = /* js */ `
class BitCrusherProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "bits", defaultValue: 8, minValue: 1, maxValue: 16, automationRate: "k-rate" },
      { name: "downsample", defaultValue: 4, minValue: 1, maxValue: 256, automationRate: "k-rate" },
    ];
  }
  constructor() {
    super();
    this.bits = -1;
    this.glide = 1 - Math.exp(-128 / (0.01 * sampleRate));
    this.held = [0, 0, 0, 0, 0, 0, 0, 0];
    this.slot = -1;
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
    const input = inputs[0];
    const n = output[0].length;
    const target = p.bits[0];
    if (this.bits < 0) this.bits = target;
    this.bits += (target - this.bits) * this.glide;
    const steps = Math.pow(2, this.bits - 1);
    const factor = p.downsample[0];
    for (let i = 0; i < n; i++) {
      const slot = Math.floor((currentFrame + i) / factor);
      const fresh = slot !== this.slot;
      this.slot = slot;
      for (let c = 0; c < output.length; c++) {
        if (fresh) this.held[c] = Math.round((input[c] ? input[c][i] : 0) * steps) / steps;
        output[c][i] = this.held[c];
      }
    }
    return true;
  }
}
registerProcessor(${JSON.stringify(BIT_CRUSHER_WORKLET_NAME)}, BitCrusherProcessor);
`;
