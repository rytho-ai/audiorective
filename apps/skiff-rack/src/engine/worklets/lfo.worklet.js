// mono-only inputs: a polyphonic cable that reaches them is summed (monoSum in the prelude)
const SC = [0, 1, 2].map(() => new Float32Array(128));
// LFO: sine, triangle, saw (rising) and square at +-5 V times Level. Free: its own rate (1 V/oct CV on Rate).
// Sync with a cable on Clock: the phase is read off the clock's edges, never accumulated, so it cannot drift:
// the Rate knob picks a power-of-two ratio to the clock (one cycle per 1, 2, 4 ... pulses, or 2, 4 ... cycles per pulse).
class RackLfo extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = "k-rate";
    return [
      { name: "rate", defaultValue: 2, minValue: 0.01, maxValue: 100, automationRate: k },
      { name: "level", defaultValue: 0.8, minValue: 0, maxValue: 1, automationRate: k },
      { name: "phase", defaultValue: 0, minValue: 0, maxValue: 360, automationRate: k },
      { name: "sync", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.ph = 0;
    this.clkHigh = false;
    this.rstHigh = false;
    this.sinceEdge = 0;
    this.period = 0;
    this.pulse = -1; // the first clock edge makes it 0: the first cycle starts on the first pulse
    this.patchedClock = false;
    this.lastLed = null;
    this.ledAge = 1e9;
    this.alive = true;
    this.port.postMessage({ ready: true });
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (m.dispose) this.alive = false;
      if (m.seq) this.port.postMessage({ ack: m.seq }); // the engine waits for this before an offline render starts (P5)
      if (m.patched) this.patchedClock = !!m.patched.clock;
    };
  }
  process(inputs, outputs, parameters) {
    const rateIn = monoSum(inputs[0], SC[0]),
      rstIn = monoSum(inputs[1], SC[1]),
      clkIn = monoSum(inputs[2], SC[2]);
    const sinO = outputs[0][0],
      triO = outputs[1][0],
      sawO = outputs[2][0],
      sqrO = outputs[3][0];
    const n = sinO.length,
      fs = sampleRate;
    const rate = parameters.rate[0],
      level = parameters.level[0],
      off = parameters.phase[0] / 360;
    const sync = parameters.sync[0] >= 0.5 && this.patchedClock;
    let ph = this.ph,
      ch = this.clkHigh,
      rh = this.rstHigh,
      se = this.sinceEdge,
      per = this.period,
      pulse = this.pulse;
    // sync: ratio of LFO cycles to clock pulses, from the knob's rate and the clock rate measured so far
    let ratio = 1;
    if (sync && per > 8) ratio = Math.min(16, Math.max(1 / 32, Math.pow(2, Math.round(Math.log2(rate / (fs / per))))));
    const slow = ratio < 1 ? Math.round(1 / ratio) : 1;
    let last = 0;
    for (let i = 0; i < n; i++) {
      if (clkIn) {
        const g = clkIn[i];
        if (!ch && g > GATE_ON) {
          ch = true;
          if (se > 8) per = se;
          se = 0;
          pulse = (pulse + 1) % 1048576;
        } else if (ch && g < GATE_OFF) ch = false;
      }
      se++;
      if (rstIn) {
        const g = rstIn[i];
        if (!rh && g > GATE_ON) {
          rh = true;
          ph = 0;
          pulse = 0;
          se = 0;
        } else if (rh && g < GATE_OFF) rh = false;
      }
      let p;
      if (sync && per > 8) {
        const within = Math.min(1, se / per);
        if (ratio >= 1) p = (within * ratio) % 1;
        else p = ((pulse % slow) + within) / slow;
      } else {
        const f = rate * (rateIn ? Math.pow(2, rateIn[i] / V) : 1);
        p = ph;
        ph += f / fs;
        if (ph >= 1) ph -= Math.floor(ph);
      }
      p += off;
      p -= Math.floor(p);
      sinO[i] = Math.sin(6.283185307179586 * p) * level;
      triO[i] = (p < 0.5 ? 4 * p - 1 : 3 - 4 * p) * level;
      sawO[i] = (2 * p - 1) * level;
      last = p < 0.5 ? 1 : -1;
      sqrO[i] = last * level;
    }
    this.ph = ph;
    this.clkHigh = ch;
    this.rstHigh = rh;
    this.sinceEdge = se;
    this.period = per;
    this.pulse = pulse;
    this.ledAge += n;
    const led = last > 0;
    if (led !== this.lastLed && this.ledAge > 1500) {
      this.lastLed = led;
      this.ledAge = 0;
      this.port.postMessage({ led });
    }
    return this.alive;
  }
}
registerProcessor("rack-lfo", RackLfo);
