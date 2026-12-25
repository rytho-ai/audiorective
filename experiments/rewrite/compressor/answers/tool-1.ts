// The browser's DynamicsCompressorNode as a dsp() module.
// The algorithm follows Chromium's DynamicsCompressor (third_party/blink/renderer/platform/audio),
// Copyright (C) 2011 Google Inc. and The Chromium Authors, BSD-style license.
// The node computes in 32-bit floats; Math.fround keeps the slow feedback paths rounding as it does.
import { defineModule, dsp, jack, param } from "@audiorective/core";

// defined in the kernel's prelude, which is where the worklet gets them
declare const SIZE: number, DELAY: number, HALF_PI: number, SAT_FRAMES: number;
declare function toGain(db: number): number;
declare function toDb(x: number): number;
declare function saturate(s: object, x: number): number;
declare function curve(s: object, threshold: number, knee: number, ratio: number): void;
declare function steer(s: object, attack: number, release: number): void;

export default defineModule({
  type: "compressor",
  title: "Compressor",
  description: "A stereo compressor that sounds as the browser's DynamicsCompressorNode does.",
  params: {
    threshold: param.number({ label: "Threshold", default: -24, min: -100, max: 0, unit: "dB" }),
    knee: param.number({ label: "Knee", default: 30, min: 0, max: 40, unit: "dB" }),
    ratio: param.number({ label: "Ratio", default: 12, min: 1, max: 20 }),
    attack: param.number({ label: "Attack", default: 0.003, min: 0, max: 1, unit: "s" }),
    release: param.number({ label: "Release", default: 0.25, min: 0, max: 1, unit: "s" }),
  },
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  dsp: dsp({
    prelude: `
const SIZE = 1024;
// 6 ms of look-ahead
const DELAY = Math.min(SIZE - 1, Math.floor(Math.fround(0.006) * sampleRate));
const HALF_PI = Math.fround(Math.PI / 2);
const SAT_FRAMES = Math.fround(Math.fround(0.0025) * sampleRate);

// the node's asin is fdlibm's float one; near a gain of 1 its last bit is audible
function asinf(x) {
  const a = Math.abs(x);
  if (a >= 1) return Math.fround(x * (Math.PI / 2));
  if (a < 0.000244140625) return x;
  const t = a < 0.5 ? Math.fround(x * x) : Math.fround(Math.fround(1 - a) * 0.5);
  const p = Math.fround(t * Math.fround(Math.fround(1.6666586697e-1) + Math.fround(t * Math.fround(Math.fround(-4.2743422091e-2) + Math.fround(t * Math.fround(-8.6563630030e-3))))));
  const q = Math.fround(1 + Math.fround(t * Math.fround(-7.0662963390e-1)));
  const w = Math.fround(p / q);
  if (a < 0.5) return Math.fround(x + Math.fround(x * w));
  const root = Math.sqrt(t);
  const y = Math.fround(Math.PI / 2 - 2 * (root + root * w));
  return x > 0 ? y : -y;
}

function toGain(db) { return Math.fround(Math.pow(10, Math.fround(Math.fround(0.05) * db))); }
// The C library's log10f as Chromium on Linux gets it, which is not the correctly rounded one. Near ratio 1
// the search for the knee's sharpness turns on the last bit.
function log10f(x) {
  if (!(x > 0) || x === Infinity) return Math.log10(x);
  let e = Math.floor(Math.log2(x));
  let m = x / Math.pow(2, e);
  if (m >= 2) { m /= 2; e++; }
  if (m < 1) { m *= 2; e--; }
  if (e < 0) { m /= 2; e++; }
  const z = Math.fround(Math.fround(e * Math.fround(7.9034151668e-7)) + Math.fround(Math.fround(4.3429449201e-1) * Math.fround(Math.log(m))));
  return Math.fround(z + Math.fround(e * Math.fround(3.0102920532e-1)));
}

function toDb(x) { return Math.fround(20 * log10f(x)); }

function kneeCurve(x, k, lin) {
  if (x < lin) return x;
  return Math.fround(lin + Math.fround(Math.fround(1 - Math.fround(Math.exp(Math.fround(-k * Math.fround(x - lin))))) / k));
}

function slopeAt(x, k, lin) {
  if (x < lin) return 1;
  const x2 = Math.fround(x * 1.001);
  const dx = Math.fround(toDb(x2) - toDb(x));
  const dy = Math.fround(toDb(kneeCurve(x2, k, lin)) - toDb(kneeCurve(x, k, lin)));
  return Math.fround(dy / dx);
}

// the static curve: the knee's sharpness that reaches the ratio's slope where the knee ends
function curve(s, threshold, knee, ratio) {
  s.threshold = threshold;
  s.knee = knee;
  s.ratio = ratio;
  const lin = toGain(threshold);
  const slope = Math.fround(1 / ratio);
  const end = Math.fround(threshold + knee);
  const x = toGain(end);
  let lo = Math.fround(0.1), hi = 10000, k = 5;
  for (let i = 0; i < 15; i++) {
    if (slopeAt(x, k, lin) < slope) hi = k;
    else lo = k;
    k = Math.fround(Math.sqrt(Math.fround(lo * hi)));
  }
  s.lin = lin;
  s.slope = slope;
  s.k = k;
  s.endDb = end;
  s.end = x;
  s.yEndDb = toDb(kneeCurve(x, k, lin));
  s.makeup = Math.fround(Math.pow(Math.fround(1 / saturate(s, 1)), Math.fround(0.6)));
}

function saturate(s, x) {
  if (x < s.end) return kneeCurve(x, s.k, s.lin);
  return toGain(Math.fround(s.yEndDb + Math.fround(s.slope * Math.fround(toDb(x) - s.endDb))));
}

// how the gain moves over the next 32 frames
function steer(s, attack, release) {
  const wanted = Math.fround(asinf(s.detector) / HALF_PI);
  s.wanted = wanted;
  let diff = toDb(Math.fround(s.gain / wanted));
  const bad = !(diff - diff === 0);
  if (wanted > s.gain) {
    s.maxDiff = -1;
    if (bad) diff = -1;
    // adaptive release: a fourth-order curve through four release times
    const frames = Math.fround(sampleRate * release);
    const y1 = Math.fround(frames * Math.fround(0.09)), y2 = Math.fround(frames * Math.fround(0.16));
    const y3 = Math.fround(frames * Math.fround(0.42)), y4 = Math.fround(frames * Math.fround(0.98));
    const a = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(0.9999999999999998) * y1) + Math.fround(Math.fround(1.8432219684323923e-16) * y2)) - Math.fround(Math.fround(1.9373394351676423e-16) * y3)) + Math.fround(Math.fround(8.824516011816245e-18) * y4));
    const b = Math.fround(Math.fround(Math.fround(-Math.fround(Math.fround(1.5788320352845888) * y1) + Math.fround(Math.fround(2.3305837032074286) * y2)) - Math.fround(Math.fround(0.9141194204840429) * y3)) + Math.fround(Math.fround(0.1623677525612032) * y4));
    const c = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(0.5334142869106424) * y1) - Math.fround(Math.fround(1.272736789213631) * y2)) + Math.fround(Math.fround(0.9258856042207512) * y3)) - Math.fround(Math.fround(0.18656310191776226) * y4));
    const d = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(0.08783463138207234) * y1) - Math.fround(Math.fround(0.1694162967925622) * y2)) + Math.fround(Math.fround(0.08588057951595272) * y3)) - Math.fround(Math.fround(0.00429891410546283) * y4));
    const e = Math.fround(Math.fround(Math.fround(-Math.fround(Math.fround(0.042416883008123074) * y1) + Math.fround(Math.fround(0.1115693827987602) * y2)) - Math.fround(Math.fround(0.09764676325265872) * y3)) + Math.fround(Math.fround(0.028494263462021576) * y4));
    let x = diff < -12 ? -12 : diff > 0 ? 0 : diff;
    x = Math.fround(0.25 * Math.fround(x + 12));
    const x2 = Math.fround(x * x), x3 = Math.fround(x2 * x), x4 = Math.fround(x2 * x2);
    const n = Math.fround(Math.fround(Math.fround(Math.fround(a + Math.fround(b * x)) + Math.fround(c * x2)) + Math.fround(d * x3)) + Math.fround(e * x4));
    s.rate = toGain(Math.fround(5 / n));
  } else {
    if (bad) diff = 1;
    if (s.maxDiff === -1 || s.maxDiff < diff) s.maxDiff = diff;
    const most = s.maxDiff > 0.5 ? s.maxDiff : 0.5;
    const frames = Math.fround(Math.fround(attack > 0.001 ? attack : 0.001) * sampleRate);
    s.rate = Math.fround(1 - Math.fround(Math.pow(Math.fround(0.25 / most), Math.fround(1 / frames))));
  }
}
`,
    state: () => ({
      left: new Float32Array(1024),
      right: new Float32Array(1024),
      at: 0,
      count: 0,
      detector: 0,
      gain: 1,
      maxDiff: -1,
      wanted: 0,
      rate: 0,
      threshold: 1,
      knee: -1,
      ratio: 0,
      lin: 0,
      slope: 0,
      k: 0,
      endDb: 0,
      end: 0,
      yEndDb: 0,
      makeup: 1,
      attack: 0,
      release: 0,
    }),
    sample({ inputs, outputs, params, state: s }) {
      // the node reads its knobs once per 128 frames and steers once per 32
      if ((s.count & 31) === 0) {
        if ((s.count & 127) === 0) {
          const threshold = Math.fround(params.threshold),
            knee = Math.fround(params.knee),
            ratio = Math.fround(params.ratio);
          const t = threshold < -100 ? -100 : threshold > 0 ? 0 : threshold;
          const n = knee < 0 ? 0 : knee > 40 ? 40 : knee;
          const r = ratio < 1 ? 1 : ratio > 20 ? 20 : ratio;
          if (t !== s.threshold || n !== s.knee || r !== s.ratio) curve(s, t, n, r);
          const attack = Math.fround(params.attack),
            release = Math.fround(params.release);
          s.attack = attack < 0 ? 0 : attack > 1 ? 1 : attack;
          s.release = release < 0 ? 0 : release > 1 ? 1 : release;
          s.count = 0;
        }
        steer(s, s.attack, s.release);
      }
      s.count++;

      const l = Math.fround(inputs.left),
        r = Math.fround(inputs.right);
      const at = s.at;
      s.left[at] = l;
      s.right[at] = r;
      const al = Math.abs(l),
        ar = Math.abs(r);
      const level = al > ar ? al : ar;

      const attenuation = level <= Math.fround(0.0001) ? 1 : Math.fround(saturate(s, level) / level);
      if (attenuation > s.detector) {
        let db = -toDb(attenuation);
        if (!(db > 2)) db = 2;
        const step = Math.fround(toGain(Math.fround(db / SAT_FRAMES)) - 1);
        s.detector = Math.fround(s.detector + Math.fround(Math.fround(attenuation - s.detector) * step));
      } else s.detector = Math.fround(s.detector + Math.fround(attenuation - s.detector));
      if (!(s.detector < 1)) s.detector = 1;

      if (s.rate < 1) s.gain = Math.fround(s.gain + Math.fround(Math.fround(s.wanted - s.gain) * s.rate));
      else {
        const gain = Math.fround(s.gain * s.rate);
        s.gain = gain < 1 ? gain : 1;
      }
      const total = Math.fround(s.makeup * Math.fround(Math.sin(Math.fround(HALF_PI * s.gain))));
      const from = (at - DELAY + SIZE) & (SIZE - 1);
      outputs.outLeft = s.left[from] * total;
      outputs.outRight = s.right[from] * total;
      s.at = (at + 1) & (SIZE - 1);
    },
  }),
});
