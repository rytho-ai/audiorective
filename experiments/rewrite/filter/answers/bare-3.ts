import { defineModule, dsp, jack, param } from "@audiorective/core";

/** The largest float: how far the node's `Q` and `gain` reach. */
const FLOAT_MAX = 3.4028234663852886e38;
/**
 * That bound for a param, as a `Number` object. The plugin build writes a bound that is `Number.isInteger` with ".0" after it, and
 * "3.4028234663852886e+38.0" is not C. An object is not an integer, so it is written as it is; comparing, arithmetic and JSON read it as the number.
 */
const bound = (x: number) => Object(x) as number;

// the helpers of the prelude below, for the type checker
declare function flush(v: number): number;
declare function exp2f(x: number): number;
declare function design(c: Float64Array, type: number, f: number, q: number, gain: number): void;

/** BiquadFilterNode as Chromium computes it (Blink's biquad.cc and biquad_filter_handler.cc), in the same order of operations. Mono. */
export default defineModule({
  type: "biquad",
  title: "Biquad filter",
  description: "The browser's BiquadFilterNode as a dsp module.",
  params: {
    type: param.choice({
      label: "Type",
      default: "lowpass",
      choices: ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"],
    }),
    // the node stops at half the sample rate; the kernel does that, so this is half of the highest rate a browser runs at
    frequency: param.number({ label: "Frequency", default: 350, min: 0, max: 384000, unit: "Hz" }),
    Q: param.number({ label: "Q", default: 1, min: bound(-FLOAT_MAX), max: bound(FLOAT_MAX) }),
    gain: param.number({ label: "Gain", default: 0, min: bound(-FLOAT_MAX), max: 1541.273681640625, unit: "dB" }),
  },
  jacks: {
    in: jack.audioIn(),
    out: jack.audioOut(),
    octaves: jack.controlIn({ label: "Octaves", description: "Moves the frequency by one octave per 1." }),
  },
  dsp: dsp({
    prelude: `
// c: b0, b1, b2, a1, a2 (as given), then a0
function put(c, b0, b1, b2, a0, a1, a2) {
  const n = 1 / a0;
  c[0] = b0 * n; c[1] = b1 * n; c[2] = b2 * n; c[3] = a1 * n; c[4] = a2 * n;
}
function constant(c, g) { put(c, g, 0, 0, 1, 0, 0); }
// 10^x in single precision, as the node does it
function pow10(x) {
  const v = Math.fround(Math.exp(Math.fround(x * Math.LN10)));
  return v < 1.1754943508222875e-38 ? 0 : v;
}
// type: its index in the choices. f: 1 is half the sample rate
function design(c, type, f0, q0, gain) {
  let f = f0 < 0 ? 0 : f0;
  if (type !== 2 && f > 1) f = 1;
  if (type < 2) {
    if (f === 1) constant(c, type === 0 ? 1 : 0);
    else if (f > 0) {
      const res = pow10(q0 / 20);
      const theta = Math.PI * f;
      const alpha = Math.sin(theta) / (2 * res);
      const cosw = Math.cos(theta);
      const beta = type === 0 ? (1 - cosw) / 2 : (1 + cosw) / 2;
      put(c, beta, type === 0 ? 2 * beta : -2 * beta, beta, 1 + alpha, -2 * cosw, 1 - alpha);
    } else constant(c, type === 0 ? 0 : 1);
    return;
  }
  if (type === 3 || type === 4) {
    const a = pow10(gain / 40);
    if (f === 1) constant(c, type === 3 ? a * a : 1);
    else if (f > 0) {
      const w0 = Math.PI * f;
      const alpha = 0.5 * Math.sin(w0) * Math.sqrt((a + 1 / a) * 0 + 2);
      const k = Math.cos(w0);
      const k2 = 2 * Math.sqrt(a) * alpha;
      const p = a + 1, m = a - 1;
      if (type === 3) put(c, a * (p - m * k + k2), 2 * a * (m - p * k), a * (p - m * k - k2), p + m * k + k2, -2 * (m + p * k), p + m * k - k2);
      else put(c, a * (p + m * k + k2), -2 * a * (m + p * k), a * (p + m * k - k2), p - m * k + k2, 2 * (m - p * k), p - m * k - k2);
    } else constant(c, type === 3 ? 1 : a * a);
    return;
  }
  const q = q0 < 0 ? 0 : q0;
  const a = type === 5 ? pow10(gain / 40) : 1;
  if (f > 0 && f < 1) {
    if (q > 0) {
      const w0 = Math.PI * f;
      const alpha = Math.sin(w0) / (2 * q);
      const k = Math.cos(w0);
      if (type === 2) put(c, alpha, 0, -alpha, 1 + alpha, -2 * k, 1 - alpha);
      else if (type === 5) put(c, 1 + alpha * a, -2 * k, 1 - alpha * a, 1 + alpha / a, -2 * k, 1 - alpha / a);
      else if (type === 6) put(c, 1, -2 * k, 1, 1 + alpha, -2 * k, 1 - alpha);
      else put(c, 1 - alpha, -2 * k, 1 + alpha, 1 + alpha, -2 * k, 1 - alpha);
    } else constant(c, type === 2 ? 1 : type === 5 ? a * a : type === 6 ? 0 : -1);
  } else constant(c, type === 2 ? 0 : 1);
}
// 2^x in single precision, the way the node's C library (glibc's exp2f) rounds it: 2^(k/32) times a cubic in the rest
function exp2f(x) {
  if (x >= 128) return Infinity;
  if (x < -150) return 0;
  const z = x * 32;
  let k = Math.floor(z + 0.5);
  if (k - z === 0.5 && k % 2 !== 0) k -= 1;
  const r = x - k / 32;
  const whole = Math.floor(k / 32);
  const scale = Math.pow(2, (k - 32 * whole) / 32) * Math.pow(2, whole);
  return Math.fround(((0.05550361559341535 * r + 0.2402284522445722) * (r * r) + (0.6931471806916203 * r + 1)) * scale);
}
// the audio thread of the node takes numbers this small as zero
function flush(v) { return v < 1.1754943508222875e-38 && v > -1.1754943508222875e-38 ? 0 : v; }
`,
    state: () => ({ c: new Float64Array(5), x1: 0, x2: 0, y1: 0, y2: 0, type: -1, f: -1, q: 0, gain: 0, cents: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const nyquist = 0.5 * sampleRate;
      const type = params.type;
      const f = flush(Math.min(params.frequency, Math.fround(nyquist)));
      const q = flush(params.Q);
      const gain = flush(params.gain);
      // the node's detune: cents in single precision, and its range
      let cents = Math.fround(inputs.octaves * 1200);
      if (cents !== cents) cents = 0;
      cents = flush(Math.max(-153600, Math.min(153600, cents)));
      if (type !== s.type || f !== s.f || q !== s.q || gain !== s.gain || cents !== s.cents) {
        // a new type starts from silence
        if (type !== s.type) {
          s.x1 = 0;
          s.x2 = 0;
          s.y1 = 0;
          s.y2 = 0;
        }
        s.type = type;
        s.f = f;
        s.q = q;
        s.gain = gain;
        s.cents = cents;
        let w = f / nyquist;
        // in single precision: 0 below -126 octaves, infinite from 128
        if (cents !== 0) w *= flush(exp2f(Math.fround(cents / 1200)));
        design(s.c, type, w, q, gain);
      }
      const c = s.c;
      const x = flush(inputs.in);
      // the node feeds back its output in single precision
      const y = flush(Math.fround(c[0] * x + c[1] * s.x1 + c[2] * s.x2 - c[3] * s.y1 - c[4] * s.y2));
      s.x2 = s.x1;
      s.x1 = x;
      s.y2 = s.y1;
      s.y1 = y;
      outputs.out = y;
    },
  }),
});
