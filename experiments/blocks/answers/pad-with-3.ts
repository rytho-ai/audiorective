/**
 * Tidewater: a warm, wide, slowly moving pad.
 *
 *   keys -> voice (5 drifting saws + sine body, own filter and envelope, stereo)
 *        -> ensemble (modulated chorus) -> hall (8-line reverb) -> out
 */
import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

const Voice = defineModule({
  type: "pad-voice",
  title: "Pad voice",
  params: {
    cutoff: param.number({ label: "Brightness", default: 1400, min: 150, max: 12000, unit: "Hz", scale: "log" }),
    resonance: param.number({ label: "Resonance", default: 0.15, min: 0, max: 0.85 }),
    detune: param.number({ label: "Detune", default: 14, min: 0, max: 40, unit: "cent" }),
    body: param.number({ label: "Body", default: 0.5, min: 0, max: 1 }),
    attack: param.number({ label: "Attack", default: 1.2, min: 0.01, max: 10, unit: "s", scale: "log" }),
    release: param.number({ label: "Release", default: 3.5, min: 0.05, max: 20, unit: "s", scale: "log" }),
    motion: param.number({ label: "Motion", default: 0.45, min: 0, max: 1 }),
    speed: param.number({ label: "Motion speed", default: 0.12, min: 0.02, max: 2, unit: "Hz", scale: "log" }),
    touch: param.number({ label: "Touch", default: 0.4, min: 0, max: 1 }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    gate: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    mod: jack.controlIn(),
    left: jack.audioOut({ voices: true }),
    right: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
const TWO_PI = 6.283185307179586;
function blep(t, dt) {
  if (t < dt) { const a = t / dt; return a + a - a * a - 1; }
  if (t > 1 - dt) { const a = (t - 1) / dt; return a * a + a + a + 1; }
  return 0;
}
function frac(x) { return x - Math.floor(x); }
`,
    state: () => ({
      ready: false,
      env: 0,
      held: 0,
      vel: 0,
      tick: 0,
      phase: new Float64Array(5),
      inc: new Float64Array(5),
      body: 0,
      bodyInc: 0,
      lfo: 0,
      cut: 0,
      g: 0.1,
      k: 1.4,
      l1: 0,
      l2: 0,
      r1: 0,
      r2: 0,
    }),
    sample({ inputs, outputs, params, state: s, voice, sampleRate }) {
      if (!s.ready) {
        for (let i = 0; i < 5; i++) s.phase[i | 0] = frac((voice * 5 + i + 1) * 0.6180339887498949);
        s.lfo = frac((voice + 1) * 0.3819660112501051);
        s.ready = true;
      }
      const gate = inputs.gate > 0.5 ? 1 : 0;
      if (gate === 1) {
        if (s.held === 0) s.tick = 0;
        s.vel = inputs.velocity;
        // aims past 1 so that the swell arrives in the attack time
        s.env += (1.3 - s.env) * (1.4663 / (params.attack * sampleRate));
        if (s.env > 1) s.env = 1;
      } else {
        s.env *= 1 - 4.6 / (params.release * sampleRate);
      }
      s.held = gate;
      // the slow movement goes on in silent voices, so no two chords start alike
      s.lfo += params.speed / sampleRate;
      if (s.lfo >= 1000) s.lfo -= 1000;
      if (gate === 0 && s.env < 0.00002) {
        s.env = 0;
        s.l1 = 0;
        s.l2 = 0;
        s.r1 = 0;
        s.r2 = 0;
        s.cut = 0;
        outputs.left = 0;
        outputs.right = 0;
        return;
      }

      if (s.tick <= 0) {
        s.tick = 16;
        const base = 261.6255653005986 * Math.pow(2, inputs.pitch);
        const t = TWO_PI * s.lfo;
        for (let i = 0; i < 5; i++) {
          // each saw sits at its own place in the chord of detunes and wanders around it
          const drift = Math.sin(t * (0.71 + 0.23 * i) + i * 1.9 + voice);
          const cents = params.detune * ((i - 2) * 0.5 + 0.04 * (i & 1)) + params.motion * 6 * drift;
          s.inc[i | 0] = Math.min(0.45, (base * Math.pow(2, cents / 1200)) / sampleRate);
        }
        s.bodyInc = Math.min(0.45, base / sampleRate);
        const sweep = Math.sin(t) * 0.7 + Math.sin(t * 2.37 + 1) * 0.3;
        const octaves = params.motion * 1.1 * sweep + params.touch * (s.vel - 0.7) * 2.5 + inputs.mod * 2.5 + inputs.pitch * 0.45 + (s.env - 1) * 0.8;
        let hz = params.cutoff * Math.pow(2, octaves);
        hz = Math.max(40, Math.min(hz, Math.min(18000, sampleRate * 0.45)));
        const g = Math.tan((Math.PI * hz) / sampleRate);
        s.cut = s.cut === 0 ? g : s.cut;
        s.g = g;
        s.k = 1.8 - 1.7 * params.resonance;
      }
      s.tick -= 1;
      s.cut += (s.g - s.cut) * 0.08;

      let left = 0;
      let right = 0;
      for (let i = 0; i < 5; i++) {
        const dt = s.inc[i | 0];
        let p = s.phase[i | 0] + dt;
        if (p >= 1) p -= 1;
        s.phase[i | 0] = p;
        const saw = 2 * p - 1 - blep(p, dt);
        // outer saws hard to the sides, the middle one in the centre
        const pan = i === 0 ? 0.08 : i === 1 ? 0.8 : i === 2 ? 0.5 : i === 3 ? 0.2 : 0.92;
        left += saw * (1 - pan);
        right += saw * pan;
      }
      s.body += s.bodyInc;
      if (s.body >= 1) s.body -= 1;
      const sine = Math.sin(TWO_PI * s.body) * params.body * 1.1;

      const a1 = 1 / (1 + s.cut * (s.cut + s.k));
      const a2 = s.cut * a1;
      const a3 = s.cut * a2;
      const l3 = left * 0.6 - s.l2;
      const lb = a1 * s.l1 + a2 * l3;
      const ll = s.l2 + a2 * s.l1 + a3 * l3;
      s.l1 = 2 * lb - s.l1;
      s.l2 = 2 * ll - s.l2;
      const r3 = right * 0.6 - s.r2;
      const rb = a1 * s.r1 + a2 * r3;
      const rl = s.r2 + a2 * s.r1 + a3 * r3;
      s.r1 = 2 * rb - s.r1;
      s.r2 = 2 * rl - s.r2;

      const amp = s.env * (1 - params.touch * 0.6 * (1 - s.vel));
      outputs.left = (ll + sine * 0.5) * amp;
      outputs.right = (rl + sine * 0.5) * amp;
    },
  }),
});

const Ensemble = defineModule({
  type: "pad-ensemble",
  title: "Ensemble",
  params: {
    amount: param.number({ label: "Ensemble", default: 0.55, min: 0, max: 1 }),
    speed: param.number({ label: "Ensemble speed", default: 0.45, min: 0.05, max: 3, unit: "Hz", scale: "log" }),
  },
  jacks: { left: jack.audioIn(), right: jack.audioIn(), outLeft: jack.audioOut(), outRight: jack.audioOut() },
  dsp: dsp({
    prelude: `
const SIZE = 8192;
function read(buf, w, delay) {
  let p = w - delay;
  if (p < 0) p += SIZE;
  const i = Math.floor(p);
  const f = p - i;
  const a = buf[(i | 0) & (SIZE - 1)];
  return a + (buf[((i + 1) | 0) & (SIZE - 1)] - a) * f;
}
`,
    state: () => ({ l: new Float32Array(8192), r: new Float32Array(8192), w: 0, phase: 0, amount: -1 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      s.amount = s.amount < 0 ? params.amount : s.amount + (params.amount - s.amount) * 0.001;
      s.l[s.w | 0] = inputs.left;
      s.r[s.w | 0] = inputs.right;
      s.phase += params.speed / sampleRate;
      if (s.phase >= 1) s.phase -= 1;
      const t = 6.283185307179586 * s.phase;
      const ms = Math.min(sampleRate, 192000) * 0.001;
      const a = read(s.l, s.w, (11 + 3.2 * Math.sin(t)) * ms);
      const b = read(s.l, s.w, (17 + 2.6 * Math.sin(t + 2.094)) * ms);
      const c = read(s.r, s.w, (13 + 3.0 * Math.sin(t + 4.189)) * ms);
      const d = read(s.r, s.w, (19 + 2.4 * Math.sin(t + 1.047)) * ms);
      s.w = (s.w + 1) % 8192;
      const wet = s.amount * 0.6;
      const dry = 1 - s.amount * 0.3;
      outputs.outLeft = inputs.left * dry + (a + b - 0.3 * c) * wet;
      outputs.outRight = inputs.right * dry + (c + d - 0.3 * a) * wet;
    },
  }),
});

const Hall = defineModule({
  type: "pad-hall",
  title: "Hall",
  params: {
    mix: param.number({ label: "Space", default: 0.35, min: 0, max: 1 }),
    decay: param.number({ label: "Space length", default: 6, min: 0.5, max: 25, unit: "s", scale: "log" }),
    damping: param.number({ label: "Space tone", default: 4500, min: 800, max: 16000, unit: "Hz", scale: "log" }),
    width: param.number({ label: "Width", default: 1.1, min: 0, max: 2 }),
    volume: param.number({ label: "Volume", default: 0.5, min: 0, max: 1 }),
  },
  jacks: { left: jack.audioIn(), right: jack.audioIn(), outLeft: jack.audioOut(), outRight: jack.audioOut() },
  dsp: dsp({
    prelude: `
const SIZE = 32768;
const SCALE = Math.min(sampleRate, 192000) / 48000;
function length(i) { return (i < 4 ? (i < 2 ? (i < 1 ? 1931 : 2293) : (i < 3 ? 2719 : 3163)) : (i < 6 ? (i < 5 ? 3547 : 4049) : (i < 7 ? 4591 : 5119))) * SCALE; }
function soft(x) { const y = x < -1.5 ? -1.5 : x > 1.5 ? 1.5 : x; return y - (y * y * y) * 0.14814814814814814; }
`,
    // eight delay lines of SIZE samples, one after another; long enough up to a 192 kHz project
    state: () => ({
      line: new Float32Array(1048576),
      low: new Float64Array(8),
      v: new Float64Array(8),
      gain: new Float64Array(8),
      w: 0,
      phase: 0,
      tick: 0,
      mix: -1,
      width: 0,
      volume: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      if (s.mix < 0) {
        s.mix = params.mix;
        s.width = params.width;
        s.volume = params.volume;
      }
      s.mix += (params.mix - s.mix) * 0.001;
      s.width += (params.width - s.width) * 0.001;
      s.volume += (params.volume - s.volume) * 0.001;
      if (s.tick <= 0) {
        s.tick = 64;
        for (let i = 0; i < 8; i++) s.gain[i | 0] = Math.pow(10, (-3 * length(i)) / (params.decay * 48000 * SCALE));
      }
      s.tick -= 1;
      s.phase += 0.17 / sampleRate;
      if (s.phase >= 1) s.phase -= 1;
      const damp = 1 - Math.exp((-6.283185307179586 * Math.min(params.damping, sampleRate * 0.45)) / sampleRate);

      let sum = 0;
      for (let i = 0; i < 8; i++) {
        // the lines sway a little, so the tail shimmers and does not ring
        const sway = Math.sin(6.283185307179586 * s.phase * (1 + (i % 3)) + i * 0.8) * 7 * SCALE;
        let p = s.w - length(i) + sway;
        if (p < 0) p += 32768;
        const j = Math.floor(p);
        const f = p - j;
        const at = i * 32768;
        const a = s.line[(at + (j % 32768)) | 0];
        const x = a + (s.line[(at + ((j + 1) % 32768)) | 0] - a) * f;
        s.low[i | 0] += (x - s.low[i | 0]) * damp;
        s.v[i | 0] = s.low[i | 0] * s.gain[i | 0];
        sum += s.v[i | 0];
      }
      let wetL = 0;
      let wetR = 0;
      for (let i = 0; i < 8; i++) {
        const y = s.low[i | 0];
        // both sides hear every line, with sign patterns that have nothing in common
        wetL += (i & 1) === 0 ? y : -y;
        wetR += (i & 2) === 0 ? y : -y;
        const feed = (i & 1) === 0 ? inputs.left : inputs.right;
        let back = s.v[i | 0] - sum * 0.25 + feed * 0.5;
        if (back < 1e-18 && back > -1e-18) back = 0;
        s.line[(i * 32768 + s.w) | 0] = back;
      }
      s.w = (s.w + 1) % 32768;

      // longer tails build up more, so they are fed back out a little quieter
      const level = 0.65 / Math.sqrt(1 + params.decay * 0.2);
      const outL = inputs.left * (1 - 0.6 * s.mix) + wetL * s.mix * level;
      const outR = inputs.right * (1 - 0.6 * s.mix) + wetR * s.mix * level;
      const mid = (outL + outR) * 0.5;
      const side = (outL - outR) * 0.5 * s.width;
      // a gentle ceiling: clean at normal levels, round instead of harsh on a huge chord
      outputs.outLeft = soft((mid + side) * s.volume);
      outputs.outRight = soft((mid - side) * s.volume);
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.tidewater",
  name: "Tidewater",
  description: "A warm, wide pad that keeps moving",
  version: "1.0.0",
  voices: 16,
  modules: { voice: Voice, sumLeft: VoiceMix, sumRight: VoiceMix, ensemble: Ensemble, hall: Hall },
  settings: {
    sumLeft: { level: 0.3, spread: 0 },
    sumRight: { level: 0.3, spread: 0 },
  },
  cables: ({ keys, voice, sumLeft, sumRight, ensemble, hall, out }) => [
    [keys.pitch, voice.pitch],
    [keys.bend, voice.pitch],
    [keys.gate, voice.gate],
    [keys.velocity, voice.velocity],
    [keys.mod, voice.mod],
    [voice.left, sumLeft.in],
    [voice.right, sumRight.in],
    // spread is 0, so each sum carries the same on both of its outputs
    [sumLeft.left, ensemble.left],
    [sumRight.right, ensemble.right],
    [ensemble.outLeft, hall.left],
    [ensemble.outRight, hall.right],
    [hall.outLeft, out.left],
    [hall.outRight, out.right],
  ],
  params: {
    brightness: "voice.cutoff",
    motion: "voice.motion",
    motionSpeed: "voice.speed",
    attack: "voice.attack",
    release: "voice.release",
    detune: "voice.detune",
    body: "voice.body",
    resonance: "voice.resonance",
    touch: "voice.touch",
    ensemble: "ensemble.amount",
    ensembleSpeed: "ensemble.speed",
    space: "hall.mix",
    spaceLength: "hall.decay",
    spaceTone: "hall.damping",
    width: "hall.width",
    volume: "hall.volume",
  },
});
