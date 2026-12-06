// ENV: ADSR. The gate is a signal: a Schmitt trigger (on above 1 V, off below 0.5 V) on any cable, from any source.
class RackEnv extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = "k-rate";
    return [
      { name: "attack", defaultValue: 0.03, minValue: 0.001, maxValue: 5, automationRate: k },
      { name: "decay", defaultValue: 0.45, minValue: 0.001, maxValue: 5, automationRate: k },
      { name: "sustain", defaultValue: 0.75, minValue: 0, maxValue: 1, automationRate: k },
      { name: "release", defaultValue: 0.35, minValue: 0.001, maxValue: 8, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.level = new Float64Array(MAXV);
    this.stage = new Uint8Array(MAXV); // 0 idle, 1 attack, 2 decay, 3 sustain, 4 release
    this.gateHigh = new Uint8Array(MAXV);
    this.retrigHigh = new Uint8Array(MAXV);
    this.active = false;
    this.alive = true;
    this.port.onmessage = (e) => {
      if (e.data && e.data.dispose) this.alive = false;
    };
  }
  // Ports 0..1 are the polyphonic Gate and Retrig (channel v is voice v), 2..3 their mono ports (added to every voice).
  process(inputs, outputs, parameters) {
    const pGate = inputs[0],
      pRe = inputs[1];
    const mGate = inputs[2][0],
      mRe = inputs[3][0];
    const nv = voicesOf(pGate, pRe);
    const n = outputs[0][0].length,
      fs = sampleRate;
    const a = parameters.attack[0],
      d = parameters.decay[0],
      s = parameters.sustain[0],
      r = parameters.release[0];
    // decay and release are exponential and reach 1 % of their distance after the knob time
    const cd = Math.exp(Math.log(0.01) / (d * fs)),
      cr = Math.exp(Math.log(0.01) / (r * fs));
    const ua = 1 / (a * fs);
    const hasGate = pGate.length > 0 || !!mGate,
      hasRe = pRe.length > 0 || !!mRe;
    let anyActive = false;
    for (let v = 0; v < MAXV; v++) {
      const env = outputs[0][v],
        inv = outputs[1][v];
      let lv = this.level[v],
        st = this.stage[v],
        gh = this.gateHigh[v] === 1,
        rh = this.retrigHigh[v] === 1;
      if (v >= nv) {
        // a voice that is no longer computed lets go
        if (st !== 0 || lv !== 0) {
          this.level[v] = 0;
          this.stage[v] = 0;
        }
        this.gateHigh[v] = 0;
        this.retrigHigh[v] = 0;
        continue;
      }
      const gate = pGate[v],
        retrig = pRe[v];
      for (let i = 0; i < n; i++) {
        if (hasGate) {
          const g = two(gate, mGate, i);
          if (!gh && g > GATE_ON) {
            gh = true;
            st = 1;
          } else if (gh && g < GATE_OFF) {
            gh = false;
            if (st !== 0) st = 4;
          }
        }
        if (hasRe) {
          const g = two(retrig, mRe, i);
          if (!rh && g > GATE_ON) {
            rh = true;
            st = 1;
          } else if (rh && g < GATE_OFF) rh = false;
        }
        if (st === 1) {
          lv += ua;
          if (lv >= 1) {
            lv = 1;
            st = 2;
          }
        } else if (st === 2) {
          lv = s + (lv - s) * cd;
          if (Math.abs(lv - s) < 1e-4) {
            lv = s;
            st = 3;
          }
        } else if (st === 3) lv = s;
        else if (st === 4) {
          lv *= cr;
          if (lv < 1e-4) {
            lv = 0;
            st = 0;
          }
        }
        env[i] = lv * GATE_HIGH;
        inv[i] = -lv * GATE_HIGH;
      }
      this.level[v] = lv;
      this.stage[v] = st;
      this.gateHigh[v] = gh ? 1 : 0;
      this.retrigHigh[v] = rh ? 1 : 0;
      if (st !== 0) anyActive = true;
    }
    if (anyActive !== this.active) {
      this.active = anyActive;
      this.port.postMessage({ active: anyActive });
    }
    return this.alive;
  }
}
registerProcessor("rack-env", RackEnv);
