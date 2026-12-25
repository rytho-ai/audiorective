import { defineModule, dsp, jack, param } from "@audiorective/core";

/** The largest 32-bit float: where the node's ranges end. */
const MAX = 3.4028234663852886e38;

/**
 * Chromium's `BiquadFilterNode`, written out. Its arithmetic is copied, not only its formulas, because at low frequencies and high Q
 * a difference in the last bit grows into an audible one:
 *
 * - coefficients in double precision, but the resonance (lowpass, highpass), the shelf and peak gain `A` and the detune ratio in single;
 * - each output sample is rounded to single precision and fed back like that;
 * - numbers too small for a normal single are zero, as on the browser's audio thread. This is what makes a `Q` below about -759 dB
 *   (lowpass, highpass) or a `gain` below about -1517 dB (shelves, peaking) turn the node to NaN;
 * - as in the node, a NaN stays in the filter until `type` changes, and a change of `type` clears it.
 */
export default defineModule({
  type: "biquad-filter",
  title: "Filter",
  description: "The browser's BiquadFilterNode.",
  params: {
    type: param.choice({
      label: "Type",
      default: "lowpass",
      choices: ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"],
    }),
    // the node ends at half the sample rate; this is half the highest rate there is, and the kernel holds it to the rate in use
    frequency: param.number({ label: "Frequency", default: 350, min: 0, max: 384000, unit: "Hz" }),
    Q: param.number({ label: "Q", default: 1, min: -MAX, max: MAX }),
    gain: param.number({ label: "Gain", default: 0, min: -MAX, max: 1541.273681640625, unit: "dB" }),
  },
  jacks: {
    in: jack.audioIn(),
    out: jack.audioOut(),
    octaves: jack.controlIn({ label: "Octaves", description: "Moves the frequency by one octave per 1." }),
  },
  dsp: dsp({
    prelude: `
// to single precision, with nothing below the smallest normal one
function single(v) { const f = Math.fround(v); return f < 1.1754943508222875e-38 && f > -1.1754943508222875e-38 ? 0 : f; }
function set(s, b0, b1, b2, a0, a1, a2) {
  const k = 1 / a0;
  s.b0 = b0 * k; s.b1 = b1 * k; s.b2 = b2 * k; s.a1 = a1 * k; s.a2 = a2 * k;
}
// b0 alone: a plain gain
function flat(s, g) { set(s, g, 0, 0, 1, 0, 0); }
// n: the frequency as a part of half the sample rate, 0 to 1
function design(s, type, n, Q, gain) {
  const w = Math.PI * n;
  const sn = Math.sin(w);
  const cs = Math.cos(w);
  const inside = n > 0 && n < 1;
  if (type === 0 || type === 1) {
    const high = type === 1;
    if (!inside) { flat(s, (n === 1) !== high ? 1 : 0); return; }
    const alpha = sn / (2 * single(Math.exp(Math.fround(Q * (Math.LN10 / 20)))));
    const beta = high ? (1 + cs) / 2 : (1 - cs) / 2;
    set(s, beta, high ? -2 * beta : 2 * beta, beta, 1 + alpha, -2 * cs, 1 - alpha);
    return;
  }
  const q = Q > 0 ? Q : 0;
  const alphaQ = sn / (2 * q);
  if (type === 2) {
    if (!inside) flat(s, 0);
    else if (q > 0) set(s, alphaQ, 0, -alphaQ, 1 + alphaQ, -2 * cs, 1 - alphaQ);
    else flat(s, 1);
    return;
  }
  if (type === 6) {
    if (!inside) flat(s, 1);
    else if (q > 0) set(s, 1, -2 * cs, 1, 1 + alphaQ, -2 * cs, 1 - alphaQ);
    else flat(s, 0);
    return;
  }
  if (type === 7) {
    if (!inside) flat(s, 1);
    else if (q > 0) set(s, 1 - alphaQ, -2 * cs, 1 + alphaQ, 1 + alphaQ, -2 * cs, 1 - alphaQ);
    else flat(s, -1);
    return;
  }
  const A = single(Math.exp(Math.fround(gain * (Math.LN10 / 40))));
  if (type === 5) {
    if (!inside) flat(s, 1);
    else if (q > 0) set(s, 1 + alphaQ * A, -2 * cs, 1 - alphaQ * A, 1 + alphaQ / A, -2 * cs, 1 - alphaQ / A);
    else flat(s, A * A);
    return;
  }
  const low = type === 3;
  if (!inside) { flat(s, (n === 1) === low ? A * A : 1); return; }
  // the shelf slope is 1; the term that vanishes with it stays, as it is NaN when A is 0
  const alpha = 0.5 * sn * Math.sqrt((A + 1 / A) * (1 / 1 - 1) + 2);
  const k2 = 2 * Math.sqrt(A) * alpha;
  const p = A + 1;
  const m = A - 1;
  if (low) set(s, A * (p - m * cs + k2), 2 * A * (m - p * cs), A * (p - m * cs - k2), p + m * cs + k2, -2 * (m + p * cs), p + m * cs - k2);
  else set(s, A * (p + m * cs + k2), -2 * A * (m + p * cs), A * (p + m * cs - k2), p - m * cs + k2, 2 * (m - p * cs), p - m * cs - k2);
}
`,
    state: () => ({
      // what the coefficients were made from
      type: -1,
      frequency: 0,
      Q: 0,
      gain: 0,
      cents: 0,
      // the coefficients
      b0: 0,
      b1: 0,
      b2: 0,
      a1: 0,
      a2: 0,
      // the last two samples in and out
      x1: 0,
      x2: 0,
      y1: 0,
      y2: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      let cents = single(single(inputs.octaves) * 1200);
      if (cents !== cents) cents = 0;
      else if (cents > 153600) cents = 153600;
      else if (cents < -153600) cents = -153600;
      const type = params.type;
      const frequency = params.frequency;
      const Q = params.Q;
      const gain = params.gain;
      if (type !== s.type || frequency !== s.frequency || Q !== s.Q || gain !== s.gain || cents !== s.cents) {
        if (type !== s.type) {
          s.x1 = 0;
          s.x2 = 0;
          s.y1 = 0;
          s.y2 = 0;
        }
        s.type = type;
        s.frequency = frequency;
        s.Q = Q;
        s.gain = gain;
        s.cents = cents;
        const half = sampleRate / 2;
        let n = (Math.min(single(frequency), half) / half) * single(Math.pow(2, Math.fround(cents / 1200)));
        // 0 Hz moved up without end is NaN, which the node takes as 0
        if (!(n > 0)) n = 0;
        else if (n > 1) n = 1;
        design(s, type, n, single(Q), single(gain));
      }
      const x = single(inputs.in);
      const y = single(s.b0 * x + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2);
      s.x2 = s.x1;
      s.x1 = x;
      s.y2 = s.y1;
      s.y1 = y;
      outputs.out = y;
    },
  }),
});
