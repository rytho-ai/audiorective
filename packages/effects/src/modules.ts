// Effects as `dsp()` modules: the same sound as the effect classes of this package, for a graph that has to become a plugin or that wants jacks and voices of its own.
import { defineModule, dsp, jack, param } from "@audiorective/core";

export { DynamicsCompressorModule } from "./DynamicsCompressorModule";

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

/** Prelude shared by the modules below: `slide`. */
const SLIDE = `
// a param arrives once per 128 frames; a straight line between two of them keeps those steps out of the sound. r: value, target, step, per param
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
`;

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
${SLIDE}function tap(buf, t, delay, newest) {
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

/** What one filter remembers: the coefficients, what they were made for, and four numbers per stage and side. */
interface FilterState {
  c: Float64Array;
  r: Float64Array;
  z: Float64Array;
  type: number;
  frequency: number;
  Q: number;
  gain: number;
  octaves: number;
  fresh: boolean;
}
declare function tune(s: FilterState, type: number, frequency: number, Q: number, gain: number, octaves: number, nyquist: number): void;
declare function filter(s: FilterState, side: number, stages: number, x: number): number;

const FILTER_PRELUDE = `
${SLIDE}
function put(c, b0, b1, b2, a0, a1, a2) { const n = 1 / a0; c[0] = b0 * n; c[1] = b1 * n; c[2] = b2 * n; c[3] = a1 * n; c[4] = a2 * n; }
function flat(c, g) { put(c, g, 0, 0, 1, 0, 0); }
function gainOf(dB) { return Math.fround(Math.pow(10, dB / 20)); }
// the formulas of the Web Audio specification. type: its place in the choices; f: 1 is half the sample rate, where a filter is a plain gain, as it is at 0
function design(c, type, f, Q, gain) {
  const edge = f <= 0 || f >= 1, high = f >= 1;
  const cos = Math.cos(Math.PI * f), sin = Math.sin(Math.PI * f);
  const a = gainOf(gain / 2);
  if (type < 2) {
    const low = type === 0;
    if (edge) flat(c, low === high ? 1 : 0);
    else {
      const alpha = sin / (2 * gainOf(Q)), b = low ? (1 - cos) / 2 : (1 + cos) / 2;
      put(c, b, low ? 2 * b : -2 * b, b, 1 + alpha, -2 * cos, 1 - alpha);
    }
  } else if (type === 3 || type === 4) {
    const low = type === 3;
    if (edge) flat(c, low === high ? a * a : 1);
    else {
      // a high shelf is a low shelf with the spectrum turned round
      const k = low ? cos : -cos, t = low ? 1 : -1, r = 2 * Math.sqrt(a) * sin * Math.SQRT1_2, p = a + 1, m = a - 1;
      put(c, a * (p - m * k + r), t * 2 * a * (m - p * k), a * (p - m * k - r), p + m * k + r, t * -2 * (m + p * k), p + m * k - r);
    }
  } else if (edge) flat(c, type === 2 ? 0 : 1);
  else if (Q <= 0) flat(c, type === 2 ? 1 : type === 5 ? a * a : type === 6 ? 0 : -1);
  else {
    const alpha = sin / (2 * Q);
    if (type === 2) put(c, alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha);
    else if (type === 5) put(c, 1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, -2 * cos, 1 - alpha / a);
    else if (type === 6) put(c, 1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha);
    else put(c, 1 - alpha, -2 * cos, 1 + alpha, 1 + alpha, -2 * cos, 1 - alpha);
  }
}
function tune(s, type, frequency, Q, gain, octaves, nyquist) {
  const f = slide(s.r, 0, frequency, s.fresh), q = slide(s.r, 3, Q, s.fresh), g = slide(s.r, 6, gain, s.fresh);
  if (!s.fresh && type === s.type && f === s.frequency && q === s.Q && g === s.gain && octaves === s.octaves) return;
  s.fresh = false;
  s.type = type; s.frequency = f; s.Q = q; s.gain = g; s.octaves = octaves;
  const at = (f > nyquist ? nyquist : f) / nyquist * Math.pow(2, octaves);
  design(s.c, type, at > 1 ? 1 : at, q, g);
}
// as many filters in a row as there are stages. Outputs are kept in single precision, as in the browser's filter
function filter(s, side, stages, x) {
  let v = x;
  for (let k = 0; k < stages; k++) {
    const i = (side * 16 + k * 4) | 0;
    let y = Math.fround(s.c[0] * v + s.c[1] * s.z[i] + s.c[2] * s.z[i + 1] - s.c[3] * s.z[i + 2] - s.c[4] * s.z[i + 3]);
    if (!(Math.abs(y) > 1e-37 && Math.abs(y) < 1e30)) y = 0;
    s.z[i + 1] = s.z[i]; s.z[i] = v;
    s.z[i + 3] = s.z[i + 2]; s.z[i + 2] = y;
    v = y;
  }
  return v;
}
`;
const filterState = (): FilterState => ({
  c: new Float64Array(5),
  r: new Float64Array(9),
  z: new Float64Array(32),
  type: 0,
  frequency: 0,
  Q: 0,
  gain: 0,
  octaves: 0,
  fresh: true,
});
const filterParams = () => ({
  type: param.choice({
    label: "Type",
    default: "lowpass",
    choices: ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"],
  }),
  frequency: param.number({ label: "Frequency", default: 350, min: 10, max: 22050, unit: "Hz", scale: "log" }),
  Q: param.number({ label: "Q", default: 1, min: -40, max: 40 }),
  gain: param.number({ label: "Gain", default: 0, min: -40, max: 40, unit: "dB" }),
  rolloff: param.choice({ label: "Rolloff", default: "-12", choices: ["-12", "-24", "-48"] }),
});

/**
 * `Filter` as a module, and with it the browser's `BiquadFilterNode`: within 1e-6 of the class while the knobs rest, and while the `octaves` jack moves the frequency at audio rate, by one octave per 1.
 * A change of a knob goes in a straight line over 128 samples, so it never clicks.
 * Params are the class's: `type`, `frequency` in Hz, `Q` (decibels for `lowpass` and `highpass`, linear and above 0 for `bandpass`, `notch`, `allpass` and `peaking`; -40 to 40 here), `gain` in dB for shelves and `peaking`,
 * and `rolloff` in dB per octave, which puts one, two or four equal filters in a row. A change of `type` or `rolloff` takes effect at once and can click.
 * Stereo: `left` and `right` in, `outLeft` and `outRight` out. For a filter in every voice of a synth use {@link VoiceFilterModule}.
 */
export const FilterModule = defineModule({
  type: "filter",
  title: "Filter",
  description: "The browser's filter: eight types, 12 to 48 dB per octave.",
  params: filterParams(),
  jacks: { ...stereo(), octaves: jack.controlIn({ label: "Octaves", description: "Moves the frequency by one octave per 1." }) },
  dsp: dsp({
    prelude: FILTER_PRELUDE,
    state: filterState,
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      tune(s, params.type, params.frequency, params.Q, params.gain, inputs.octaves, sampleRate / 2);
      const stages = Math.pow(2, params.rolloff);
      outputs.outLeft = filter(s, 0, stages, inputs.left);
      outputs.outRight = filter(s, 1, stages, inputs.right);
    },
  }),
});

/**
 * {@link FilterModule} for a synth: a filter of its own for every voice, between an oscillator and a `VoiceMix`. Same params.
 * Jacks: `in`, `out` and `octaves`, one signal per voice; cable an envelope to `octaves` and it opens the filter by that many octaves, through a `Vca` for less or more.
 */
export const VoiceFilterModule = defineModule({
  type: "voice-filter",
  title: "Voice filter",
  description: "The browser's filter, one for each voice.",
  params: filterParams(),
  jacks: {
    in: jack.audioIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
    octaves: jack.controlIn({ label: "Octaves", description: "Moves the frequency by one octave per 1.", voices: true }),
  },
  dsp: dsp({
    prelude: FILTER_PRELUDE,
    state: filterState,
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      tune(s, params.type, params.frequency, params.Q, params.gain, inputs.octaves, sampleRate / 2);
      outputs.out = filter(s, 0, Math.pow(2, params.rolloff), inputs.in);
    },
  }),
});

/** What a panner remembers: its knobs on their way, and the gains for the place it was last at. */
interface PanState {
  r: Float64Array;
  at: number;
  same: number;
  cross: number;
  fresh: boolean;
}
declare function within(pan: number): number;
const PAN_PRELUDE = `
${SLIDE}
// equal power, by the formulas of the Web Audio specification: \`same\` and \`cross\` are the cosine and sine of the way across
function turn(s, x) { if (x !== s.at) { s.at = x; s.same = Math.cos(x * Math.PI / 2); s.cross = Math.sin(x * Math.PI / 2); } }
function within(pan) { return pan < -1 ? -1 : pan > 1 ? 1 : pan; }
`;
declare function turn(s: PanState, x: number): void;
const panState = (): PanState => ({ r: new Float64Array(6), at: -1, same: 1, cross: 0, fresh: true });

/**
 * The level and place of `Channel`, as a module: within 1e-6 of the class while the knobs rest. `gain` is linear, `pan` goes from -1 (left) to 1 (right) with equal power; the `pan` jack adds to it at audio rate.
 * A turn of a knob goes in a straight line over 128 samples. No sends, mute or meter. Stereo: `left` and `right` in, `outLeft` and `outRight` out. To place each note of a synth use {@link VoicePanModule}.
 */
export const ChannelModule = defineModule({
  type: "channel",
  title: "Channel",
  description: "Level and place of a stereo sound.",
  params: {
    gain: param.number({ label: "Gain", default: 1, min: 0, max: 2 }),
    pan: param.number({ label: "Pan", default: 0, min: -1, max: 1 }),
  },
  jacks: { ...stereo(), pan: jack.controlIn({ label: "Pan", description: "Adds to the pan param." }) },
  dsp: dsp({
    prelude: PAN_PRELUDE,
    state: panState,
    sample({ inputs, outputs, params, state: s }) {
      const gain = slide(s.r, 0, params.gain, s.fresh);
      const pan = within(slide(s.r, 3, params.pan, s.fresh) + inputs.pan);
      s.fresh = false;
      const l = inputs.left * gain;
      const r = inputs.right * gain;
      // the side it moves away from gives what it loses to the other
      if (pan <= 0) {
        turn(s, pan + 1);
        outputs.outLeft = l + r * s.same;
        outputs.outRight = r * s.cross;
      } else {
        turn(s, pan);
        outputs.outLeft = l * s.same;
        outputs.outRight = r + l * s.cross;
      }
    },
  }),
});

/**
 * A place for every voice of a synth, with the sound of the browser's `StereoPannerNode` on a mono sound: equal power, 3 dB down on both sides in the middle. `pan` goes from -1 (left) to 1 (right) and the `pan` jack adds to it, one signal per voice.
 * Jacks: `in`, `pan`, and `left` and `right`, one signal per voice; take each side to a `VoiceMix` of its own.
 */
export const VoicePanModule = defineModule({
  type: "voice-pan",
  title: "Voice pan",
  description: "Places each voice between left and right.",
  params: { pan: param.number({ label: "Pan", default: 0, min: -1, max: 1 }) },
  jacks: {
    in: jack.audioIn({ voices: true }),
    pan: jack.controlIn({ label: "Pan", description: "Adds to the pan param.", voices: true }),
    left: jack.audioOut({ voices: true }),
    right: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: PAN_PRELUDE,
    state: panState,
    sample({ inputs, outputs, params, state: s }) {
      turn(s, (within(slide(s.r, 0, params.pan, s.fresh) + inputs.pan) + 1) / 2);
      s.fresh = false;
      outputs.left = inputs.in * s.same;
      outputs.right = inputs.in * s.cross;
    },
  }),
});
