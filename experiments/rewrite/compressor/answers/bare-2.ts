/*
 * The browser's DynamicsCompressorNode as a dsp() module, for a stereo input.
 *
 * A port of Chromium's third_party/blink/renderer/platform/audio/dynamics_compressor.cc
 * (Copyright (C) 2011 Google Inc., BSD-style license). Chromium computes in 32-bit floats,
 * and slow envelopes depend on how those round, hence `Math.fround` after every step.
 *
 * As in the node, the output is 6 ms behind the input (the look-ahead). The module declares no
 * latency, just as the native node is not compensated for.
 */
import { defineModule, dsp, jack, param } from "@audiorective/core";

// what 'sample' uses from the prelude below, for the type checker
declare const DELAY: number;
declare function F(x: number): number;
declare function setCurve(state: object, threshold: number, knee: number, ratio: number): void;
declare function setEnvelope(state: object, attack: number, release: number): void;
declare function step(state: object, level: number): number;

const prelude = `
function F(x) { return Math.fround(x); }
const HALF_PI = Math.fround(Math.PI / 2);
const DB = Math.fround(0.05);
const DELAY = Math.min(1023, Math.floor(Math.fround(Math.fround(0.006) * sampleRate)));
const SAT_FRAMES = Math.fround(Math.fround(0.0025) * sampleRate);

// the adaptive release curve: a polynomial through four release zones
const Z1 = Math.fround(0.09), Z2 = Math.fround(0.16), Z3 = Math.fround(0.42), Z4 = Math.fround(0.98);
const KA = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(0.9999999999999998) * Z1) + Math.fround(Math.fround(1.8432219684323923e-16) * Z2)) - Math.fround(Math.fround(1.9373394351676423e-16) * Z3)) + Math.fround(Math.fround(8.824516011816245e-18) * Z4));
const KB = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(-1.5788320352845888) * Z1) + Math.fround(Math.fround(2.3305837032074286) * Z2)) - Math.fround(Math.fround(0.9141194204840429) * Z3)) + Math.fround(Math.fround(0.1623677525612032) * Z4));
const KC = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(0.5334142869106424) * Z1) - Math.fround(Math.fround(1.272736789213631) * Z2)) + Math.fround(Math.fround(0.9258856042207512) * Z3)) - Math.fround(Math.fround(0.18656310191776226) * Z4));
const KD = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(0.08783463138207234) * Z1) - Math.fround(Math.fround(0.1694162967925622) * Z2)) + Math.fround(Math.fround(0.08588057951595272) * Z3)) - Math.fround(Math.fround(0.00429891410546283) * Z4));
const KE = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(-0.042416883008123074) * Z1) + Math.fround(Math.fround(0.1115693827987602) * Z2)) - Math.fround(Math.fround(0.09764676325265872) * Z3)) + Math.fround(Math.fround(0.028494263462021576) * Z4));

function toLinear(db) { return F(Math.pow(10, F(DB * db))); }
// The node's log10f is not correctly rounded, and the search for the knee's k turns on its last bit:
// with Math.log10 some settings end up -48 dB from the node. So this is its algorithm (glibc's float
// log10f over its table-driven logf), with the bit operations written as arithmetic.
const LOG_INVC = [1.398907162146528, 1.3403141896637998, 1.286432210124115, 1.2367150214269895, 1.1906977166711752, 1.1479821020556429, 1.1082251448272158, 1.0711297413057381, 1.036437278977283, 1.0, 0.9492859795739057, 0.8951049428609004, 0.8476821620351103, 0.8050314851692001, 0.7664671008843108, 0.731428603316328];
const LOG_C = [-0.33569133332882284, -0.2929040563774074, -0.2518726580937369, -0.21245868807117255, -0.17453945183745634, -0.1380057072319758, -0.10275976698545139, -0.06871392447020525, -0.0357891387398228, 0.0, 0.05204517742929496, 0.11081431298787942, 0.1652495223695143, 0.21687389031699977, 0.2659635028121397, 0.3127556664073557];
const LOG_A0 = -0.25089342214237154, LOG_A1 = 0.333456765744066, LOG_A2 = -0.4999997485802103;
// logf of a number from 0.5 to 2
function logNear1(v) {
  let z = v;
  let n = 0;
  if (v < 0.69921875) { z = v * 2; n = -1; }
  else if (v >= 1.3984375) { z = v * 0.5; n = 1; }
  const i = Math.floor(z < 1 ? (z - 0.5) * 32 - 6.375 : 9.625 + (z - 1) * 16);
  const r = z * LOG_INVC[i] - 1;
  const r2 = r * r;
  let y = LOG_A1 * r + LOG_A2;
  y = LOG_A0 * r2 + y;
  return F(y * r2 + (LOG_C[i] + n * Math.LN2 + r));
}
function log10f(x) {
  if (!(x > 0)) return x === 0 ? -Infinity : NaN;
  if (x === Infinity) return x;
  const e = Math.floor(Math.log2(x));
  const up = e < 0 ? 1 : 0;
  const n = e + up;
  const v = x * Math.pow(2, -n);
  const z = F(F(n * F(7.9034151668e-7)) + F(F(0.4342944920063019) * logNear1(v)));
  return F(z + F(n * F(0.3010292053222656)));
}
function toDb(x) { return F(20 * log10f(x)); }

// the knee: linear up to the threshold, then an exponential towards threshold + 1 / k
function kneeCurve(x, k, threshold) {
  if (x < threshold) return x;
  const e = F(Math.exp(F(-k * F(x - threshold))));
  return F(threshold + F(F(1 - e) / k));
}

// the k with which the knee ends at the ratio's slope
function kAtSlope(slope, dbThreshold, dbKnee, threshold) {
  const dbX = F(dbThreshold + dbKnee);
  const x = toLinear(dbX);
  let x2 = 1;
  let dbX2 = 0;
  if (!(x < threshold)) {
    x2 = F(x * 1.001);
    dbX2 = toDb(x2);
  }
  let lo = F(0.1);
  let hi = 10000;
  let k = 5;
  let got = 1;
  for (let i = 0; i < 15; i++) {
    if (!(x < threshold)) {
      const y = toDb(kneeCurve(x, k, threshold));
      const y2 = toDb(kneeCurve(x2, k, threshold));
      got = F(F(y2 - y) / F(dbX2 - dbX));
    }
    if (got < slope) hi = k;
    else lo = k;
    k = F(Math.sqrt(F(lo * hi)));
  }
  return k;
}

// the whole static curve: the knee, then a constant ratio
function saturate(x, s) {
  if (x < s.kneeEnd) return kneeCurve(x, s.k, s.threshold);
  return toLinear(F(s.dbYKneeEnd + F(s.slope * F(toDb(x) - s.dbKneeEnd))));
}

function setCurve(s, dbThreshold, dbKnee, ratio) {
  s.dbT = dbThreshold;
  s.dbK = dbKnee;
  s.ratio = ratio;
  s.threshold = toLinear(dbThreshold);
  s.slope = F(1 / ratio);
  s.k = kAtSlope(s.slope, dbThreshold, dbKnee, s.threshold);
  s.dbKneeEnd = F(dbThreshold + dbKnee);
  s.kneeEnd = toLinear(s.dbKneeEnd);
  s.dbYKneeEnd = toDb(kneeCurve(s.kneeEnd, s.k, s.threshold));
  s.makeup = F(Math.pow(F(1 / saturate(1, s)), F(0.6)));
}

// once every 32 frames: how fast the gain goes where it should
function setEnvelope(s, attack, release) {
  if (!(s.detector - s.detector === 0)) s.detector = 1;
  s.desired = F(F(Math.asin(s.detector)) / HALF_PI);
  const releasing = s.desired > s.gain;
  let diff = releasing ? -1 : 1;
  if (s.desired !== 0) diff = toDb(F(s.gain / s.desired));
  if (releasing) {
    s.maxDiff = -1;
    if (!(diff - diff === 0)) diff = -1;
    let x = diff < -12 ? -12 : diff > 0 ? 0 : diff;
    x = F(0.25 * F(x + 12));
    const x2 = F(x * x);
    const x3 = F(x2 * x);
    const x4 = F(x2 * x2);
    const frames = F(sampleRate * release);
    let y = F(F(frames * KA) + F(F(frames * KB) * x));
    y = F(y + F(F(frames * KC) * x2));
    y = F(y + F(F(frames * KD) * x3));
    y = F(y + F(F(frames * KE) * x4));
    s.rate = toLinear(F(5 / y));
  } else {
    if (!(diff - diff === 0)) diff = 1;
    if (s.maxDiff === -1 || s.maxDiff < diff) s.maxDiff = diff;
    const atten = s.maxDiff > 0.5 ? s.maxDiff : 0.5;
    const least = F(0.001);
    const frames = F((attack > least ? attack : least) * sampleRate);
    s.rate = F(1 - F(Math.pow(F(0.25 / atten), F(1 / frames))));
  }
}

// every frame: follow the undelayed level, and give the gain for the delayed one
function step(s, level) {
  const shaped = saturate(level, s);
  const attenuation = level <= F(0.0001) ? 1 : F(shaped / level);
  let db = -toDb(attenuation);
  db = db > 2 ? db : 2;
  const recover = F(toLinear(F(db / SAT_FRAMES)) - 1);
  const rate = attenuation > s.detector ? recover : 1;
  let detector = F(s.detector + F(F(attenuation - s.detector) * rate));
  detector = detector < 1 ? detector : 1;
  if (!(detector - detector === 0)) detector = 1;
  s.detector = detector;

  if (s.rate < 1) {
    s.gain = F(s.gain + F(F(s.desired - s.gain) * s.rate));
  } else {
    // "< 1 ? : 1" also turns the NaN of 0 * Infinity (release 0) into 1
    const g = F(s.gain * s.rate);
    s.gain = g < 1 ? g : 1;
  }
  return F(s.makeup * F(Math.sin(F(HALF_PI * s.gain))));
}
`;

const Compressor = defineModule({
  type: "compressor",
  title: "Compressor",
  description: "Turns down what is loud: the browser's DynamicsCompressorNode.",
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
    prelude,
    state: () => ({
      lineLeft: new Float32Array(1024),
      lineRight: new Float32Array(1024),
      frame: 0,
      // the curve, made from the knobs when they change
      dbT: 1,
      dbK: -1,
      ratio: -1,
      threshold: 0,
      slope: 1,
      k: 5,
      dbKneeEnd: 0,
      kneeEnd: 0,
      dbYKneeEnd: 0,
      makeup: 1,
      // the envelope, as the node starts it
      detector: 0,
      gain: 1,
      maxDiff: -1,
      desired: 0,
      rate: 0,
    }),
    sample({ inputs, outputs, params, state: s }) {
      const at = s.frame & 1023;
      if ((s.frame & 31) === 0) {
        if (params.threshold !== s.dbT || params.knee !== s.dbK || params.ratio !== s.ratio) setCurve(s, params.threshold, params.knee, params.ratio);
        setEnvelope(s, params.attack, params.release);
      }
      const left = inputs.left;
      const right = inputs.right;
      s.lineLeft[at] = left;
      s.lineRight[at] = right;
      const l = Math.abs(left);
      const r = Math.abs(right);
      const gain = step(s, r > l ? r : l);
      const back = (s.frame - DELAY) & 1023;
      outputs.outLeft = F(s.lineLeft[back] * gain);
      outputs.outRight = F(s.lineRight[back] * gain);
      // only its place within 1024 matters
      s.frame = (s.frame + 1) & 1023;
    },
  }),
});

export default Compressor;
