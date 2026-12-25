// Chromium's BiquadFilterNode as a dsp() module. It follows Blink's platform/audio/biquad.cc and
// modules/webaudio/biquad_filter_handler.cc to the bit: a recursive filter that keeps its history in
// 32-bit floats turns the smallest difference in a coefficient into audible noise at high Q and low
// frequencies, so "nearly the same formulas" is not enough.
import { defineModule, dsp, jack, param } from "@audiorective/core";

const FLOAT_MAX = 3.4028234663852886e38;

export default defineModule({
  type: "biquad-filter",
  title: "Biquad filter",
  description: "The browser's BiquadFilterNode: eight second-order filters.",
  params: {
    type: param.choice({
      label: "Type",
      default: "lowpass",
      choices: ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"],
    }),
    // The node stops at half the sample rate, which the kernel does too; 384 kHz is half the highest rate there is.
    frequency: param.number({ label: "Frequency", default: 350, min: 0, max: 384000, unit: "Hz" }),
    Q: param.number({ label: "Q", default: 1, min: -FLOAT_MAX, max: FLOAT_MAX }),
    // 40 * log10f(FLT_MAX), as a float
    gain: param.number({ label: "Gain", default: 0, min: -FLOAT_MAX, max: Math.fround(40 * Math.fround(Math.log10(FLOAT_MAX))), unit: "dB" }),
  },
  jacks: {
    in: jack.audioIn(),
    out: jack.audioOut(),
    // A plain input, not `moves`: the node's detune is in float cents, with its own limits and NaN rule.
    octaves: jack.controlIn({ label: "Octaves", description: "Moves the frequency by one octave per 1." }),
  },
  dsp: dsp({
    prelude: `
// The audio thread of the browser flushes float denormals to zero.
function ftz(v) { return v < 1.1754943508222875e-38 && v > -1.1754943508222875e-38 ? 0 : v; }
function float(v) { return ftz(Math.fround(v)); }
// 10^x as Blink computes it, in single precision
function pow10(x) { return float(Math.exp(Math.fround(x * 2.30258509299404568402))); }

// fdlibm's sin and cos for 0 <= x <= pi, the ones Blink uses. Math.sin and C's sin may differ in the last bit.
function kernelSin(x, y) {
  const z = x * x, v = z * x;
  const r = 8.33333333332248946124e-3 + z * (-1.98412698298579493134e-4 + z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)));
  return x - ((z * (0.5 * y - v * r) - y) - v * -1.66666666666666324348e-1);
}
function kernelCos(x, y) {
  const a = Math.abs(x), z = x * x;
  const r = z * (4.16666666666666019037e-2 + z * (-1.38888888888741095749e-3 + z * (2.48015872894767294178e-5 + z * (-2.75573143513906633035e-7 + z * (2.08757232129817482790e-9 + z * -1.13596475577881948265e-11)))));
  if (a < 0.29999995231628418) return 1 - (0.5 * z - (z * r - x * y));
  let qx = 0.28125;
  if (a < 0.7812504768371582) {
    const u = a < 0.5 ? 4194304 : 2097152;
    qx = Math.floor(a * u) / u / 4;
  }
  return (1 - qx) - ((0.5 * z - qx) - (z * r - x * y));
}
// writes s.sn and s.cs
function sinCos(s, x) {
  if (x < 0.7853984832763672) {
    s.sn = kernelSin(x, 0);
    s.cs = kernelCos(x, 0);
  } else if (x < 2.356193542480469) {
    let z = x - 1.57079632673412561417;
    let t = 6.07710050650619224932e-11;
    if (x >= 1.570796012878418 && x < 1.5707969665527344) {
      z -= 6.07710050630396597660e-11;
      t = 2.02226624879595063154e-21;
    }
    const y0 = z - t, y1 = (z - y0) - t;
    s.sn = kernelCos(y0, y1);
    s.cs = -kernelSin(y0, y1);
  } else {
    let r = x - 2 * 1.57079632673412561417;
    let w = 2 * 6.07710050650619224932e-11;
    let y0 = r - w;
    if (x >= 3.141592025756836 && x < 3.1415939331054688 && Math.abs(y0) < 3.0517578125e-5) {
      let t = r;
      w = 2 * 6.07710050630396597660e-11;
      r = t - w;
      w = 2 * 2.02226624879595063154e-21 - ((t - r) - w);
      y0 = r - w;
      if (Math.abs(y0) < 3.552713678800501e-15) {
        t = r;
        w = 2 * 2.02226624871116645580e-21;
        r = t - w;
        w = 2 * 8.47842766036889956997e-32 - ((t - r) - w);
        y0 = r - w;
      }
    }
    const y1 = (r - y0) - w;
    s.sn = -kernelSin(y0, y1);
    s.cs = -kernelCos(y0, y1);
  }
}

function coefficients(s, b0, b1, b2, a0, a1, a2) {
  const k = 1 / a0;
  s.b0 = b0 * k;
  s.b1 = b1 * k;
  s.b2 = b2 * k;
  s.a1 = a1 * k;
  s.a2 = a2 * k;
}
function constantGain(s, g) { coefficients(s, g, 0, 0, 1, 0, 0); }

// type: 0 lowpass, 1 highpass, 2 bandpass, 3 lowshelf, 4 highshelf, 5 peaking, 6 notch, 7 allpass.
// frequency: 1 is Nyquist. It is NaN for 0 Hz moved up without limit, and every comparison below then fails, as in Blink.
function design(s, type, frequency, q, gain) {
  let f = frequency >= 1 ? 1 : frequency <= 0 ? 0 : frequency;
  if (type < 2) {
    const high = type === 1;
    if (f === 1) constantGain(s, high ? 0 : 1);
    else if (f > 0) {
      const resonance = pow10(q / 20);
      sinCos(s, Math.PI * f);
      const alpha = s.sn / (2 * resonance);
      const cosw = s.cs;
      const beta = high ? (1 + cosw) / 2 : (1 - cosw) / 2;
      coefficients(s, beta, high ? -2 * beta : 2 * beta, beta, 1 + alpha, -2 * cosw, 1 - alpha);
    } else constantGain(s, high ? 1 : 0);
  } else if (type === 3 || type === 4) {
    const high = type === 4;
    const a = pow10(gain / 40);
    if (f === 1) constantGain(s, high ? 1 : a * a);
    else if (f > 0) {
      sinCos(s, Math.PI * f);
      const slope = 1;
      const alpha = 0.5 * s.sn * Math.sqrt((a + 1 / a) * (1 / slope - 1) + 2);
      const k = s.cs;
      const k2 = 2 * Math.sqrt(a) * alpha;
      const p = a + 1, m = a - 1;
      if (high) coefficients(s, a * (p + m * k + k2), -2 * a * (m + p * k), a * (p + m * k - k2), p - m * k + k2, 2 * (m - p * k), p - m * k - k2);
      else coefficients(s, a * (p - m * k + k2), 2 * a * (m - p * k), a * (p - m * k - k2), p + m * k + k2, -2 * (m + p * k), p + m * k - k2);
    } else constantGain(s, high ? a * a : 1);
  } else {
    const width = 0 < q ? q : 0;
    const band = type === 2;
    if (band) f = 0 < frequency ? frequency : 0;
    const a = type === 5 ? pow10(gain / 40) : 1;
    if (f > 0 && f < 1) {
      if (width > 0) {
        sinCos(s, Math.PI * f);
        const alpha = s.sn / (2 * width);
        const k = s.cs;
        if (band) coefficients(s, alpha, 0, -alpha, 1 + alpha, -2 * k, 1 - alpha);
        else if (type === 5) coefficients(s, 1 + alpha * a, -2 * k, 1 - alpha * a, 1 + alpha / a, -2 * k, 1 - alpha / a);
        else if (type === 6) coefficients(s, 1, -2 * k, 1, 1 + alpha, -2 * k, 1 - alpha);
        else coefficients(s, 1 - alpha, -2 * k, 1 + alpha, 1 + alpha, -2 * k, 1 - alpha);
      } else constantGain(s, band ? 1 : type === 5 ? a * a : type === 6 ? 0 : -1);
    } else constantGain(s, band ? 0 : 1);
  }
}
`,
    state: () => ({
      // what the coefficients were made from
      type: -1,
      frequency: 0,
      q: 0,
      gain: 0,
      cents: 0,
      b0: 0,
      b1: 0,
      b2: 0,
      a1: 0,
      a2: 0,
      sn: 0,
      cs: 0,
      // history, float values
      x1: 0,
      x2: 0,
      y1: 0,
      y2: 0,
    }),
    sample({ inputs, outputs, params, state, sampleRate }) {
      const s = state;
      const type = params.type;
      const frequency = ftz(params.frequency);
      const q = ftz(params.Q);
      const gain = ftz(params.gain);
      // the node's detune: float cents, NaN counts as 0, held to 128 octaves
      let cents = float(1200 * ftz(inputs.octaves));
      if (cents !== cents) cents = 0;
      cents = cents > 153600 ? 153600 : cents < -153600 ? -153600 : cents;

      if (type !== s.type || frequency !== s.frequency || q !== s.q || gain !== s.gain || cents !== s.cents) {
        // a new type starts with an empty history, as the node does
        if (type !== s.type) {
          s.x1 = 0;
          s.x2 = 0;
          s.y1 = 0;
          s.y2 = 0;
        }
        s.type = type;
        s.frequency = frequency;
        s.q = q;
        s.gain = gain;
        s.cents = cents;
        const nyquist = 0.5 * sampleRate;
        let f = (frequency < nyquist ? frequency : Math.fround(nyquist)) / nyquist;
        if (cents !== 0) f *= float(Math.pow(2, float(cents / 1200)));
        design(s, type, f, q, gain);
      }

      const x = ftz(inputs.in);
      const y = float(s.b0 * x + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2);
      s.x2 = s.x1;
      s.x1 = x;
      s.y2 = s.y1;
      s.y1 = y;
      outputs.out = y;
    },
  }),
});
