/**
 * Undertow: a one-note-at-a-time bass for E0 to E3.
 *
 * A sine holds the bottom. A saw through a resonant low-pass gives the upper harmonics, and its filter snaps open at each note and closes again:
 * that, with a few milliseconds of pick noise, is the bite. A soft, slightly lopsided clipper then adds harmonics so the lowest notes can still
 * be followed on speakers that cannot reproduce 20 Hz.
 */
import { defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

const BassVoice = defineModule({
  type: "undertow-voice",
  title: "Bass voice",
  params: {
    bite: param.number({ label: "Bite", default: 0.6, min: 0, max: 1 }),
    biteTime: param.number({ label: "Bite time", default: 0.09, min: 0.02, max: 0.5, scale: "log", unit: "s" }),
    tone: param.number({ label: "Tone", default: 220, min: 60, max: 2000, scale: "log", unit: "Hz" }),
    round: param.number({ label: "Round", default: 0.65, min: 0, max: 1 }),
    grit: param.number({ label: "Grit", default: 0.3, min: 0, max: 1 }),
    attack: param.number({ label: "Attack", default: 0.003, min: 0.001, max: 0.2, scale: "log", unit: "s" }),
    decay: param.number({ label: "Decay", default: 1.2, min: 0.05, max: 6, scale: "log", unit: "s" }),
    sustain: param.number({ label: "Sustain", default: 0.7, min: 0, max: 1 }),
    release: param.number({ label: "Release", default: 0.12, min: 0.02, max: 2, scale: "log", unit: "s" }),
    velocity: param.number({ label: "Velocity", default: 0.6, min: 0, max: 1 }),
    level: param.number({ label: "Level", default: 0.7, min: 0, max: 1 }),
  },
  jacks: {
    pitch: jack.controlIn({ voices: true }),
    gate: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    vel: jack.controlIn({ voices: true }),
    wheel: jack.controlIn({ voices: true }),
    out: jack.audioOut(),
  },
  dsp: dsp({
    state: () => ({
      phase: 0,
      amp: 0,
      stage: 0,
      gate: 0,
      trig: 0,
      vel: 0,
      snap: 0,
      pick: 0,
      seed: 1,
      // the two filters: the saw's low-pass and the pick noise's band-pass
      a1: 0,
      a2: 0,
      b1: 0,
      b2: 0,
      // DC blocker
      x1: 0,
      y1: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
      const gate = inputs.gate > 0.5 ? 1 : 0;
      const trig = inputs.trig > 0.5 ? 1 : 0;
      if ((gate === 1 && s.gate === 0) || (trig === 1 && s.trig === 0)) {
        // from silence every note starts the same way: the saw's edge first, the sine at zero
        if (s.amp < 0.001) {
          s.phase = 0;
          s.a1 = 0;
          s.a2 = 0;
        }
        s.stage = 1;
        s.vel = inputs.vel;
        s.snap = 1;
        s.pick = 1;
      }
      if (gate === 0 && s.gate === 1) s.stage = 3;
      s.gate = gate;
      s.trig = trig;

      // amplitude: straight up, then down to the sustain, then to nothing
      if (s.stage === 1) {
        s.amp += 1 / (params.attack * fs);
        if (s.amp >= 1) {
          s.amp = 1;
          s.stage = 2;
        }
      } else if (s.stage === 2) {
        s.amp = params.sustain + (s.amp - params.sustain) * Math.exp(-4.6 / (params.decay * fs));
      } else {
        s.amp *= Math.exp(-4.6 / (params.release * fs));
        if (s.amp < 0.00001) s.amp = 0;
      }
      s.snap *= Math.exp(-4.6 / (params.biteTime * fs));
      s.pick *= Math.exp(-1 / (0.008 * fs));

      const freq = Math.min(2000, 261.6255653 * Math.pow(2, inputs.pitch));
      const step = freq / fs;
      const p = s.phase;

      // saw, with its step smoothed over two samples (polyBLEP)
      let saw = 2 * p - 1;
      if (p < step) {
        const t = p / step;
        saw -= t + t - t * t - 1;
      } else if (p > 1 - step) {
        const t = (p - 1) / step;
        saw -= t * t + t + t + 1;
      }
      // the saw's fundamental is upside down, so the sine is too: they add
      const sine = -Math.sin(2 * Math.PI * p);
      s.phase = p + step - Math.floor(p + step);

      const hard = 1 - params.velocity * (1 - s.vel);
      const bite = params.bite * hard;

      // resonant low-pass; harder notes and the mod wheel open it further
      const base = Math.max(params.tone, 2 * freq) * Math.pow(2, 3 * inputs.wheel);
      const cutoff = Math.min(Math.min(12000, 0.4 * fs), base * Math.pow(2, 5 * bite * s.snap));
      const g = Math.tan((Math.PI * cutoff) / fs);
      const k = 0.75;
      const h = 1 / (1 + g * (g + k));
      const v1 = h * (s.a1 + g * (saw - s.a2));
      const v2 = s.a2 + g * v1;
      s.a1 = 2 * v1 - s.a1;
      s.a2 = 2 * v2 - s.a2;

      // pick noise around 1.8 kHz
      s.seed = (s.seed * 9301 + 49297) % 233280;
      const noise = s.seed / 116640 - 1;
      const gp = Math.tan((Math.PI * 1800) / fs);
      const hp = 1 / (1 + gp * (gp + 1));
      const n1 = hp * (s.b1 + gp * (noise - s.b2));
      const n2 = s.b2 + gp * n1;
      s.b1 = 2 * n1 - s.b1;
      s.b2 = 2 * n2 - s.b2;

      // the saw comes forward while the filter is open, and the pick sounds the same on every note,
      // so the lowest ones, with few saw edges to carry it, bite as well
      const upper = (0.75 - 0.35 * params.round) * (1 + 1.5 * bite * s.snap) * v2;
      const mix = params.round * sine + upper + 3 * bite * s.pick * n1;

      // lopsided soft clip: even and odd harmonics
      const drive = 0.8 + 4 * params.grit;
      const lean = 0.25;
      const shaped = (Math.tanh(drive * mix + lean) - Math.tanh(lean)) / Math.tanh(drive);

      const x = shaped * s.amp * hard;
      const y = x - s.x1 + (1 - (2 * Math.PI * 5) / fs) * s.y1;
      s.x1 = x;
      s.y1 = y;
      outputs.out = 0.55 * params.level * y;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.undertow",
  name: "Undertow Bass",
  description: "A deep, round mono bass with a bite on each note",
  version: "1.0.0",
  voices: 1,
  modules: { bass: BassVoice },
  cables: ({ keys, bass, out }) => [
    [keys.pitch, bass.pitch],
    [keys.bend, bass.pitch],
    [keys.gate, bass.gate],
    [keys.trig, bass.trig],
    [keys.velocity, bass.vel],
    [keys.mod, bass.wheel],
    [bass.out, out.left],
    [bass.out, out.right],
  ],
  params: {
    bite: "bass.bite",
    biteTime: "bass.biteTime",
    tone: "bass.tone",
    round: "bass.round",
    grit: "bass.grit",
    attack: "bass.attack",
    decay: "bass.decay",
    sustain: "bass.sustain",
    release: "bass.release",
    velocity: "bass.velocity",
    glide: "keys.glide",
    bendRange: { param: "keys.bend", label: "Bend range" },
    level: "bass.level",
  },
});
