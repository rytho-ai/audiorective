// mono-only inputs: a polyphonic cable that reaches them is summed (monoSum in the prelude)
const SC = [0, 1, 2].map(() => new Float32Array(128));
// SEQ.8: eight steps. Follows a clock on its Clock input (Schmitt trigger) when one is patched, otherwise runs on its own tempo.
const SCALE = [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19, 20, 22, 24];
class RackSeq extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = "k-rate",
      p = [
        { name: "tempo", defaultValue: 112, minValue: 30, maxValue: 300, automationRate: k },
        { name: "length", defaultValue: 8, minValue: 1, maxValue: 8, automationRate: k },
        { name: "run", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: k },
      ];
    for (let i = 1; i <= 8; i++) p.push({ name: "s" + i, defaultValue: 0, minValue: 0, maxValue: 14, automationRate: k });
    return p;
  }
  constructor() {
    super();
    this.step = -1;
    this.shown = -2;
    this.acc = 0;
    this.stepLen = 0;
    this.sinceStep = 1e9;
    this.clkHigh = false;
    this.rstHigh = false;
    this.sinceClock = 0;
    this.period = 0;
    this.patchedClock = false;
    this.wasRun = 0;
    this.cv = 0;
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
    const clk = monoSum(inputs[0], SC[0]),
      rst = monoSum(inputs[1], SC[1]);
    const cvO = outputs[0][0],
      gateO = outputs[1][0],
      trigO = outputs[2][0],
      eocO = outputs[3][0];
    const n = cvO.length,
      fs = sampleRate;
    const len = Math.max(1, Math.min(8, Math.round(parameters.length[0])));
    const run = parameters.run[0] >= 0.5;
    const stepSec = 60 / parameters.tempo[0] / 2; // eighth notes
    const trigLen = Math.round(0.005 * fs),
      eocLen = Math.round(0.01 * fs);
    let st = this.step,
      acc = this.acc,
      since = this.sinceStep,
      ch = this.clkHigh,
      rh = this.rstHigh,
      sc = this.sinceClock,
      per = this.period;
    for (let i = 0; i < n; i++) {
      let advance = false;
      if (rst) {
        const g = rst[i];
        if (!rh && g > GATE_ON) {
          rh = true;
          st = -1;
          acc = 0;
          if (!this.patchedClock && run) advance = true;
        } else if (rh && g < GATE_OFF) rh = false;
      }
      if (this.patchedClock) {
        sc++;
        if (clk) {
          const g = clk[i];
          if (!ch && g > GATE_ON) {
            ch = true;
            if (sc > 8) per = sc;
            sc = 0;
            if (run) advance = true;
          } else if (ch && g < GATE_OFF) ch = false;
        }
      } else if (run) {
        acc -= 1;
        if (acc <= 0) {
          acc += stepSec * fs;
          advance = true;
        }
      }
      if (advance) {
        st = (st + 1) % len;
        since = 0;
      } else if (since < 1e9) since++;
      if (!run) {
        st = -1;
        since = 1e9;
        acc = 0;
      }
      const stepLenS = this.patchedClock ? per || stepSec * fs : stepSec * fs;
      const on = st >= 0 && since < stepLenS * 0.55;
      if (st >= 0) this.cv = (SCALE[Math.round(parameters["s" + (st + 1)][0])] / 12) * V;
      cvO[i] = this.cv;
      gateO[i] = on ? GATE_HIGH : 0;
      trigO[i] = st >= 0 && since < trigLen ? GATE_HIGH : 0;
      eocO[i] = st === len - 1 && since < eocLen ? GATE_HIGH : 0;
    }
    this.step = st;
    this.acc = acc;
    this.sinceStep = since;
    this.clkHigh = ch;
    this.rstHigh = rh;
    this.sinceClock = sc;
    this.period = per;
    if (st !== this.shown) {
      this.shown = st;
      this.port.postMessage({ step: st });
    }
    return this.alive;
  }
}
registerProcessor("rack-seq", RackSeq);
