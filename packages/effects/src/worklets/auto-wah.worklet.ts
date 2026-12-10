export const AUTO_WAH_WORKLET_NAME = "audiorective-auto-wah";

// The control side of an auto-wah: an envelope follower with separate attack and release, mapped to a filter frequency. One input (the
// signal to follow), one one-channel output that carries a frequency in hertz for a native BiquadFilterNode's `frequency` AudioParam (whose
// own value is 0, so the sum is exactly this).
// level  = the larger |sample| of the input channels, followed with the attack time constant when it rises and the release one when it falls
// sweep  = clamp(level * sensitivity * 20, 0, 1)         (sensitivity 0 never moves the filter, 0.5 is fully open at a level of 0.1)
// output = baseFrequency * 2^(octaves * sweep)           (clamped to 0.45 of the sample rate)
// `attack` and `release` are time constants in seconds; sensitivity, baseFrequency and octaves glide with a 10 ms time constant.
export const AUTO_WAH_WORKLET = /* js */ `
class AutoWahProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "sensitivity", defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "attack", defaultValue: 0.01, minValue: 0.0001, maxValue: 5, automationRate: "k-rate" },
      { name: "release", defaultValue: 0.3, minValue: 0.0001, maxValue: 10, automationRate: "k-rate" },
      { name: "baseFrequency", defaultValue: 250, minValue: 20, maxValue: 10000, automationRate: "k-rate" },
      { name: "octaves", defaultValue: 3, minValue: 0, maxValue: 8, automationRate: "k-rate" },
    ];
  }
  constructor() {
    super();
    this.level = 0;
    this.smooth = null;
    this.glide = 1 - Math.exp(-128 / (0.01 * sampleRate));
    this.top = 0.45 * sampleRate;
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
    const out = outputs[0][0];
    if (!out) return true;
    const input = inputs[0] || [];
    const target = [p.sensitivity[0], p.baseFrequency[0], p.octaves[0]];
    if (!this.smooth) this.smooth = target.slice();
    for (let k = 0; k < 3; k++) this.smooth[k] += (target[k] - this.smooth[k]) * this.glide;
    const sens = this.smooth[0] * 20, base = this.smooth[1], oct = this.smooth[2];
    const up = 1 - Math.exp(-1 / (p.attack[0] * sampleRate));
    const down = 1 - Math.exp(-1 / (p.release[0] * sampleRate));
    let level = this.level;
    for (let i = 0; i < out.length; i++) {
      let x = 0;
      for (let c = 0; c < input.length; c++) {
        const v = input[c][i];
        const a = v < 0 ? -v : v;
        if (a > x) x = a;
      }
      level += (x - level) * (x > level ? up : down);
      let sweep = level * sens;
      sweep = sweep > 1 ? 1 : sweep;
      const f = base * Math.pow(2, oct * sweep);
      out[i] = f > this.top ? this.top : f;
    }
    this.level = level;
    return true;
  }
}
registerProcessor(${JSON.stringify(AUTO_WAH_WORKLET_NAME)}, AutoWahProcessor);
`;
