// Halo: a warm, wide pad for slow chords.
import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";
import { createEnv } from "@audiorective/synth";

// The sound code runs on its own, away from this file. These names come from its `prelude` text.
declare const sampleRate: number;
declare function wrap(x: number): number;
declare function saw(phase: number, step: number): number;
declare function tap(line: Float32Array, at: number, back: number): number;
declare function seconds(line: number): number;

/** The envelope, with the long times a pad needs. */
const PadEnv = createEnv({
  params: {
    attack: { default: 0.9, min: 0.01, max: 8 },
    decay: { default: 2, min: 0.05, max: 8 },
    sustain: { default: 0.85 },
    release: { default: 3.5, min: 0.05, max: 15 },
  },
});

/**
 * One voice: four detuned saws spread left and right and a sine an octave down, through a
 * low-pass per side. Each voice wanders on its own slow waves, so a held chord never sits still.
 */
const PadVoice = defineModule({
  type: "halo-voice",
  title: "Pad voice",
  params: {
    bright: param.number({ label: "Brightness", default: 1300, min: 150, max: 10000, unit: "Hz", scale: "log" }),
    bloom: param.number({ label: "Bloom", default: 1.2, min: 0, max: 4, unit: "oct" }),
    detune: param.number({ label: "Detune", default: 14, min: 0, max: 40, unit: "cent" }),
    body: param.number({ label: "Body", default: 0.4, min: 0, max: 1 }),
    width: param.number({ label: "Width", default: 0.8, min: 0, max: 1 }),
    motion: param.number({ label: "Motion", default: 0.45, min: 0, max: 1 }),
    speed: param.number({ label: "Motion speed", default: 0.18, min: 0.02, max: 2, unit: "Hz", scale: "log" }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    env: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    mod: jack.controlIn(),
    left: jack.audioOut({ voices: true }),
    right: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
function blep(t, dt) {
  if (t < dt) { const a = t / dt; return a + a - a * a - 1; }
  if (t > 1 - dt) { const a = (t - 1) / dt; return a * a + a + a + 1; }
  return 0;
}
function wrap(x) { return x - Math.floor(x); }
function saw(ph, dt) { return 2 * ph - 1 - blep(ph, dt); }
`,
    state: () => ({
      ready: false,
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      sub: 0,
      m1: 0,
      m2: 0,
      m3: 0,
      tick: 0,
      d1: 0,
      d2: 0,
      d3: 0,
      d4: 0,
      g: 0.1,
      a1: 0,
      a2: 0,
      b1: 0,
      b2: 0,
    }),
    sample({ inputs, outputs, params, state: s, voice, sampleRate: fs }) {
      if (!s.ready) {
        // Every voice starts somewhere else, so chord notes do not move together.
        s.p1 = wrap(voice * 0.618 + 0.11);
        s.p2 = wrap(voice * 0.414 + 0.37);
        s.p3 = wrap(voice * 0.732 + 0.63);
        s.p4 = wrap(voice * 0.303 + 0.89);
        s.m1 = wrap(voice * 0.381);
        s.m2 = wrap(voice * 0.569);
        s.m3 = wrap(voice * 0.827);
        s.ready = true;
      }
      const f = 261.6255653005986 * Math.pow(2, inputs.pitch);
      const k = 1.0 + voice * 0.047;
      if (s.tick <= 0) {
        // The slow things, worked out every 16 samples.
        s.tick = 16;
        const step = (16 * params.speed * k) / fs;
        s.m1 = wrap(s.m1 + step);
        s.m2 = wrap(s.m2 + step * 0.73);
        s.m3 = wrap(s.m3 + step * 0.41);
        const w1 = Math.sin(6.283185307179586 * s.m1);
        const w2 = Math.sin(6.283185307179586 * s.m2);
        const w3 = Math.sin(6.283185307179586 * s.m3);
        const drift = 5 * params.motion;
        const d = params.detune;
        s.d1 = (f * Math.pow(2, (-d + drift * w1) / 1200)) / fs;
        s.d2 = (f * Math.pow(2, (-0.36 * d + drift * w2) / 1200)) / fs;
        s.d3 = (f * Math.pow(2, (0.41 * d - drift * w3) / 1200)) / fs;
        s.d4 = (f * Math.pow(2, (0.93 * d - drift * w1) / 1200)) / fs;
        const octaves =
          params.motion * 0.8 * w3 + params.bloom * (inputs.env - 0.6) + 1.2 * (inputs.velocity - 0.7) + 2 * inputs.mod + 0.35 * inputs.pitch;
        let cut = params.bright * Math.pow(2, octaves);
        cut = Math.max(60, Math.min(cut, fs * 0.4));
        s.g = Math.tan((3.141592653589793 * cut) / fs);
      }
      s.tick -= 1;

      s.p1 = wrap(s.p1 + s.d1);
      s.p2 = wrap(s.p2 + s.d2);
      s.p3 = wrap(s.p3 + s.d3);
      s.p4 = wrap(s.p4 + s.d4);
      s.sub = wrap(s.sub + (0.5 * f) / fs);
      const x1 = saw(s.p1, s.d1),
        x2 = saw(s.p2, s.d2),
        x3 = saw(s.p3, s.d3),
        x4 = saw(s.p4, s.d4);
      const near = 0.5 + 0.5 * params.width;
      const far = 1 - near;
      // The outer pair sits wide, the inner pair halfway.
      const inL = 0.5 * (near * x1 + far * x4) + 0.5 * ((0.5 + 0.3 * params.width) * x3 + (0.5 - 0.3 * params.width) * x2);
      const inR = 0.5 * (near * x4 + far * x1) + 0.5 * ((0.5 + 0.3 * params.width) * x2 + (0.5 - 0.3 * params.width) * x3);

      // Two state-variable low-passes, a little short of flat.
      const g = s.g;
      const damp = 1.5;
      const c = 1 / (1 + g * (g + damp));
      const vL = c * (s.a1 + g * (inL - s.a2));
      const lowL = s.a2 + g * vL;
      s.a1 = 2 * vL - s.a1;
      s.a2 = 2 * lowL - s.a2;
      const vR = c * (s.b1 + g * (inR - s.b2));
      const lowR = s.b2 + g * vR;
      s.b1 = 2 * vR - s.b1;
      s.b2 = 2 * lowR - s.b2;

      const low = 0.5 * params.body * Math.sin(6.283185307179586 * s.sub);
      const amp = inputs.env * (0.55 + 0.45 * inputs.velocity) * 0.17;
      outputs.left = amp * (lowL + low);
      outputs.right = amp * (lowR + low);
    },
  }),
});

/** A string-machine chorus: three slowly swinging delays on each side. */
const Ensemble = defineModule({
  type: "halo-ensemble",
  title: "Ensemble",
  params: {
    amount: param.number({ label: "Chorus", default: 0.5, min: 0, max: 1 }),
  },
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  dsp: dsp({
    prelude: `
function tap(line, at, back) {
  const n = line.length;
  let r = at - back;
  if (r < 0) r += n;
  const i = Math.floor(r);
  const j = i + 1 >= n ? 0 : i + 1;
  return line[i] + (line[j] - line[i]) * (r - i);
}
`,
    state: () => ({
      l: new Float32Array(Math.ceil(sampleRate * 0.04)),
      r: new Float32Array(Math.ceil(sampleRate * 0.04)),
      at: 0,
      slow: 0,
      fast: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
      s.l[s.at] = inputs.left;
      s.r[s.at] = inputs.right;
      s.slow += 0.21 / fs;
      if (s.slow >= 1) s.slow -= 1;
      s.fast += 0.83 / fs;
      if (s.fast >= 1) s.fast -= 1;
      let wetL = 0,
        wetR = 0;
      for (let i = 0; i < 3; i++) {
        const a = 6.283185307179586 * (s.slow + i / 3);
        const b = 6.283185307179586 * (s.fast + i / 3);
        const swingL = 0.0028 * Math.sin(a) + 0.00035 * Math.sin(b);
        const swingR = 0.0028 * Math.sin(a + 1.5707963) + 0.00035 * Math.sin(b + 1.5707963);
        wetL += tap(s.l, s.at, (0.012 + swingL) * fs);
        wetR += tap(s.r, s.at, (0.013 + swingR) * fs);
      }
      s.at = s.at + 1 >= s.l.length ? 0 : s.at + 1;
      const mix = params.amount * 0.7;
      outputs.outLeft = inputs.left * (1 - mix * 0.6) + wetL * mix * 0.45;
      outputs.outRight = inputs.right * (1 - mix * 0.6) + wetR * mix * 0.45;
    },
  }),
});

/** A large soft room: eight delay lines feeding each other. It is last, so it also sets the volume. */
const Space = defineModule({
  type: "halo-space",
  title: "Space",
  params: {
    mix: param.number({ label: "Space", default: 0.35, min: 0, max: 1 }),
    tail: param.number({ label: "Tail", default: 5, min: 0.5, max: 20, unit: "s", scale: "log" }),
    volume: param.number({ label: "Volume", default: 0.7, min: 0, max: 1 }),
  },
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  dsp: dsp({
    prelude: `
function seconds(i) {
  return i === 0 ? 0.0297 : i === 1 ? 0.0371 : i === 2 ? 0.0411 : i === 3 ? 0.0437 :
    i === 4 ? 0.0533 : i === 5 ? 0.0617 : i === 6 ? 0.0719 : 0.0797;
}
`,
    state: () => ({
      // All eight lines in one block, 0.09 s each.
      line: new Float32Array(8 * Math.ceil(sampleRate * 0.09)),
      damp: new Float32Array(8),
      out: new Float32Array(8),
      gain: new Float32Array(8),
      at: 0,
      tick: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
      const size = s.line.length / 8;
      if (s.tick <= 0) {
        s.tick = 64;
        for (let i = 0; i < 8; i++) s.gain[i] = Math.pow(0.001, seconds(i) / params.tail);
      }
      s.tick -= 1;
      let sum = 0;
      for (let i = 0; i < 8; i++) {
        let r = s.at - Math.floor(seconds(i) * fs);
        if (r < 0) r += size;
        s.damp[i] += (s.line[i * size + r] - s.damp[i]) * 0.45;
        s.out[i] = s.damp[i] * s.gain[i];
        sum += s.out[i];
      }
      // Each line gets the others back through a reflection, which loses no energy.
      for (let i = 0; i < 8; i++) {
        const feed = i % 2 === 0 ? inputs.left : inputs.right;
        s.line[i * size + s.at] = s.out[i] - 0.25 * sum + 0.5 * feed + 1e-18;
      }
      s.at = s.at + 1 >= size ? 0 : s.at + 1;
      const wetL = 0.45 * (s.out[0] - s.out[2] + s.out[4] - s.out[6] + s.out[1] * 0.3);
      const wetR = 0.45 * (s.out[1] - s.out[3] + s.out[5] - s.out[7] + s.out[0] * 0.3);
      const dry = 1 - 0.5 * params.mix;
      const v = params.volume * 1.4;
      const l = v * (inputs.left * dry + wetL * params.mix);
      const r = v * (inputs.right * dry + wetR * params.mix);
      // Untouched at normal levels, rounded off instead of clipping above them.
      outputs.outLeft = Math.abs(l) < 0.7 ? l : Math.sign(l) * (0.7 + 0.3 * Math.tanh((Math.abs(l) - 0.7) / 0.3));
      outputs.outRight = Math.abs(r) < 0.7 ? r : Math.sign(r) * (0.7 + 0.3 * Math.tanh((Math.abs(r) - 0.7) / 0.3));
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.halo-pad",
  name: "Halo Pad",
  description: "A warm, wide, slowly moving pad.",
  version: "1.0.0",
  voices: 16,
  modules: { env: PadEnv, voice: PadVoice, mixL: VoiceMix, mixR: VoiceMix, chorus: Ensemble, space: Space },
  // Each side of the voices is summed on its own; the width is already in them.
  settings: { mixL: { spread: 0, level: 1 }, mixR: { spread: 0, level: 1 } },
  cables: ({ keys, env, voice, mixL, mixR, chorus, space, out }) => [
    [keys.pitch, voice.pitch],
    [keys.bend, voice.pitch],
    [keys.velocity, voice.velocity],
    [keys.mod, voice.mod],
    [keys.gate, env.gate],
    [keys.trig, env.retrig],
    [env.env, voice.env],
    [voice.left, mixL.in],
    [voice.right, mixR.in],
    [mixL.left, chorus.left],
    [mixR.right, chorus.right],
    [chorus.outLeft, space.left],
    [chorus.outRight, space.right],
    [space.outLeft, out.left],
    [space.outRight, out.right],
  ],
  params: {
    attack: "env.attack",
    release: "env.release",
    brightness: "voice.bright",
    bloom: "voice.bloom",
    detune: "voice.detune",
    body: "voice.body",
    width: "voice.width",
    motion: "voice.motion",
    speed: "voice.speed",
    chorus: "chorus.amount",
    space: "space.mix",
    tail: "space.tail",
    volume: "space.volume",
  },
});
