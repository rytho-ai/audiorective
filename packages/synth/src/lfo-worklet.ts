/**
 * Worklet source of the low frequency oscillator: sine, triangle, saw (rising) and square at plus and minus `level`. Free: its own rate, with 1 octave per unit
 * of the rate input. Synchronised: with a clock on the clock input the phase is read off the clock's edges, never accumulated, so it cannot drift; the rate
 * knob picks a power-of-two ratio to the clock (one cycle per 1, 2, 4 ... pulses, or 2, 4 ... cycles per pulse) when the clock first gives a period, and the ratio stays through a tempo change until the knob moves. A clock that stops for four of its periods
 * frees the oscillator again. Runs after the constants of `preludeOf`.
 */
export const LFO_WORKLET = `
class SynthLfo extends AudioWorkletProcessor {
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
    this.ph = 0; this.clkHigh = false; this.rstHigh = false; this.sinceEdge = 0; this.period = 0;
    this.pulse = -1; this.ratio = 0; this.ratioRate = -1; this.edges = 0;
    this.lastLed = null; this.ledAge = 1e9; this.alive = true;
    this.port.postMessage({ ready: true });
    this.port.onmessage = (e) => { const m = e.data || {}; if (m.dispose) this.alive = false; if (m.reset) { this.ph = 0; this.pulse = -1; } };
  }
  process(inputs, outputs, parameters) {
    const rateIn = inputs[0][0], rstIn = inputs[1][0], clkIn = inputs[2][0];
    const sinO = outputs[0][0], triO = outputs[1][0], sawO = outputs[2][0], sqrO = outputs[3][0];
    const n = sinO.length, fs = sampleRate;
    const rate = parameters.rate[0], level = parameters.level[0], off = parameters.phase[0] / 360;
    const sync = parameters.sync[0] >= 0.5;
    let ph = this.ph, ch = this.clkHigh, rh = this.rstHigh, se = this.sinceEdge, per = this.period, pulse = this.pulse;
    // the ratio is chosen once from the rate knob and the clock's pulse rate, and kept until the knob moves or the oscillator is freed: a tempo change must not make it pick another
    let ratio = this.ratio || 1;
    if (!sync || per <= 8) { this.ratio = 0; if (!sync) this.edges = 0; }
    // the first edge measures the time since the oscillator started, not a period: the ratio follows the clock until three edges have been seen, then it is kept
    else if (!this.ratio || this.ratioRate !== rate || this.edges < 3) {
      ratio = this.ratio = Math.min(16, Math.max(1 / 32, Math.pow(2, Math.round(Math.log2(rate / (fs / per))))));
      this.ratioRate = rate;
    }
    const slow = ratio < 1 ? Math.round(1 / ratio) : 1;
    let last = 0;
    for (let i = 0; i < n; i++) {
      if (clkIn) {
        const g = clkIn[i];
        if (!ch && g > SYNTH_GATE_ON) { ch = true; if (se > 8) per = se; se = 0; this.edges++; pulse = (pulse + 1) % 1048576; }
        else if (ch && g < SYNTH_GATE_OFF) ch = false;
      }
      se++;
      if (rstIn) {
        const g = rstIn[i];
        if (!rh && g > SYNTH_GATE_ON) { rh = true; ph = 0; pulse = 0; se = 0; }
        else if (rh && g < SYNTH_GATE_OFF) rh = false;
      }
      let p;
      const locked = sync && per > 8 && se < per * 4;
      if (locked) {
        const within = Math.min(1, se / per);
        if (ratio >= 1) p = (within * ratio) % 1;
        else p = ((pulse % slow) + within) / slow;
      } else {
        // the clock stopped (four of its periods without an edge): the next one starts the ratio over
        if (sync && per > 8) { this.edges = 0; this.ratio = 0; }
        const f = rate * (rateIn ? Math.pow(2, rateIn[i] / SYNTH_OCT) : 1);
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
    this.ph = ph; this.clkHigh = ch; this.rstHigh = rh; this.sinceEdge = se; this.period = per; this.pulse = pulse;
    this.ledAge += n;
    const led = last > 0;
    if (led !== this.lastLed && this.ledAge > 1500) { this.lastLed = led; this.ledAge = 0; this.port.postMessage({ led }); }
    return this.alive;
  }
}
registerProcessor(SYNTH_NAME, SynthLfo);
`;
