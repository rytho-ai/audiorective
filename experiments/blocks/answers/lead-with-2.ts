// Cantor: a one-note-at-a-time solo lead, voiced for C3 to C7.
//
//   keys -> vibrato -> oscillators -> filter -> amp + drive -> volume -> echo -> out
//   keys -> touch (how hard, how high) -> filter cutoff and loudness
import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { FeedbackDelayModule, FilterModule } from "@audiorective/effects/modules";
import { definePlugin } from "@audiorective/plugin";
import { Env } from "@audiorective/synth";

/** Vibrato that waits: it swells in on a held note, so fast runs stay clean. The mod wheel adds more at once. */
const Vibrato = defineModule({
  type: "cantor-vibrato",
  title: "Vibrato",
  description: "Delayed vibrato for each note, with more from the mod wheel.",
  params: {
    depth: param.number({ label: "Vibrato depth", default: 16, min: 0, max: 60, unit: "cent" }),
    rate: param.number({ label: "Vibrato speed", default: 5.6, min: 3, max: 8, unit: "Hz" }),
    delay: param.number({ label: "Vibrato delay", default: 0.3, min: 0, max: 1.5, unit: "s" }),
  },
  jacks: {
    trig: jack.controlIn({ voices: true }),
    wheel: jack.controlIn(),
    pitch: jack.controlOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({ high: false, age: 0, phase: 0, cents: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const struck = inputs.trig > 0.5;
      if (struck && !s.high) {
        s.age = 0;
        s.phase = 0;
      }
      s.high = struck;
      let ramp = (s.age - params.delay) / 0.4;
      ramp = ramp < 0 ? 0 : ramp > 1 ? 1 : ramp;
      const want = params.depth * ramp + 45 * inputs.wheel;
      s.cents += (want - s.cents) / (0.012 * sampleRate);
      outputs.pitch = (s.cents / 1200) * Math.sin(6.283185307179586 * s.phase);
      s.phase += params.rate / sampleRate;
      if (s.phase >= 1) s.phase -= 1;
      s.age += 1 / sampleRate;
    },
  }),
});

/** Two slightly detuned oscillators, from saw to square. Run at 4 times the sample rate and filtered down, so the top octave stays clean. */
const Osc = defineModule({
  type: "cantor-osc",
  title: "Oscillators",
  description: "Two detuned band-limited saws that turn into squares.",
  params: {
    shape: param.number({ label: "Saw to square", default: 0.3, min: 0, max: 1 }),
    detune: param.number({ label: "Detune", default: 7, min: 0, max: 30, unit: "cent" }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
const TAPS = 96;
function bessel(x) { let s = 1, t = 1; for (let k = 1; k < 40; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; } return s; }
function makeFir(h) {
  const fc = 0.45 / 4; let sum = 0;
  for (let n = 0; n < TAPS; n++) {
    const m = n - (TAPS - 1) / 2, r = (2 * n) / (TAPS - 1) - 1;
    h[n] = (Math.sin(2 * Math.PI * fc * m) / (Math.PI * m)) * bessel(8 * Math.sqrt(1 - r * r)) / bessel(8);
    sum += h[n];
  }
  for (let n = 0; n < TAPS; n++) h[n] /= sum;
}
function blep(t, dt) { if (t < dt) { const a = t / dt; return a + a - a * a - 1; } if (t > 1 - dt) { const a = (t - 1) / dt; return a * a + a + a + 1; } return 0; }
function wave(p, dt, shape) {
  const saw = 2 * p - 1 - blep(p, dt);
  const half = p < 0.5 ? p + 0.5 : p - 0.5;
  const square = (p < 0.5 ? 1 : -1) + blep(p, dt) - blep(half, dt);
  return saw + (0.7 * square - saw) * shape;
}
`,
    state: () => ({ ready: false, h: new Float64Array(96), b: new Float64Array(192), w: 0, a: 0, c: 0.37, shape: -1, detune: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      if (!s.ready) {
        makeFir(s.h);
        s.ready = true;
      }
      if (s.shape < 0) {
        s.shape = params.shape;
        s.detune = params.detune;
      }
      const k = 1 / (0.005 * sampleRate);
      s.shape += (params.shape - s.shape) * k;
      s.detune += (params.detune - s.detune) * k;
      const f = 261.6255653005986 * Math.pow(2, inputs.pitch);
      const spread = Math.pow(2, s.detune / 1200);
      const da = Math.min(0.11, f / spread / (4 * sampleRate));
      const dc = Math.min(0.11, (f * spread) / (4 * sampleRate));
      for (let j = 0; j < 4; j++) {
        const x = 0.5 * (wave(s.a, da, s.shape) + wave(s.c, dc, s.shape));
        s.b[s.w] = x;
        s.b[s.w + TAPS] = x;
        s.w = s.w + 1 === TAPS ? 0 : s.w + 1;
        s.a += da;
        if (s.a >= 1) s.a -= 1;
        s.c += dc;
        if (s.c >= 1) s.c -= 1;
      }
      let y = 0;
      for (let n = 0; n < TAPS; n++) y += s.h[n] * s.b[s.w + n];
      outputs.out = y;
    },
  }),
});

/** Turns how hard and how high a note is into filter movement (in octaves) and loudness. */
const Touch = defineModule({
  type: "cantor-touch",
  title: "Touch",
  description: "Velocity and key follow for brightness and loudness.",
  params: {
    sensitivity: param.number({ label: "Touch", default: 0.8, min: 0, max: 1 }),
    bite: param.number({ label: "Bite", default: 1.4, min: 0, max: 3, unit: "oct" }),
  },
  jacks: {
    pitch: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    cutoff: jack.controlOut({ voices: true }),
    gain: jack.controlOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({ high: false, v: 0, pluck: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const struck = inputs.trig > 0.5;
      if (struck && !s.high) s.pluck = 1;
      s.high = struck;
      s.v += (inputs.velocity - s.v) / (0.002 * sampleRate);
      const hard = Math.max(0, s.v);
      const touch = params.sensitivity;
      // the filter follows the keys most of the way, so C3 has body and C7 still opens
      outputs.cutoff = 0.5 * inputs.pitch + touch * 3.4 * (hard - 0.75) + params.bite * s.pluck * (1 - touch * (1 - hard));
      outputs.gain = 1 - touch * (1 - Math.pow(hard, 1.5));
      s.pluck *= Math.exp(-1 / (0.09 * sampleRate));
    },
  }),
});

/** The amplifier and a soft overdrive after it: a hard note pushes further into it, and a dying one comes out clean. */
const Amp = defineModule({
  type: "cantor-amp",
  title: "Amp",
  description: "Envelope, loudness and soft overdrive.",
  params: {
    drive: param.number({ label: "Drive", default: 0.3, min: 0, max: 1 }),
  },
  jacks: {
    in: jack.audioIn({ voices: true }),
    env: jack.controlIn({ voices: true }),
    gain: jack.controlIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    // tanh through its antiderivative at 4 times the sample rate, which keeps the high notes from aliasing
    prelude: `
const TAPS = 96;
function lncosh(x) { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; }
function bessel(x) { let s = 1, t = 1; for (let k = 1; k < 40; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; } return s; }
function makeFir(h) {
  const fc = 0.45 / 4; let sum = 0;
  for (let n = 0; n < TAPS; n++) {
    const m = n - (TAPS - 1) / 2, r = (2 * n) / (TAPS - 1) - 1;
    h[n] = (Math.sin(2 * Math.PI * fc * m) / (Math.PI * m)) * bessel(8 * Math.sqrt(1 - r * r)) / bessel(8);
    sum += h[n];
  }
  for (let n = 0; n < TAPS; n++) h[n] /= sum;
}
`,
    state: () => ({ ready: false, h: new Float64Array(96), b: new Float64Array(192), w: 0, from: 0, last: 0, drive: -1 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      if (!s.ready) {
        makeFir(s.h);
        s.ready = true;
      }
      if (s.drive < 0) s.drive = params.drive;
      s.drive += (params.drive - s.drive) / (0.005 * sampleRate);
      const push = 0.6 + 5 * s.drive * s.drive + 1.5 * s.drive;
      const to = inputs.in * inputs.env * inputs.gain * push;
      for (let j = 1; j <= 4; j++) {
        const x = s.from + ((to - s.from) * j) / 4;
        const d = x - s.last;
        const y = Math.abs(d) > 0.0001 ? (lncosh(x) - lncosh(s.last)) / d : Math.tanh(0.5 * (x + s.last));
        s.last = x;
        s.b[s.w] = y;
        s.b[s.w + TAPS] = y;
        s.w = s.w + 1 === TAPS ? 0 : s.w + 1;
      }
      s.from = to;
      let y = 0;
      for (let n = 0; n < TAPS; n++) y += s.h[n] * s.b[s.w + n];
      // more drive, about the same loudness
      outputs.out = (0.78 * y) / Math.pow(push, 0.55);
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.cantor",
  name: "Cantor",
  description: "A bright, singing solo lead that answers to touch.",
  voices: 1,
  modules: {
    vibrato: Vibrato,
    osc: Osc,
    touch: Touch,
    filter: FilterModule,
    env: Env,
    amp: Amp,
    mix: VoiceMix,
    echo: FeedbackDelayModule,
  },
  settings: {
    keys: { glide: 0.045, bend: 2 },
    filter: { frequency: 3800, resonance: 5, amount: 1 },
    env: { attack: 0.006, decay: 0.7, sustain: 0.85, release: 0.22 },
    mix: { level: 0.8 },
    echo: { delayTime: 0.36, feedback: 0.3, wet: 0.18 },
  },
  cables: ({ keys, vibrato, osc, touch, filter, env, amp, mix, echo, out }) => [
    [keys.trig, vibrato.trig],
    [keys.mod, vibrato.wheel],
    [keys.pitch, osc.pitch],
    [keys.bend, osc.pitch],
    [vibrato.pitch, osc.pitch],
    [keys.pitch, touch.pitch],
    [keys.bend, touch.pitch],
    [keys.velocity, touch.velocity],
    [keys.trig, touch.trig],
    [osc.out, filter.in],
    [touch.cutoff, filter.cutoff],
    [keys.gate, env.gate],
    [filter.out, amp.in],
    [env.env, amp.env],
    [touch.gain, amp.gain],
    [amp.out, mix.in],
    [mix.left, echo.left],
    [mix.right, echo.right],
    [echo.outLeft, out.left],
    [echo.outRight, out.right],
  ],
  params: {
    brightness: { param: "filter.frequency", label: "Brightness" },
    resonance: "filter.resonance",
    touch: "touch.sensitivity",
    bite: "touch.bite",
    shape: "osc.shape",
    detune: "osc.detune",
    drive: "amp.drive",
    glide: { param: "keys.glide", label: "Glide" },
    vibratoDepth: "vibrato.depth",
    vibratoRate: "vibrato.rate",
    vibratoDelay: "vibrato.delay",
    attack: "env.attack",
    decay: "env.decay",
    sustain: "env.sustain",
    release: "env.release",
    echoLevel: { param: "echo.wet", label: "Echo level" },
    echoTime: { param: "echo.delayTime", label: "Echo time" },
    echoRepeats: { param: "echo.feedback", label: "Echo repeats" },
    bendRange: { param: "keys.bend", label: "Bend range" },
    volume: { param: "mix.level", label: "Volume" },
  },
});
