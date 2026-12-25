/**
 * Chromium's BiquadFilterNode as a `dsp()` module.
 *
 * The roundings below are deliberate: they are what Chromium does, and at high Q or low frequencies the
 * output drifts audibly from the node without them.
 * - The filter memory and the detune are 32-bit floats; the coefficients are doubles.
 * - `10 ** x` is a 32-bit `expf(x * ln 10)`.
 * - `2 ** detune` is the 32-bit `exp2f` of glibc, which is not always the nearest float.
 * - Numbers too small for a normal 32-bit float are zero.
 *
 * One difference: where the node puts out NaN (such as a lowpass with Q near -760 dB or below), this puts out 0.
 * As in the node, the NaN stays in the filter memory, so the filter stays silent until `reset()`.
 */
import { defineModule, dsp, jack } from "@audiorective/core";

/** In the order of the Web Audio specification; the kernel gets the index. */
const TYPES = ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"] as const;

const FLOAT_MAX = 3.4028234663852886e38;
/** The node's upper limit for `gain`: 40 * log10(FLOAT_MAX) as a float. */
const GAIN_MAX = 1541.273681640625;
/** Half the highest sample rate of Web Audio. The kernel clamps to half the rate it runs at, as the node does. */
const FREQUENCY_MAX = 384000;

export default defineModule({
  type: "biquad",
  title: "Biquad filter",
  description: "The browser's BiquadFilterNode: eight filter types with frequency, Q and gain.",
  params: {
    type: { kind: "choice", default: "lowpass", choices: TYPES, label: "Type" },
    frequency: { kind: "number", default: 350, min: 0, max: FREQUENCY_MAX, unit: "Hz", label: "Frequency" },
    Q: { kind: "number", default: 1, min: -FLOAT_MAX, max: FLOAT_MAX, label: "Q" },
    gain: { kind: "number", default: 0, min: -FLOAT_MAX, max: GAIN_MAX, unit: "dB", label: "Gain" },
  },
  jacks: {
    in: jack.audioIn(),
    octaves: jack.controlIn({ description: "Moves the frequency by one octave per 1." }),
    out: jack.audioOut(),
  },
  dsp: dsp({
    prelude: `
      const FLOAT_MIN = 1.1754943508222875e-38;
      function flush(x) { return Math.abs(x) < FLOAT_MIN ? 0 : x; }
      function pow10f(x) { return flush(Math.fround(Math.exp(Math.fround(x * Math.LN10)))); }
      // glibc's exp2f, for a float x: 2 ** (k / 32) times its polynomial for the rest
      const C0 = 0.0000016938359250920212, C1 = 0.00023459809789509004, C2 = 0.021660849396613134;
      function exp2f(x) {
        if (x >= 128) return Infinity;
        if (x < -126) return 0;
        const z = x * 32;
        let k = Math.round(z);
        if (k - z === 0.5 && k % 2 !== 0) k -= 1;
        const r = z - k;
        return Math.fround(((C0 * r + C1) * (r * r) + (C2 * r + 1)) * Math.pow(2, k / 32));
      }
    `,
    // x1, x2, y1, y2: the filter memory. The rest keeps the coefficients until a setting changes.
    state: () => ({
      x1: 0,
      x2: 0,
      y1: 0,
      y2: 0,
      type: -1,
      f: 0,
      q: 0,
      g: 0,
      b0: 0,
      b1: 0,
      b2: 0,
      a1: 0,
      a2: 0,
    }),
    sample(io) {
      const s = io.state;
      const type = io.params.type;
      const nyquist = io.sampleRate / 2;
      const q = Math.fround(io.params.Q);
      const g = Math.fround(io.params.gain);
      // The frequency as a share of Nyquist: the knob is limited first, then the jack moves it.
      let f = Math.max(0, Math.min(Math.fround(nyquist), Math.fround(io.params.frequency))) / nyquist;
      let cents = Math.fround(Math.fround(io.inputs.octaves) * 1200);
      // as an AudioParam: NaN is the default, and the node's detune ends at 153600 cents
      if (cents !== cents) cents = 0;
      cents = Math.max(-153600, Math.min(153600, cents));
      if (cents !== 0) f *= exp2f(Math.fround(cents / 1200));
      // (0 Hz moved up past all bounds is 0 * Infinity; the NaN goes on into the coefficients)

      if (type !== s.type || f !== s.f || q !== s.q || g !== s.g) {
        s.type = type;
        s.f = f;
        s.q = q;
        s.g = g;
        const n = Math.max(0, Math.min(1, f));
        const w = Math.PI * n;
        const sin = Math.sin(w);
        const cos = Math.cos(w);
        // a plain gain of b0, unless the type sets the other coefficients below
        let b0 = 1,
          b1 = 0,
          b2 = 0,
          a0 = 1,
          a1 = 0,
          a2 = 0;

        if (type === 0 || type === 1) {
          // lowpass, highpass: Q is in dB
          if (n === 1) b0 = type === 0 ? 1 : 0;
          else if (n > 0) {
            const alpha = sin / (2 * pow10f(q / 20));
            const beta = type === 0 ? (1 - cos) / 2 : (1 + cos) / 2;
            b0 = beta;
            b1 = type === 0 ? 2 * beta : -2 * beta;
            b2 = beta;
            a0 = 1 + alpha;
            a1 = -2 * cos;
            a2 = 1 - alpha;
          } else b0 = type === 0 ? 0 : 1;
        } else if (type === 3 || type === 4) {
          // lowshelf, highshelf
          const A = pow10f(g / 40);
          if (n === 1) b0 = type === 3 ? A * A : 1;
          else if (n > 0) {
            const alpha = 0.5 * sin * Math.sqrt((A + 1 / A) * (1 / 1 - 1) + 2);
            const k2 = 2 * Math.sqrt(A) * alpha;
            const up = A + 1;
            const down = A - 1;
            if (type === 3) {
              b0 = A * (up - down * cos + k2);
              b1 = 2 * A * (down - up * cos);
              b2 = A * (up - down * cos - k2);
              a0 = up + down * cos + k2;
              a1 = -2 * (down + up * cos);
              a2 = up + down * cos - k2;
            } else {
              b0 = A * (up + down * cos + k2);
              b1 = -2 * A * (down + up * cos);
              b2 = A * (up + down * cos - k2);
              a0 = up - down * cos + k2;
              a1 = 2 * (down - up * cos);
              a2 = up - down * cos - k2;
            }
          } else b0 = type === 3 ? 1 : A * A;
        } else {
          // bandpass, peaking, notch, allpass: Q is linear
          const Q = Math.max(0, q);
          const A = type === 5 ? pow10f(g / 40) : 1;
          if (n > 0 && n < 1) {
            if (Q > 0) {
              const alpha = sin / (2 * Q);
              a0 = 1 + alpha;
              a1 = -2 * cos;
              a2 = 1 - alpha;
              if (type === 2) {
                b0 = alpha;
                b2 = -alpha;
              } else if (type === 5) {
                b0 = 1 + alpha * A;
                b1 = -2 * cos;
                b2 = 1 - alpha * A;
                a0 = 1 + alpha / A;
                a2 = 1 - alpha / A;
              } else if (type === 6) {
                b1 = -2 * cos;
                b2 = 1;
              } else {
                b0 = 1 - alpha;
                b1 = -2 * cos;
                b2 = 1 + alpha;
              }
            } else b0 = type === 5 ? A * A : type === 7 ? -1 : type === 6 ? 0 : 1;
          } else b0 = type === 2 ? 0 : 1;
        }

        const inverse = 1 / a0;
        s.b0 = b0 * inverse;
        s.b1 = b1 * inverse;
        s.b2 = b2 * inverse;
        s.a1 = a1 * inverse;
        s.a2 = a2 * inverse;
      }

      const x = flush(io.inputs.in);
      const y = flush(Math.fround(s.b0 * x + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2));
      s.x2 = s.x1;
      s.x1 = x;
      s.y2 = s.y1;
      s.y1 = y;
      io.outputs.out = y === y ? y : 0;
    },
  }),
});
