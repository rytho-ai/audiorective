import { defineModule, dsp, param } from "@audiorective/core";

/**
 * BiquadFilterNode as Chromium computes it (platform/audio/biquad.cc and biquad_filter_handler.cc), written as a kernel.
 * The order of every operation and each rounding to float are part of the sound: at a high Q or a low frequency the
 * filter amplifies the last bit, so "simplifying" an expression here changes what is heard.
 */
// The prelude's functions, for the type checker. In `sample`, use nothing else from outside it: the kernel is copied as
// text, and a bundler may rename or inline a binding of this file.
declare function toFloat(x: number): number;
declare function exp2f(x: number): number;
declare function design(state: object, type: number, f: number, q: number, gain: number): void;

const prelude = `
const FLT_MIN = 1.1754943508222875e-38;

// the audio thread of Chromium flushes floats below the smallest normal one to zero
function toFloat(x) {
  const f = Math.fround(x);
  return Math.abs(f) < FLT_MIN ? 0 : f;
}

// 10^x as Chromium's pow10: a float exp, which overflows and underflows where a double one does not
function pow10(x) {
  return toFloat(Math.exp(toFloat(x * 2.30258509299404568402)));
}

// 2^(i / 32)
const POWERS = [
  1.0, 1.0218971486541166, 1.0442737824274138, 1.0671404006768237, 1.0905077326652577, 1.1143867425958924, 1.1387886347566916, 1.1637248587775775,
  1.189207115002721, 1.215247359980469, 1.241857812073484, 1.2690509571917332, 1.2968395546510096, 1.3252366431597413, 1.3542555469368927, 1.383909881963832,
  1.4142135623730951, 1.4451808069770467, 1.4768261459394993, 1.5091644275934228, 1.5422108254079407, 1.5759808451078865, 1.6104903319492543, 1.645755478153965,
  1.681792830507429, 1.718619298122478, 1.7562521603732995, 1.7947090750031072, 1.8340080864093424, 1.8741676341103, 1.9152065613971474, 1.9571441241754002,
];

// glibc's exp2f, which the node calls: it is not always the float nearest to 2^x, so its steps are repeated here
function exp2f(x) {
  let n = Math.floor(x * 32 + 0.5);
  if (n - x * 32 === 0.5 && n % 2 !== 0) n -= 1; // halves go to even
  const r = x - n / 32;
  const whole = Math.floor(n / 32);
  const scale = POWERS[n - 32 * whole] * Math.pow(2, whole);
  const z = 0.05550361559341535 * r + 0.2402284522445722;
  const y = (z * (r * r) + (0.6931471806916203 * r + 1)) * scale;
  return toFloat(y);
}

function set(s, b0, b1, b2, a0, a1, a2) {
  const inverse = 1 / a0;
  s.b0 = b0 * inverse;
  s.b1 = b1 * inverse;
  s.b2 = b2 * inverse;
  s.a1 = a1 * inverse;
  s.a2 = a2 * inverse;
}

function gainOnly(s, g) {
  set(s, g, 0, 0, 1, 0, 0);
}

// type: 0 lowpass, 1 highpass, 2 bandpass, 3 lowshelf, 4 highshelf, 5 peaking, 6 notch, 7 allpass
// f: frequency over nyquist
function design(s, type, f, q, gain) {
  const w0 = Math.PI * Math.max(0, Math.min(1, f));
  if (type === 0) {
    if (f >= 1) gainOnly(s, 1);
    else if (f > 0) {
      const alpha = Math.sin(w0) / (2 * pow10(q / 20));
      const cosw = Math.cos(w0);
      const beta = (1 - cosw) / 2;
      set(s, beta, 2 * beta, beta, 1 + alpha, -2 * cosw, 1 - alpha);
    } else gainOnly(s, 0);
  } else if (type === 1) {
    if (f >= 1) gainOnly(s, 0);
    else if (f > 0) {
      const alpha = Math.sin(w0) / (2 * pow10(q / 20));
      const cosw = Math.cos(w0);
      const beta = (1 + cosw) / 2;
      set(s, beta, -2 * beta, beta, 1 + alpha, -2 * cosw, 1 - alpha);
    } else gainOnly(s, 1);
  } else if (type === 3 || type === 4) {
    const a = pow10(gain / 40);
    if (f >= 1) gainOnly(s, type === 3 ? a * a : 1);
    else if (f > 0) {
      const slope = 1;
      // (1 / slope - 1) is 0, but 0 times an infinite (a + 1 / a) is NaN, as in the node
      const alpha = 0.5 * Math.sin(w0) * Math.sqrt((a + 1 / a) * (1 / slope - 1) + 2);
      const k = Math.cos(w0);
      const k2 = 2 * Math.sqrt(a) * alpha;
      const p = a + 1;
      const m = a - 1;
      if (type === 3) {
        set(s, a * (p - m * k + k2), 2 * a * (m - p * k), a * (p - m * k - k2), p + m * k + k2, -2 * (m + p * k), p + m * k - k2);
      } else {
        set(s, a * (p + m * k + k2), -2 * a * (m + p * k), a * (p + m * k - k2), p - m * k + k2, 2 * (m - p * k), p - m * k - k2);
      }
    } else gainOnly(s, type === 3 ? 1 : a * a);
  } else if (f > 0 && f < 1) {
    const positive = Math.max(0, q);
    const alpha = Math.sin(w0) / (2 * positive);
    const k = Math.cos(w0);
    if (type === 2) {
      if (positive > 0) set(s, alpha, 0, -alpha, 1 + alpha, -2 * k, 1 - alpha);
      else gainOnly(s, 1);
    } else if (type === 5) {
      const a = pow10(gain / 40);
      if (positive > 0) set(s, 1 + alpha * a, -2 * k, 1 - alpha * a, 1 + alpha / a, -2 * k, 1 - alpha / a);
      else gainOnly(s, a * a);
    } else if (type === 6) {
      if (positive > 0) set(s, 1, -2 * k, 1, 1 + alpha, -2 * k, 1 - alpha);
      else gainOnly(s, 0);
    } else {
      if (positive > 0) set(s, 1 - alpha, -2 * k, 1 + alpha, 1 + alpha, -2 * k, 1 - alpha);
      else gainOnly(s, -1);
    }
  } else gainOnly(s, type === 2 ? 0 : 1);
}
`;

/** The largest sample rate Chromium renders at is 768 kHz; the node's frequency goes up to half the rate. */
const MAX_FREQUENCY = 384000;
/** The node's largest gain: 40 * log10f(FLT_MAX). */
const MAX_GAIN = 1541.273681640625;

/**
 * A param with a bound left open, which the types do not allow for: at run time a missing bound means "any float".
 * The node's Q, and its gain downwards, take any float. Declaring ±3.4e38 instead makes the plugin build print C that
 * does not compile. The cost: a plugin knob on an open bound stops at 0 below and, for Q, at 1 above.
 */
const open = <Spec>(spec: Spec) => spec as Spec & { min: number; max: number };

export default defineModule({
  type: "biquad-filter",
  title: "Biquad filter",
  params: {
    type: param.choice({
      label: "Type",
      choices: ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"],
      default: "lowpass",
    }),
    frequency: param.number({ label: "Frequency", default: 350, min: 0, max: MAX_FREQUENCY, unit: "Hz" }),
    Q: param.number(open({ label: "Q", default: 1 })),
    gain: param.number(open({ label: "Gain", default: 0, max: MAX_GAIN, unit: "dB" })),
  },
  jacks: {
    in: { direction: "in", signal: "audio" },
    // not `moves: "frequency"`: the node clamps the frequency before it detunes, and rounds the detune to float
    octaves: { direction: "in", signal: "control", label: "Octaves" },
    out: { direction: "out", signal: "audio" },
  },
  dsp: dsp({
    prelude,
    state: () => ({
      type: -1,
      frequency: 0,
      q: 0,
      gain: 0,
      detune: 0,
      b0: 0,
      b1: 0,
      b2: 0,
      a1: 0,
      a2: 0,
      x1: 0,
      x2: 0,
      y1: 0,
      y2: 0,
    }),
    sample: (io) => {
      const s = io.state;
      const type = io.params.type;
      // the node reads a float too small to be normal as 0, in its settings as in its signal
      const frequency = toFloat(io.params.frequency);
      const q = toFloat(io.params.Q);
      const gain = toFloat(Math.min(1541.273681640625, io.params.gain)); // the node's largest
      // cents as the node gets them: float, NaN read as 0, within the range of its detune
      let detune = toFloat(toFloat(io.inputs.octaves) * 1200);
      if (Number.isNaN(detune)) detune = 0;
      detune = Math.max(-153600, Math.min(153600, detune));

      // a new type starts from silence, as the node does
      const changed = type !== s.type;
      if (changed) {
        s.x1 = 0;
        s.x2 = 0;
        s.y1 = 0;
        s.y2 = 0;
      }
      if (changed || frequency !== s.frequency || q !== s.q || gain !== s.gain || detune !== s.detune) {
        s.type = type;
        s.frequency = frequency;
        s.q = q;
        s.gain = gain;
        s.detune = detune;
        const nyquist = 0.5 * io.sampleRate;
        const f = Math.max(0, Math.min(nyquist, frequency)) / nyquist;
        design(s, type, f * exp2f(toFloat(detune / 1200)), q, gain);
      }

      const x = toFloat(io.inputs.in);
      // the node keeps its output, and so its feedback, in float
      const y = toFloat(s.b0 * x + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2);
      s.x2 = s.x1;
      s.x1 = x;
      s.y2 = s.y1;
      s.y1 = y;
      io.outputs.out = y;
    },
  }),
});
