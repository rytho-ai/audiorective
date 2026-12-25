// Effects as `dsp()` modules: the same sound as the effect classes of this package, for a graph that has to become a plugin or that wants jacks and voices of its own.
import { defineModule, dsp, jack, param } from "@audiorective/core";

/** Left and right on their way in and out. */
const stereo = () => ({ left: jack.audioIn(), right: jack.audioIn(), outLeft: jack.audioOut(), outRight: jack.audioOut() });

declare const SMOOTH: number;
declare function shape(x: number, k: number, peak: number): number;

/**
 * `Distortion` with its built-in curve and no oversampling, as a module: within 1e-6 of the class while `distortion` rests. A change glides with a 3 ms time constant, where the class crossfades two curves over 10 ms.
 * Stereo: `left` and `right` in, `outLeft` and `outRight` out. Inputs beyond ±1 are flattened to ±1, as in the class.
 */
export const DistortionModule = defineModule({
  type: "distortion",
  title: "Distortion",
  description: "Soft clipping that approaches a square as it is driven.",
  params: { distortion: param.number({ label: "Distortion", default: 0.4, min: 0, max: 1 }) },
  jacks: stereo(),
  dsp: dsp({
    // the curve is 4097 single-precision points with straight lines between them, and the place on it is found in single precision, because that is what a WaveShaperNode does
    prelude: `
const SMOOTH = 1 - Math.exp(-1 / (0.003 * sampleRate));
function point(i, k, peak) { const x = (i * 2) / 4096 - 1, deg = Math.PI / 180; return Math.fround(((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x)) / peak); }
function shape(x, k, peak) {
  const p = (x < -1 ? 0 : x > 1 ? 2 : Math.fround(x + 1)) * 2048;
  const i = Math.min(4095, Math.floor(p));
  const a = point(i, k, peak);
  return a + (point(i + 1, k, peak) - a) * (p - i);
}
`,
    state: () => ({ drive: -1, at: -1, k: 0, peak: 1 }),
    sample({ inputs, outputs, params, state: s }) {
      if (s.drive < 0 || Math.abs(params.distortion - s.drive) < 1e-6) s.drive = params.distortion;
      else s.drive += (params.distortion - s.drive) * SMOOTH;
      if (s.drive !== s.at) {
        s.at = s.drive;
        s.k = s.drive * 100;
        s.peak = ((3 + s.k) * 20 * (Math.PI / 180)) / (Math.PI + s.k);
      }
      outputs.outLeft = shape(inputs.left, s.k, s.peak);
      outputs.outRight = shape(inputs.right, s.k, s.peak);
    },
  }),
});

declare const MAX_SAMPLES: number, GLIDE: number;
declare function ringSize(samples: number): number;
declare function slide(r: Float64Array, i: number, to: number, first: boolean): number;
declare function tap(b: Float64Array, t: number, delay: number, newest: number): number;
declare function put(b: Float64Array, i: number, x: number): void;
declare function loop(lp: Float64Array, x: Float64Array, y: Float64Array, c: number, v: number, cTone: number, fb: number): number;

/** Options of {@link createFeedbackDelayModule}. */
export interface FeedbackDelayModuleOptions {
  /** The longest `delayTime`, in seconds, above 0 and at most 60. Default 1. The memory for it is taken when the module is made. */
  maxDelay?: number;
}

/**
 * Makes a type of {@link FeedbackDelayModule} with another `maxDelay`. Make each type once, outside of any render or handler, and use it for every instance.
 * Throws `RangeError` when `maxDelay` is not above 0 and at most 60.
 */
export function createFeedbackDelayModule({ maxDelay = 1 }: FeedbackDelayModuleOptions = {}) {
  if (!(maxDelay > 0) || maxDelay > 60)
    throw new RangeError(`createFeedbackDelayModule: maxDelay must be above 0 and at most 60 seconds, got ${maxDelay}.`);
  return defineModule({
    type: maxDelay === 1 ? "feedback-delay" : `feedback-delay-${String(maxDelay).replace(/[^0-9]/g, "-")}`,
    title: "Feedback delay",
    description: "An echo whose repeats are exactly the delay time apart.",
    params: {
      delayTime: param.number({ label: "Delay time", default: Math.min(0.3, maxDelay), min: 0, max: maxDelay, unit: "s" }),
      feedback: param.number({ label: "Feedback", default: 0.35, min: 0, max: 0.99 }),
      tone: param.number({ label: "Tone", default: 20000, min: 20, max: 20000, unit: "Hz", scale: "log" }),
      wet: param.number({ label: "Wet", default: 1, min: 0, max: 1 }),
    },
    jacks: stereo(),
    dsp: dsp({
      prelude: `
const MAX_SAMPLES = Math.floor(${maxDelay} * sampleRate), GLIDE = 1 - Math.exp(-1 / (0.015 * sampleRate)), DC_R = 1 - (2 * Math.PI * 5) / sampleRate;
function ringSize(samples) { let n = 8; while (n < samples) n *= 2; return n; }
// a param arrives once per 128 frames; a straight line between two of them keeps those steps out of the sound. r: value, target, step, three times over
function slide(r, i, to, first) {
  const v = i | 0;
  if (first) { r[v] = to; r[v + 1] = to; r[v + 2] = 0; return to; }
  if (to !== r[v + 1]) { r[v + 1] = to; r[v + 2] = (to - r[v]) / 128; }
  if (r[v + 2] !== 0) {
    r[v] += r[v + 2];
    if (r[v + 2] > 0 ? r[v] >= to : r[v] <= to) { r[v] = to; r[v + 2] = 0; }
  }
  return r[v];
}
function tap(buf, t, delay, newest) {
  const mask = buf.length - 1;
  const pos = t - delay;
  const r = Math.round(pos);
  if (Math.abs(pos - r) < 1e-6) return buf[(r > newest ? newest : r) & mask];
  const i0 = Math.floor(pos);
  const f = pos - i0;
  const a = buf[(i0 - 1) & mask];
  const b = buf[(i0 > newest ? newest : i0) & mask];
  const c = buf[(i0 + 1 > newest ? newest : i0 + 1) & mask];
  const d = buf[(i0 + 2 > newest ? newest : i0 + 2) & mask];
  const c1 = 0.5 * (c - a);
  const c2 = a - 2.5 * b + 2 * c - 0.5 * d;
  const c3 = 0.5 * (d - a) + 1.5 * (b - c);
  return ((c3 * f + c2) * f + c1) * f + b;
}
function put(b, i, x) { b[i & (b.length - 1)] = x; }
function loop(lp, dcX, dcY, c, v0, cTone, fb) {
  let v = v0;
  if (!(v === v) || v > 1e6 || v < -1e6) v = 0;
  lp[c | 0] += cTone * (v - lp[c | 0]);
  const y = lp[c | 0] - dcX[c | 0] + DC_R * dcY[c | 0];
  dcX[c | 0] = lp[c | 0];
  dcY[c | 0] = y;
  return fb * y;
}
`,
      state: () => ({
        a: new Float64Array(ringSize(MAX_SAMPLES + 8)),
        b: new Float64Array(ringSize(MAX_SAMPLES + 8)),
        lp: new Float64Array(2),
        dcX: new Float64Array(2),
        dcY: new Float64Array(2),
        r: new Float64Array(9),
        d: 0,
        t: 0,
        tone: -1,
        cTone: 1,
        lag: 0,
      }),
      sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
        const t = s.t;
        const first = t === 0;
        if (params.tone !== s.tone) {
          s.tone = params.tone;
          s.cTone = params.tone >= 19999 ? 1 : 1 - Math.exp((-2 * Math.PI * params.tone) / fs);
          s.lag = (1 - s.cTone) / s.cTone;
        }
        let target = slide(s.r, 0, params.delayTime, first) * fs;
        target = target < 0 ? 0 : target > MAX_SAMPLES ? MAX_SAMPLES : target;
        if (first) s.d = target;
        s.d += (target - s.d) * GLIDE;
        if (Math.abs(target - s.d) < 1e-4) s.d = target;
        const d = s.d;
        // the filter in the loop comes late by itself; reading that much earlier keeps the spacing
        const back = d - s.lag < 1 ? 1 : d - s.lag;
        let fb = slide(s.r, 3, params.feedback, first);
        fb = fb > 0.999 ? 0.999 : fb < 0 ? 0 : fb;
        const wet = slide(s.r, 6, params.wet, first);
        const xl = inputs.left;
        const xr = inputs.right;
        put(s.a, t, xl + loop(s.lp, s.dcX, s.dcY, 0, tap(s.a, t, back, t - 1), s.cTone, fb));
        put(s.b, t, xr + loop(s.lp, s.dcX, s.dcY, 1, tap(s.b, t, back, t - 1), s.cTone, fb));
        outputs.outLeft = xl * (1 - wet) + tap(s.a, t, d, t) * wet;
        outputs.outRight = xr * (1 - wet) + tap(s.b, t, d, t) * wet;
        s.t = t + 1;
      },
    }),
  });
}

/**
 * `FeedbackDelay` as a module: within 1e-6 of the class while its knobs rest. An echo whose repeats are exactly `delayTime` apart, up to 1 second ({@link createFeedbackDelayModule} for longer).
 * Stereo: `left` and `right` in, `outLeft` and `outRight` out, each side with its own line. `wet` is the echo's share against the dry signal. A change of `delayTime` glides and bends the pitch of the repeats; it never clicks.
 */
export const FeedbackDelayModule = createFeedbackDelayModule();
