// DynamicsCompressorNode as a dsp() module, as Chromium computes it: a curve with a knee, a detector, gain steps every 32 samples, 6 ms of look-ahead.
import { defineModule, dsp, jack, param } from "@audiorective/core";
declare const F: (x: number) => number;
declare function lin(dB: number): number;
declare function db(x: number): number;
declare function curve(s: S, x: number): number;
declare function setCurve(s: S, threshold: number, knee: number, ratio: number): void;
interface S {
  t: number;
  n: number;
  r: number;
  k: number;
  lt: number;
  kt: number;
  ktDb: number;
  yDb: number;
  slope: number;
  post: number;
  det: number;
  gain: number;
  want: number;
  rate: number;
  most: number;
  i: number;
  w: number;
  l: Float32Array;
  m: Float32Array;
}
export default defineModule({
  type: "browser-compressor",
  title: "Compressor",
  params: {
    threshold: param.number({ default: -24, min: -100, max: 0, unit: "dB" }),
    knee: param.number({ default: 30, min: 0, max: 40, unit: "dB" }),
    ratio: param.number({ default: 12, min: 1, max: 20 }),
    attack: param.number({ default: 0.003, min: 0, max: 1, unit: "s" }),
    release: param.number({ default: 0.25, min: 0, max: 1, unit: "s" }),
  },
  jacks: { left: jack.audioIn(), right: jack.audioIn(), outLeft: jack.audioOut(), outRight: jack.audioOut() },
  dsp: dsp({
    prelude: `
function F(x) { return Math.fround(x); }
function lin(dB) { return F(Math.pow(10, F(0.05 * dB))); }
function db(x) { return F(20 * F(Math.log10(x))); }
function kneeCurve(s, x, k) { return x < s.lt ? x : F(s.lt + F(F(1 - F(Math.exp(F(-k * F(x - s.lt))))) / k)); }
function slopeAt(s, x, k) {
  if (x < s.lt) return 1;
  const x2 = F(x * 1.001), a = db(x), b = db(x2);
  return F(F(db(kneeCurve(s, x2, k)) - db(kneeCurve(s, x, k))) / F(b - a));
}
function curve(s, x) { return x < s.kt ? kneeCurve(s, x, s.k) : lin(F(s.yDb + F(s.slope * F(db(x) - s.ktDb)))); }
function setCurve(s, threshold, knee, ratio) {
  s.t = threshold; s.n = knee; s.r = ratio;
  s.lt = lin(threshold); s.slope = F(1 / ratio);
  const x = lin(F(threshold + knee));
  let lo = 0.1, hi = 10000, k = 5;
  for (let i = 0; i < 15; i++) { if (slopeAt(s, x, k) < s.slope) hi = k; else lo = k; k = F(Math.sqrt(F(lo * hi))); }
  s.k = k; s.ktDb = F(threshold + knee); s.kt = x; s.yDb = db(kneeCurve(s, x, k));
  s.post = F(Math.pow(F(1 / curve(s, 1)), 0.6));
}
`,
    state: () =>
      ({
        t: 1,
        n: 0,
        r: 0,
        k: 0,
        lt: 0,
        kt: 0,
        ktDb: 0,
        yDb: 0,
        slope: 0,
        post: 1,
        det: 0,
        gain: 1,
        want: 0,
        rate: 0,
        most: -1,
        i: 0,
        w: 0,
        l: new Float32Array(2048),
        m: new Float32Array(2048),
      }) as S,
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      if (params.threshold !== s.t || params.knee !== s.n || params.ratio !== s.r) setCurve(s, params.threshold, params.knee, params.ratio);
      if (s.i === 0) {
        s.want = F(F(Math.asin(s.det)) / F(1.5707963267948966));
        const up = s.want > s.gain;
        let diff = s.want === 0 ? (up ? -1 : 1) : db(F(s.gain / s.want));
        if (up) {
          s.most = -1;
          const x = F(0.25 * F((diff < -12 ? -12 : diff > 0 ? 0 : diff) + 12)),
            f = F(sampleRate * params.release);
          const y1 = F(f * F(0.09)),
            y2 = F(f * F(0.16)),
            y3 = F(f * F(0.42)),
            y4 = F(f * F(0.98));
          const b = -1.5788320352845888 * y1 + 2.3305837032074286 * y2 - 0.9141194204840429 * y3 + 0.1623677525612032 * y4;
          const c = 0.5334142869106424 * y1 - 1.272736789213631 * y2 + 0.9258856042207512 * y3 - 0.18656310191776226 * y4;
          const d = 0.08783463138207234 * y1 - 0.1694162967925622 * y2 + 0.08588057951595272 * y3 - 0.00429891410546283 * y4;
          const e = -0.042416883008123074 * y1 + 0.1115693827987602 * y2 - 0.09764676325265872 * y3 + 0.028494263462021576 * y4;
          s.rate = lin(F(5 / F(y1 + b * x + c * x * x + d * x * x * x + e * x * x * x * x)));
        } else {
          if (s.most === -1 || s.most < diff) s.most = diff;
          s.rate = F(1 - F(Math.pow(F(0.25 / Math.max(0.5, s.most)), F(1 / F(Math.max(F(0.001), params.attack) * sampleRate)))));
        }
      }
      s.i = s.i === 31 ? 0 : s.i + 1;
      const x = Math.max(Math.abs(inputs.left), Math.abs(inputs.right));
      const a = x <= F(0.0001) ? 1 : F(curve(s, x) / x);
      const by = a > s.det ? F(lin(F(Math.max(2, -db(a)) / F(F(0.0025) * sampleRate))) - 1) : 1;
      s.det = Math.min(1, F(s.det + F(F(a - s.det) * by)));
      if (s.rate < 1) s.gain = F(s.gain + F(F(s.want - s.gain) * s.rate));
      else s.gain = Math.min(1, F(s.gain * s.rate));
      const g = F(s.post * F(Math.sin(F(F(1.5707963267948966) * s.gain))));
      s.l[s.w | 0] = inputs.left;
      s.m[s.w | 0] = inputs.right;
      const at = (s.w - Math.floor(F(0.006) * sampleRate)) & 2047;
      outputs.outLeft = s.l[at] * g;
      outputs.outRight = s.m[at] * g;
      s.w = (s.w + 1) & 2047;
    },
  }),
});
