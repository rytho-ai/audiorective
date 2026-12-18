// Each return is a fractional delay. No oscillator or prerecorded input.
// Damping removes upper partials. A DC blocker keeps the saturator moving.
class Returns extends AudioWorkletProcessor {
  constructor() {
    super();
    this.lines = Array.from({ length: 3 }, () => ({
      buf: new Float32Array(Math.ceil(sampleRate * 0.06)),
      head: 0,
      delay: 0,
      left: 0,
      right: 0,
      gain: 0,
      lp: 0,
      hp: 0,
      pop: 0,
      energy: 0,
    }));
    this.weights = Array.from({ length: 3 }, (_, i) => Float64Array.from([0, 1, 2], (j) => Number(i === j)));
    this.volume = 0;
    this.port.onmessage = ({ data }) => {
      if (data.tap !== undefined) this.lines[data.tap].pop = 1;
      else this.state = data;
    };
    this.slew = 1 - Math.exp(-1 / (sampleRate * 0.014));
    this.decay = Math.exp(-1 / (sampleRate * 0.003));
    this.dc = Math.exp((-2 * Math.PI * 32) / sampleRate);
    this.clock = 0;
  }
  process(_, outputs) {
    if (!this.state) return true;
    const { channels, volume, cut } = this.state;
    const [left, right] = outputs[0];
    for (let i = 0; i < left.length; i++) {
      let l = 0,
        r = 0;
      for (let j = 0; j < 3; j++) {
        const a = this.lines[j],
          c = channels[j],
          buf = a.buf;
        const length = Math.min(buf.length - 2, sampleRate * c.ms * 0.001);
        if (!a.delay) a.delay = length;
        a.delay += this.slew * (length - a.delay);
        a.gain += this.slew * ((cut || !c.connected ? 0 : c.send * 1.57) - a.gain);
        const loc = (a.head + buf.length - a.delay) % buf.length,
          k = Math.floor(loc);
        const v = buf[k] + (buf[(k + 1) % buf.length] - buf[k]) * (loc - k);
        const prev = a.lp;
        a.lp += (v - a.lp) * c.damping;
        a.hp = this.dc * a.hp + a.lp - prev;
      }
      // Read all three delay taps before writing to any line.
      for (let j = 0; j < 3; j++) {
        const a = this.lines[j],
          buf = a.buf,
          c = channels[j],
          weights = this.weights[j];
        let signal = 0;
        for (let k = 0; k < 3; k++) {
          weights[k] += this.slew * (Number((c.source ?? j) === k) - weights[k]);
          signal += this.lines[k].hp * weights[k];
        }
        const noise = (Math.random() * 2 - 1) * (0.00035 + a.pop * 0.54);
        a.pop *= this.decay;
        const y = Math.tanh(signal * a.gain + (cut ? 0 : noise));
        buf[a.head] = y;
        a.head = (a.head + 1) % buf.length;
        a.energy += y * y;
        a.left += this.slew * (c.left - a.left);
        a.right += this.slew * (c.right - a.right);
        l += y * a.left;
        r += y * a.right;
      }
      this.volume += this.slew * ((cut ? 0 : volume) - this.volume);
      left[i] = 0.34 * Math.tanh(l * this.volume);
      right[i] = 0.34 * Math.tanh(r * this.volume);
    }
    this.clock += left.length;
    if (this.clock >= sampleRate / 40) {
      this.port.postMessage(
        this.lines.map((a) => {
          const rms = Math.sqrt(a.energy / this.clock);
          a.energy = 0;
          return rms;
        }),
      );
      this.clock = 0;
    }
    return true;
  }
}
registerProcessor("returns", Returns);
