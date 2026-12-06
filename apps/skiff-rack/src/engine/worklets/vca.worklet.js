// VCA: out = In x (Level + 0.5 x CV x CV-amount), per voice. CV of 10 V (2.0 in samples) opens the VCA fully at CV-amount 1.
// Ports 0..1 are the polyphonic In and CV (channel v is voice v), 2..3 their mono ports (added to every voice, so a mono audio source feeds every voice).
class RackVca extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = "k-rate";
    return [
      { name: "level", defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: k },
      { name: "cv", defaultValue: 0.9, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.alive = true;
    this.port.onmessage = (e) => {
      if (e.data && e.data.dispose) this.alive = false;
    };
  }
  process(inputs, outputs, parameters) {
    const pIn = inputs[0],
      pCv = inputs[1];
    const mIn = inputs[2][0],
      mCv = inputs[3][0];
    const nv = voicesOf(pIn, pCv);
    const n = outputs[0][0].length;
    const level = parameters.level[0],
      k = 0.5 * parameters.cv[0];
    for (let v = 0; v < nv; v++) {
      const a = pIn[v],
        c = pCv[v],
        out = outputs[0][v];
      for (let i = 0; i < n; i++) out[i] = two(a, mIn, i) * (level + k * two(c, mCv, i));
    }
    return this.alive;
  }
}
registerProcessor("rack-vca", RackVca);
