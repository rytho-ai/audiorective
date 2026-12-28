// Saturation, coloration and tape drift.
class MochiFX extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 1 << 15;
    this.lanes = [0, 1].map(() => ({ tape: new Float32Array(this.size), lp: 0, z: 0 }));
    this.n = 0;
    this.a = 0;
    this.w = 0;
    this.m = 0;
    this.p = { warm: 0, wow: 0, mix: 0, tone: 0, air: 0.5, hiss: 0, wear: 0 };
    this.port.onmessage = (e) => {
      this.p = e.data;
    };
  }
  process(inputs, outputs) {
    const p = this.p,
      i = inputs[0],
      o = outputs[0],
      sr = sampleRate;
    const mask = this.size - 1,
      smooth = 90 / sr;
    for (let f = 0; f < o[0].length; f++) {
      const n = this.n++,
        t = n / sr;
      this.a += (p.warm - this.a) * smooth;
      this.w += (p.wow - this.w) * smooth;
      this.m += (p.mix - this.m) * smooth;
      const a = this.a,
        w = this.w,
        wet = this.m;
      const jitter = Math.sin(t * 4.83) + 0.35 * Math.sin(t * 10.7) + 0.07 * Math.sin(t * 53.5);
      const delay = (1.44 + jitter) * sr * w * (p.tone === 0 ? 0.008 : p.tone === 1 ? 0.013 : 0.004);
      const dirt = p.tone === 1 ? (Math.random() < 0.0009 ? (Math.random() - 0.5) * 0.18 : 0) : 0;
      const baseCut = p.tone === 0 ? 0.72 - 0.64 * a : p.tone === 1 ? 0.46 - 0.4 * a : 0.28 - 0.25 * a;
      const cutoff = Math.min(0.99, baseCut * (0.15 + p.air * 1.8));
      const drive = 1 + a * (p.tone === 0 ? 5 : 3.6);
      const quant = 2 ** (13 - 4 * a - 5 * p.wear);
      const m = Math.floor(delay),
        d = delay - m;
      for (let c = 0; c < 2; c++) {
        const lane = this.lanes[c],
          b = lane.tape;
        const x = i[c]?.[f] || 0;
        const driven = Math.tanh(x * drive) / (1 + 0.68 * (drive - 1));
        lane.lp += cutoff * (driven - lane.lp);
        const noise = (Math.random() - 0.5) * p.hiss * 0.067;
        const z =
          (p.tone === 2 ? Math.round(lane.lp * quant) / quant : lane.lp) *
          (1 - p.wear * 0.65 * Math.pow(0.5 + 0.5 * Math.sin(13 * t + Math.sin(t * 22)), 8));
        // Gate the extra texture in silent passages.
        lane.z = Math.max(Math.abs(x), lane.z * 0.9995);
        b[n & mask] = z + (dirt + noise) * Math.min(1, 20 * lane.z);
        const live = b[(n - m) & mask] * (1 - d) + b[(n - m - 1) & mask] * d;
        o[c][f] = x + wet * (live - x);
      }
    }
    return true;
  }
}
registerProcessor("mochi-color", MochiFX);
