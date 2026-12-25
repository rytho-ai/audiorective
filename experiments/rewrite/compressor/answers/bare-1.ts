import { defineModule, dsp, jack, param } from "@audiorective/core";

/**
 * The browser's DynamicsCompressorNode as a dsp() module, after Chromium's `DynamicsCompressor` (Blink, BSD license): a stereo linked
 * peak detector, a soft knee into a straight ratio, automatic makeup gain, an adaptive release and 6 ms of look-ahead.
 * Chromium computes in 32-bit floats; `Math.fround` keeps the slow envelopes on the same path.
 */
const kernel = dsp({
  // the look-ahead at 48000 Hz; it is 6 ms at every rate, and a kernel can declare only one number
  latency: 288,
  prelude: `
const HALF_PI = Math.fround(Math.PI / 2);
const DELAY = Math.floor(Math.fround(0.006) * sampleRate);
const SAT_RELEASE_FRAMES = Math.fround(Math.fround(0.0025) * sampleRate);
// The knee search and, with a very short release, the gain loop turn on the last bit of these functions, so they are glibc's (the ones
// Chromium calls on Linux) bit for bit; with plain fround(Math.log10(x)) and the like some settings are more than -60 dB off.
const INVC = [
  1.398907162146528, 1.3403141896637998, 1.286432210124115, 1.2367150214269895, 1.1906977166711752, 1.1479821020556429, 1.1082251448272158, 1.0711297413057381, 1.036437278977283, 1, 0.9492859795739057, 0.8951049428609004, 0.8476821620351103, 0.8050314851692001, 0.7664671008843108, 0.731428603316328,
];
const LOGC = [
  -0.33569133332882284, -0.2929040563774074, -0.2518726580937369, -0.21245868807117255, -0.17453945183745634, -0.1380057072319758, -0.10275976698545139, -0.06871392447020525, -0.0357891387398228, 0, 0.05204517742929496, 0.11081431298787942, 0.1652495223695143, 0.21687389031699977, 0.2659635028121397, 0.3127556664073557,
];
function logf(x) {
  if (x === 1) return 0;
  const k = Math.floor(Math.log2(x / 0.69921875));
  const z = x / Math.pow(2, k);
  const i = z < 1 ? Math.floor((z - 0.69921875) * 32) : Math.floor(9.625 + (z - 1) * 16);
  const r = z * INVC[i] - 1, r2 = r * r;
  const p = -0.25089342214237154 * r2 + (0.333456765744066 * r + -0.4999997485802103);
  return Math.fround(p * r2 + (LOGC[i] + k * Math.LN2 + r));
}
function log10f(x) {
  if (!(x > 0 && Number.isFinite(x))) return Math.log(x);
  let e = Math.floor(Math.log2(x));
  if (Math.pow(2, e) > x) e -= 1;
  const y = e < 0 ? e + 1 : e;
  const low = Math.fround(Math.fround(y * Math.fround(7.9034151668e-7)) + Math.fround(Math.fround(0.43429449201) * logf(x / Math.pow(2, y))));
  return Math.fround(low + Math.fround(y * Math.fround(0.30102920532)));
}
// glibc's powf and expf, likewise. LOG2C is the table of powf's logarithm, TWO the powers 2^(i / 32) both use.
const LOG2C = [
  -0.48430022186289673, -0.42257122959194704, -0.3633754347673556, -0.30651309567405577, -0.25180720160537634, -0.19910014943794563, -0.14825100623281615, -0.09913323807318392, -0.051632812977629436, 0, 0.07508531937943004, 0.15987125980713107, 0.2384046664317681, 0.31288288605863257, 0.38370422656453185, 0.451211048935815,
];
const TWO = [
  1, 1.0218971486541166, 1.0442737824274138, 1.0671404006768237, 1.0905077326652577, 1.1143867425958924, 1.1387886347566916, 1.1637248587775775, 1.189207115002721, 1.215247359980469, 1.241857812073484, 1.2690509571917332, 1.2968395546510096, 1.3252366431597413, 1.3542555469368927, 1.383909881963832, 1.4142135623730951, 1.4451808069770467, 1.4768261459394993, 1.5091644275934228, 1.5422108254079407, 1.5759808451078865, 1.6104903319492543, 1.645755478153965, 1.681792830507429, 1.718619298122478, 1.7562521603732995, 1.7947090750031072, 1.8340080864093424, 1.8741676341103, 1.9152065613971474, 1.9571441241754002,
];
function twoTo(n) { const whole = Math.floor(n / 32); return Math.pow(2, whole) * TWO[n - 32 * whole]; }
function powf(x, y) {
  const k = Math.floor(Math.log2(x / 0.69921875));
  const z = x / Math.pow(2, k);
  const i = z < 1 ? Math.floor((z - 0.69921875) * 32) : Math.floor(9.625 + (z - 1) * 16);
  const r = z * INVC[i] - 1, r2 = r * r;
  const log = (0.288457581109214 * r + -0.36092606229713164) * (r2 * r2) + ((0.480898481472577 * r + -0.7213474675006291) * r2 + (1.4426950408774342 * r + (LOG2C[i] + k)));
  const e = y * log;
  if (!Number.isFinite(e)) return Math.pow(2, e);
  const n = Math.round(e * 32), f = e - n / 32;
  return Math.fround(((0.05550361559341535 * f + 0.2402284522445722) * (f * f) + (0.6931471806916203 * f + 1)) * twoTo(n));
}
function expf(x) {
  const e = 46.16624130844683 * x;
  const n = Math.round(e), f = e - n;
  return Math.fround(((1.6938359250920212e-06 * f + 0.00023459809789509004) * (f * f) + (0.021660849396613134 * f + 1)) * twoTo(n));
}
function toDb(x) { return Math.fround(20 * log10f(x)); }
function toLinear(db) { return powf(10, Math.fround(Math.fround(0.05) * db)); }
// glibc's asinf for 0 to 1, for the same reason: with a very short release the gain loop grows a difference in the last bit
function asinPoly(t) {
  return Math.fround(t * Math.fround(Math.fround(1.666675248e-1) + Math.fround(t * Math.fround(Math.fround(7.495297643e-2) + Math.fround(t * Math.fround(Math.fround(4.547037598e-2) + Math.fround(t * Math.fround(Math.fround(2.417951451e-2) + Math.fround(t * Math.fround(4.21663088e-2))))))))));
}
function asinf(x) {
  if (x >= 1) return HALF_PI;
  if (x < 0.5) return Math.fround(x + Math.fround(x * asinPoly(Math.fround(x * x))));
  const t = Math.fround(Math.fround(1 - x) * 0.5);
  const p = asinPoly(t);
  const root = Math.fround(Math.sqrt(t));
  const lost = Math.fround(-4.37113900018624283e-8);
  if (x >= Math.fround(0.975)) return Math.fround(HALF_PI - Math.fround(Math.fround(2 * Math.fround(root + Math.fround(root * p))) - lost));
  // the upper half of the root: its last 12 bits cleared
  const step = Math.pow(2, Math.floor(Math.log2(root)) - 11);
  const w = Math.floor(root / step) * step;
  const c = Math.fround(Math.fround(t - Math.fround(w * w)) / Math.fround(root + w));
  const a = Math.fround(Math.fround(Math.fround(2 * root) * p) - Math.fround(lost - Math.fround(2 * c)));
  const quarter = Math.fround(Math.PI / 4);
  const b = Math.fround(quarter - Math.fround(2 * w));
  return Math.fround(quarter - Math.fround(a - b));
}
// the knee: straight up to the threshold, then bending over, as sharply as k says
function kneeCurve(x, k, t) {
  if (x < t) return x;
  return Math.fround(t + Math.fround(Math.fround(1 - expf(Math.fround(-k * Math.fround(x - t)))) / k));
}
// the k with which the knee ends at the slope 1 / ratio
function kAtSlope(x, t, slope) {
  let lo = Math.fround(0.1), hi = 10000, k = 5;
  const x2 = Math.fround(x * 1.001);
  const run = Math.fround(toDb(x2) - toDb(x));
  for (let i = 0; i < 15; i++) {
    let m = 1;
    if (!(x < t)) m = Math.fround(Math.fround(toDb(kneeCurve(x2, k, t)) - toDb(kneeCurve(x, k, t))) / run);
    if (m < slope) hi = k;
    else lo = k;
    k = Math.fround(Math.sqrt(Math.fround(lo * hi)));
  }
  return k;
}
// the level that comes out for the level x
function saturate(s, x) {
  if (x < s.kneeEnd) return kneeCurve(x, s.k, s.linear);
  return toLinear(Math.fround(s.kneeEndOutDb + Math.fround(s.slope * Math.fround(toDb(x) - s.kneeEndDb))));
}
function setCurve(s, threshold, knee, ratio) {
  s.threshold = threshold;
  s.knee = knee;
  s.ratio = ratio;
  s.linear = toLinear(threshold);
  s.slope = Math.fround(1 / ratio);
  s.kneeEndDb = Math.fround(threshold + knee);
  s.kneeEnd = toLinear(s.kneeEndDb);
  s.k = kAtSlope(s.kneeEnd, s.linear, s.slope);
  s.kneeEndOutDb = toDb(kneeCurve(s.kneeEnd, s.k, s.linear));
  s.makeup = powf(Math.fround(1 / saturate(s, 1)), Math.fround(0.6));
}
// how the gain moves over the next 32 frames: below 1 it is the share of the way down, from 1 up a factor on the way back
function setRate(s, attack, release) {
  s.target = Math.fround(asinf(s.detector) / HALF_PI);
  let diff = toDb(Math.fround(s.gain / s.target));
  if (s.target > s.gain) {
    s.maxDiff = -1;
    if (!Number.isFinite(diff)) diff = -1;
    // the release is quicker the more the gain has to come back
    const frames = Math.fround(sampleRate * release);
    const y1 = frames * 0.09;
    const y2 = frames * 0.16;
    const y3 = frames * 0.42;
    const y4 = frames * 0.98;
    const a = Math.fround(Math.fround(0.9999999999999998 * y1) + Math.fround(1.8432219684323923e-16 * y2) + Math.fround(-1.9373394351676423e-16 * y3) + Math.fround(8.824516011816245e-18 * y4));
    const b = Math.fround(Math.fround(-1.5788320352845888 * y1) + Math.fround(2.3305837032074286 * y2) + Math.fround(-0.9141194204840429 * y3) + Math.fround(0.1623677525612032 * y4));
    const c = Math.fround(Math.fround(0.5334142869106424 * y1) + Math.fround(-1.272736789213631 * y2) + Math.fround(0.9258856042207512 * y3) + Math.fround(-0.18656310191776226 * y4));
    const d = Math.fround(Math.fround(0.08783463138207234 * y1) + Math.fround(-0.1694162967925622 * y2) + Math.fround(0.08588057951595272 * y3) + Math.fround(-0.00429891410546283 * y4));
    const e = Math.fround(Math.fround(-0.042416883008123074 * y1) + Math.fround(0.1115693827987602 * y2) + Math.fround(-0.09764676325265872 * y3) + Math.fround(0.028494263462021576 * y4));
    const x = Math.fround(0.25 * (Math.max(-12, Math.min(0, diff)) + 12));
    const x2 = Math.fround(x * x), x3 = Math.fround(x2 * x), x4 = Math.fround(x2 * x2);
    const n = Math.fround(a + b * x + c * x2 + d * x3 + e * x4);
    s.rate = toLinear(Math.fround(5 / n));
  } else {
    if (!Number.isFinite(diff)) diff = 1;
    if (s.maxDiff === -1 || s.maxDiff < diff) s.maxDiff = diff;
    const frames = Math.fround(Math.max(Math.fround(0.001), attack) * sampleRate);
    s.rate = Math.fround(1 - powf(Math.fround(0.25 / Math.max(0.5, s.maxDiff)), Math.fround(1 / frames)));
  }
}
// one frame of the peak detector and of the gain that follows it
function follow(s, level) {
  let attenuation = 1;
  if (level > Math.fround(0.0001)) attenuation = Math.fround(saturate(s, level) / level);
  let next = attenuation;
  if (attenuation > s.detector) {
    const db = Math.max(2, -toDb(attenuation));
    const rate = Math.fround(toLinear(Math.fround(db / SAT_RELEASE_FRAMES)) - 1);
    next = Math.fround(s.detector + Math.fround(Math.fround(attenuation - s.detector) * rate));
  }
  s.detector = Number.isFinite(next) ? Math.min(1, next) : 1;
  if (s.rate < 1) s.gain = Math.fround(s.gain + Math.fround(Math.fround(s.target - s.gain) * s.rate));
  else s.gain = Math.min(1, Math.fround(s.gain * s.rate));
  return Math.fround(s.makeup * Math.fround(Math.sin(Math.fround(HALF_PI * s.gain))));
}
`,
  state: () => ({
    left: new Float32Array(1024),
    right: new Float32Array(1024),
    frame: 0,
    threshold: 1,
    knee: -1,
    ratio: 0,
    linear: 1,
    slope: 1,
    kneeEndDb: 0,
    kneeEnd: 1,
    kneeEndOutDb: 0,
    k: 1,
    makeup: 1,
    detector: 0,
    gain: 1,
    maxDiff: -1,
    target: 0,
    rate: 1,
  }),
  sample({ inputs, outputs, params, state: s }) {
    const i = s.frame;
    // like the node, look at the knobs every 32 frames and keep them in its ranges
    if (i % 32 === 0) {
      const threshold = Math.max(-100, Math.min(0, params.threshold));
      const knee = Math.max(0, Math.min(40, params.knee));
      const ratio = Math.max(1, Math.min(20, params.ratio));
      if (threshold !== s.threshold || knee !== s.knee || ratio !== s.ratio) setCurve(s, threshold, knee, ratio);
      setRate(s, Math.max(0, Math.min(1, params.attack)), Math.max(0, Math.min(1, params.release)));
    }
    const left = Math.fround(inputs.left);
    const right = Math.fround(inputs.right);
    s.left[i] = left;
    s.right[i] = right;
    let level = 0;
    if (Math.abs(left) > level) level = Math.abs(left);
    if (Math.abs(right) > level) level = Math.abs(right);
    const total = follow(s, level);
    const read = (i - DELAY) & 1023;
    outputs.outLeft = s.left[read] * total;
    outputs.outRight = s.right[read] * total;
    s.frame = (i + 1) & 1023;
  },
});

export default defineModule({
  type: "compressor",
  title: "Compressor",
  description: "The browser's DynamicsCompressorNode: turns loud parts down, and the whole up to make up for it.",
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
  dsp: kernel,
});
