// VCF: state-variable filter in TPT form, coefficients recomputed per sample so audio-rate cutoff CV stays stable.
class RackVcf extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = "k-rate";
    return [
      { name: "cutoff", defaultValue: 1100, minValue: 20, maxValue: 20000, automationRate: k },
      { name: "reso", defaultValue: 6, minValue: 0.5, maxValue: 22, automationRate: k },
      { name: "drive", defaultValue: 1, minValue: 0, maxValue: 2, automationRate: k },
      { name: "cvamt", defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.s1 = new Float64Array(MAXV);
    this.s2 = new Float64Array(MAXV);
    this.alive = true;
    this.port.onmessage = (e) => {
      if (e.data && e.data.dispose) this.alive = false;
    };
  }
  // Ports 0..2 are the polyphonic In, Cutoff and Reso (channel v is voice v), 3..5 their mono ports (added to every voice).
  process(inputs, outputs, parameters) {
    const pIn = inputs[0],
      pCv = inputs[1],
      pRs = inputs[2];
    const mIn = inputs[3][0],
      mCv = inputs[4][0],
      mRs = inputs[5][0];
    const nv = voicesOf(pIn, pCv, pRs);
    const n = outputs[0][0].length,
      fs = sampleRate,
      maxF = fs * 0.45;
    const fc0 = parameters.cutoff[0],
      q0 = parameters.reso[0],
      drive = parameters.drive[0];
    const oct = (parameters.cvamt[0] * 0.4) / V;
    const hasCv = pCv.length > 0 || !!mCv,
      hasRs = pRs.length > 0 || !!mRs;
    for (let v = 0; v < nv; v++) {
      const inp = pIn[v],
        cvIn = pCv[v],
        rsIn = pRs[v];
      const lp = outputs[0][v],
        bp = outputs[1][v],
        hp = outputs[2][v];
      let s1 = this.s1[v],
        s2 = this.s2[v];
      for (let i = 0; i < n; i++) {
        let fc = fc0 * (hasCv ? Math.pow(2, two(cvIn, mCv, i) * oct) : 1);
        fc = fc < 15 ? 15 : fc > maxF ? maxF : fc;
        let q = q0 + (hasRs ? two(rsIn, mRs, i) * 5 : 0);
        q = q < 0.5 ? 0.5 : q > 30 ? 30 : q;
        const g = Math.tan((Math.PI * fc) / fs),
          k = 1 / q;
        const a1 = 1 / (1 + g * (g + k)),
          a2 = g * a1,
          a3 = g * a2;
        const x = Math.tanh(two(inp, mIn, i) * drive);
        const v3 = x - s2;
        const v1 = a1 * s1 + a2 * v3;
        const v2 = s2 + a2 * s1 + a3 * v3;
        s1 = 2 * v1 - s1;
        s2 = 2 * v2 - s2;
        if (s1 > 8) s1 = 8;
        else if (s1 < -8) s1 = -8;
        lp[i] = v2;
        bp[i] = k * v1;
        hp[i] = x - k * v1 - v2;
      }
      if (!(s1 === s1) || !(s2 === s2)) {
        s1 = 0;
        s2 = 0;
      }
      this.s1[v] = s1;
      this.s2[v] = s2;
    }
    return this.alive;
  }
}
registerProcessor("rack-vcf", RackVcf);
