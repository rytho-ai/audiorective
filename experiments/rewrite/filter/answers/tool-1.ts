/**
 * The browser's BiquadFilterNode, as Chromium computes it (platform/audio/biquad.cc and
 * modules/webaudio/biquad_filter_handler.cc), written as a dsp() module so a plugin can build it.
 *
 * The details that look odd are the node's own, and the output drifts from it without them:
 * - the history it feeds back is rounded to float32, the coefficients are doubles;
 * - 10^x is a float32 exp, and the 2^x of the detune is the C library's exp2f;
 * - the frequency is limited to Nyquist *before* `octaves` moves it;
 * - numbers below the smallest normal float32 count as 0 (the audio thread flushes them);
 * - sin and cos are fdlibm's. A very low or very sharp filter hears their last bit, and the C build would
 *   otherwise take the bits of whatever libm it links.
 */
import { defineModule, dsp, jack, param } from "@audiorective/core";

const FLT_MAX = 3.4028234663852886e38;
/** The highest `gain` the node takes: 40 * log10(FLT_MAX), in float32. */
const MAX_GAIN = Math.fround(40 * Math.fround(Math.log10(FLT_MAX)));
/** Nyquist of the fastest context a browser makes (768 kHz). The kernel limits it to the context's own. */
const MAX_FREQUENCY = 384000;

interface State {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  // what the coefficients were made from
  type: number;
  frequency: number;
  q: number;
  gain: number;
  detune: number;
}

// The helpers below exist in `prelude` only; the kernel calls this one.
declare function update(s: State, type: number, frequency: number, q: number, gain: number, detune: number, rate: number): void;

const prelude = /* js */ `
const PIO2_1 = 1.57079632673412561417e+00;
const PIO2_1T = 6.07710050650619224932e-11;
const PIO2_2 = 6.07710050630396597660e-11;
const PIO2_2T = 2.02226624879595063154e-21;
const PIO2_3 = 2.02226624871116645580e-21;
const PIO2_3T = 8.47842766036889956997e-32;

/* fdlibm, for angles from 0 to pi; its tests of the high word of a double are written as ranges */
function kernelCos(x, y) {
  const a = Math.abs(x);
  if (a < 7.450580596923828125e-9) return 1;
  const z = x * x;
  const r = z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * (2.48015872894767294178e-05 +
    z * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11)))));
  if (a < (1 + 0x33333 / 1048576) * 0.25) return 1 - (0.5 * z - (z * r - x * y));
  let qx = 0.28125;
  if (a < (1 + 0x90001 / 1048576) * 0.5) {
    const step = a < 0.5 ? 4194304 : 2097152;
    qx = Math.floor(a * step) / step / 4;
  }
  const hz = 0.5 * z - qx;
  return (1 - qx) - (hz - (z * r - x * y));
}
function kernelSin(x, y, hasTail) {
  if (Math.abs(x) < 7.450580596923828125e-9) return x;
  const z = x * x;
  const v = z * x;
  const r = 8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04 + z * (2.75573137070700676789e-06 +
    z * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10)));
  if (hasTail === 0) return x + v * (-1.66666666666666324348e-01 + z * r);
  return x - ((z * (0.5 * y - v * r) - y) - v * -1.66666666666666324348e-01);
}
/* sin(t) when wantCos is 0, else cos(t) */
function trig(t, wantCos) {
  if (t < (1 + 0x921fc / 1048576) * 0.5) return wantCos === 0 ? kernelSin(t, 0, 0) : kernelCos(t, 0);
  if (t < (1 + 0x2d97c / 1048576) * 2) {
    let z = t - PIO2_1;
    let tail = PIO2_1T;
    if (t >= (1 + 0x921fb / 1048576) && t < (1 + 0x921fc / 1048576)) {
      z = z - PIO2_2;
      tail = PIO2_2T;
    }
    const y0 = z - tail;
    const y1 = (z - y0) - tail;
    return wantCos === 0 ? kernelCos(y0, y1) : -kernelSin(y0, y1, 1);
  }
  let r = t - 2 * PIO2_1;
  let w = 2 * PIO2_1T;
  if (t >= (1 + 0x921fb / 1048576) * 2 && t < (1 + 0x921fc / 1048576) * 2) {
    let before = r;
    w = 2 * PIO2_2;
    r = before - w;
    w = 2 * PIO2_2T - ((before - r) - w);
    if (Math.abs(r - w) < 3.5527136788005009e-15) {
      before = r;
      w = 2 * PIO2_3;
      r = before - w;
      w = 2 * PIO2_3T - ((before - r) - w);
    }
  }
  const y0 = r - w;
  const y1 = (r - y0) - w;
  return wantCos === 0 ? -kernelSin(y0, y1, 1) : -kernelCos(y0, y1);
}

/* a float32 as the audio thread sees it */
function flush(v) {
  return Math.abs(v) < 1.1754943508222875e-38 ? 0 : v;
}
function single(v) {
  return flush(Math.fround(v));
}
function pow10(x) {
  return single(Math.exp(Math.fround(x * 2.30258509299404568402)));
}

/* 2^x in float32 for a float32 x, with the steps of glibc's exp2f: rounding a double 2^x differs for 1 in 1600 values */
const EXP2_TABLE = [1.0, 1.0218971486541166, 1.0442737824274138, 1.0671404006768237, 1.0905077326652577, 1.1143867425958924, 1.1387886347566916, 1.1637248587775775, 1.189207115002721, 1.215247359980469, 1.241857812073484, 1.2690509571917332, 1.2968395546510096, 1.3252366431597413, 1.3542555469368927, 1.383909881963832, 1.4142135623730951, 1.4451808069770467, 1.4768261459394993, 1.5091644275934228, 1.5422108254079407, 1.5759808451078865, 1.6104903319492543, 1.645755478153965, 1.681792830507429, 1.718619298122478, 1.7562521603732995, 1.7947090750031072, 1.8340080864093424, 1.8741676341103, 1.9152065613971474, 1.9571441241754002];
const EXP2_SHIFT = 211106232532992; // 1.5 * 2^52 / 32: adding it rounds to a multiple of 1/32
function exp2f(x) {
  if (x >= 128) return Infinity;
  if (x < -126) return 0;
  const kd = (x + EXP2_SHIFT) - EXP2_SHIFT;
  const r = x - kd;
  const k = kd * 32;
  const whole = Math.floor(k / 32);
  const scale = EXP2_TABLE[k - 32 * whole] * Math.pow(2, whole);
  const z = 0.05550361559341535 * r + 0.2402284522445722;
  const y = z * (r * r) + (0.6931471806916203 * r + 1);
  return Math.fround(y * scale);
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

/* f is the frequency over Nyquist. Every test is written so that a NaN f goes where the node sends it. */
function lowpass(s, f, q) {
  if (f >= 1) gainOnly(s, 1);
  else if (f > 0) {
    const resonance = pow10(q / 20);
    const theta = Math.PI * f;
    const alpha = trig(theta, 0) / (2 * resonance);
    const cosw = trig(theta, 1);
    const beta = (1 - cosw) / 2;
    set(s, beta, 2 * beta, beta, 1 + alpha, -2 * cosw, 1 - alpha);
  } else gainOnly(s, 0);
}
function highpass(s, f, q) {
  if (f >= 1) gainOnly(s, 0);
  else if (f > 0) {
    const resonance = pow10(q / 20);
    const theta = Math.PI * f;
    const alpha = trig(theta, 0) / (2 * resonance);
    const cosw = trig(theta, 1);
    const beta = (1 + cosw) / 2;
    set(s, beta, -2 * beta, beta, 1 + alpha, -2 * cosw, 1 - alpha);
  } else gainOnly(s, 1);
}
/* bandpass, notch and allpass */
function withQ(s, type, f, q) {
  if (f > 0 && f < 1) {
    if (q > 0) {
      const w0 = Math.PI * f;
      const alpha = trig(w0, 0) / (2 * q);
      const k = trig(w0, 1);
      if (type === 2) set(s, alpha, 0, -alpha, 1 + alpha, -2 * k, 1 - alpha);
      else if (type === 6) set(s, 1, -2 * k, 1, 1 + alpha, -2 * k, 1 - alpha);
      else set(s, 1 - alpha, -2 * k, 1 + alpha, 1 + alpha, -2 * k, 1 - alpha);
    } else gainOnly(s, type === 2 ? 1 : type === 6 ? 0 : -1);
  } else gainOnly(s, type === 2 ? 0 : 1);
}
/* sign is 1 for the low shelf, -1 for the high shelf */
function shelf(s, sign, f, gain) {
  const a = pow10(gain / 40);
  if (f >= 1) gainOnly(s, sign > 0 ? a * a : 1);
  else if (f > 0) {
    const w0 = Math.PI * f;
    const slope = 1;
    const alpha = 0.5 * trig(w0, 0) * Math.sqrt((a + 1 / a) * (1 / slope - 1) + 2);
    const k = trig(w0, 1);
    const k2 = 2 * Math.sqrt(a) * alpha;
    const up = a + 1;
    const down = a - 1;
    if (sign > 0) {
      set(s, a * (up - down * k + k2), 2 * a * (down - up * k), a * (up - down * k - k2),
        up + down * k + k2, -2 * (down + up * k), up + down * k - k2);
    } else {
      set(s, a * (up + down * k + k2), -2 * a * (down + up * k), a * (up + down * k - k2),
        up - down * k + k2, 2 * (down - up * k), up - down * k - k2);
    }
  } else gainOnly(s, sign > 0 ? 1 : a * a);
}
function peaking(s, f, q, gain) {
  const a = pow10(gain / 40);
  if (f > 0 && f < 1) {
    if (q > 0) {
      const w0 = Math.PI * f;
      const alpha = trig(w0, 0) / (2 * q);
      const k = trig(w0, 1);
      set(s, 1 + alpha * a, -2 * k, 1 - alpha * a, 1 + alpha / a, -2 * k, 1 - alpha / a);
    } else gainOnly(s, a * a);
  } else gainOnly(s, 1);
}

function update(s, type, frequency, q, gain, detune, rate) {
  const hz = frequency < 0 ? 0 : Math.min(frequency, Math.fround(rate / 2));
  let f = hz / (0.5 * rate);
  if (detune !== 0) f = f * exp2f(Math.fround(detune / 1200));
  const sharpness = q > 0 ? q : 0;
  if (type === 0) lowpass(s, f, q);
  else if (type === 1) highpass(s, f, q);
  else if (type === 3) shelf(s, 1, f, gain);
  else if (type === 4) shelf(s, -1, f, gain);
  else if (type === 5) peaking(s, f, sharpness, gain);
  else withQ(s, type, f, sharpness);
  s.type = type;
  s.frequency = frequency;
  s.q = q;
  s.gain = gain;
  s.detune = detune;
}
`;

export default defineModule({
  type: "biquad-filter",
  title: "Biquad filter",
  description: "The browser's BiquadFilterNode: eight kinds of second-order filter.",
  params: {
    type: param.choice({
      label: "Type",
      default: "lowpass",
      choices: ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"],
    }),
    frequency: param.number({ label: "Frequency", unit: "Hz", default: 350, min: 0, max: MAX_FREQUENCY }),
    Q: param.number({ label: "Q", default: 1, min: -FLT_MAX, max: FLT_MAX }),
    gain: param.number({ label: "Gain", unit: "dB", default: 0, min: -FLT_MAX, max: MAX_GAIN }),
  },
  jacks: {
    in: jack.audioIn(),
    // Not a `moves` jack: that hands the kernel only frequency * 2^octaves, in doubles, after the knob. The node limits
    // the knob to Nyquist first and rounds the factor to float32, which a sharp filter hears.
    octaves: jack.controlIn({ label: "Octaves", description: "Moves the frequency by one octave per 1." }),
    out: jack.audioOut(),
  },
  dsp: dsp<State>({
    prelude,
    state: () => ({
      x1: 0,
      x2: 0,
      y1: 0,
      y2: 0,
      b0: 0,
      b1: 0,
      b2: 0,
      a1: 0,
      a2: 0,
      type: -1,
      frequency: 0,
      q: 0,
      gain: 0,
      detune: 0,
    }),
    sample(io) {
      const s = io.state;
      const type = io.params.type;
      // the knobs as float32 values, flushed like every float on the audio thread
      const frequency = Math.abs(io.params.frequency) < 1.1754943508222875e-38 ? 0 : io.params.frequency;
      const q = Math.abs(io.params.Q) < 1.1754943508222875e-38 ? 0 : io.params.Q;
      const gain = Math.abs(io.params.gain) < 1.1754943508222875e-38 ? 0 : io.params.gain;
      // the node's detune in cents: 1200 per 1, a float32; not a number reads as 0, and it has a range
      const octaves = Math.abs(io.inputs.octaves) < 1.1754943508222875e-38 ? 0 : io.inputs.octaves;
      let detune = Math.fround(octaves * 1200);
      if (detune !== detune) detune = 0;
      else if (detune > 153600) detune = 153600;
      else if (detune < -153600) detune = -153600;

      if (type !== s.type) {
        // a new type starts from silence, as the node does
        s.x1 = 0;
        s.x2 = 0;
        s.y1 = 0;
        s.y2 = 0;
        update(s, type, frequency, q, gain, detune, io.sampleRate);
      } else if (frequency !== s.frequency || q !== s.q || gain !== s.gain || detune !== s.detune) {
        update(s, type, frequency, q, gain, detune, io.sampleRate);
      }

      const x = Math.abs(io.inputs.in) < 1.1754943508222875e-38 ? 0 : io.inputs.in;
      let y = Math.fround(s.b0 * x + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2);
      if (Math.abs(y) < 1.1754943508222875e-38) y = 0;
      s.x2 = s.x1;
      s.x1 = x;
      s.y2 = s.y1;
      s.y1 = y;
      io.outputs.out = y;
    },
  }),
});
