import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

// One whole bass voice: a sine for the depth, a filtered saw for the body and the bite,
// a short noise "pick" at the front, soft saturation, and the envelope.
const BassVoice = defineModule({
  type: "bass-voice",
  title: "Bass",
  params: {
    bite: param.number({ label: "Bite", default: 0.6, min: 0, max: 1 }),
    biteTime: param.number({ label: "Bite Length", default: 0.09, min: 0.015, max: 0.6, unit: "s", scale: "log" }),
    tone: param.number({ label: "Tone", default: 160, min: 50, max: 2000, unit: "Hz", scale: "log", smoothing: 0.02 }),
    sub: param.number({ label: "Depth", default: 0.65, min: 0, max: 1, smoothing: 0.02 }),
    drive: param.number({ label: "Drive", default: 0.3, min: 0, max: 1, smoothing: 0.02 }),
    attack: param.number({ label: "Attack", default: 0.002, min: 0.001, max: 0.2, unit: "s", scale: "log" }),
    decay: param.number({ label: "Decay", default: 1.5, min: 0.05, max: 8, unit: "s", scale: "log" }),
    sustain: param.number({ label: "Sustain", default: 0.7, min: 0, max: 1 }),
    release: param.number({ label: "Release", default: 0.12, min: 0.02, max: 2, unit: "s", scale: "log" }),
    velocity: param.number({ label: "Velocity", default: 0.5, min: 0, max: 1 }),
    octave: param.number({ label: "Octave", default: 0, min: -1, max: 1, step: 1 }),
    volume: param.number({ label: "Volume", default: 0, min: -24, max: 6, unit: "dB", smoothing: 0.02 }),
  },
  jacks: {
    pitch: jack.controlIn({ voices: true }),
    gate: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    vel: jack.controlIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({
      phase: 0,
      env: 0,
      stage: 0, // 0 release, 1 attack, 2 decay and sustain
      biteEnv: 0,
      clickEnv: 0,
      vel: 0,
      lastGate: 0,
      lastTrig: 0,
      low: 0,
      band: 0,
      clickLow: 0,
      clickBand: 0,
      seed: 1,
      dcIn: 0,
      dcOut: 0,
    }),
    sample(io) {
      const s = io.state;
      const p = io.params;
      const sr = io.sampleRate;
      const gate = io.inputs.gate > 0.5 ? 1 : 0;
      const trig = io.inputs.trig > 0.5 ? 1 : 0;

      if ((trig === 1 && s.lastTrig === 0) || (gate === 1 && s.lastGate === 0)) {
        // From silence every note starts the same way; a ringing one carries on, so it does not click.
        if (s.env < 0.001) {
          s.phase = 0;
          s.low = 0;
          s.band = 0;
          s.seed = 1;
        }
        s.stage = 1;
        s.vel = io.inputs.vel;
        s.biteEnv = 1;
        s.clickEnv = 1;
      }
      if (gate === 0) s.stage = 0;
      s.lastGate = gate;
      s.lastTrig = trig;

      if (s.stage === 1) {
        s.env += 1 / (p.attack * sr);
        if (s.env >= 1) {
          s.env = 1;
          s.stage = 2;
        }
      } else {
        const target = s.stage === 2 ? p.sustain : 0;
        const time = s.stage === 2 ? p.decay : p.release;
        s.env = target + (s.env - target) * Math.exp(-4.6 / (time * sr));
        if (s.env < 0.00001) s.env = 0;
      }
      s.biteEnv *= Math.exp(-4.6 / (p.biteTime * sr));
      if (s.biteEnv < 0.00001) s.biteEnv = 0;
      s.clickEnv *= Math.exp(-4.6 / (0.018 * sr));
      if (s.clickEnv < 0.00001) s.clickEnv = 0;

      const hard = 1 - p.velocity * (1 - s.vel);
      const freq = 261.625565 * Math.pow(2, io.inputs.pitch + Math.round(p.octave));
      const dt = freq / sr;
      s.phase += dt;
      if (s.phase >= 1) s.phase -= 1;
      const t = s.phase;

      let saw = 2 * t - 1;
      if (t < dt) {
        const x = t / dt;
        saw -= x + x - x * x - 1;
      } else if (t > 1 - dt) {
        const x = (t - 1) / dt;
        saw -= x * x + x + x + 1;
      }

      // The filter opens wide at the start of a note and closes to the Tone setting.
      const bite = p.bite * hard;
      let cutoff = p.tone * Math.sqrt(freq / 41.2) * Math.pow(2, 5.5 * bite * s.biteEnv);
      if (cutoff > 0.4 * sr) cutoff = 0.4 * sr;
      const g = Math.tan((Math.PI * cutoff) / sr);
      const k = 0.95 - 0.65 * bite * s.biteEnv;
      const a1 = 1 / (1 + g * (g + k));
      const v3 = saw - s.low;
      const v1 = a1 * s.band + g * a1 * v3;
      const v2 = s.low + g * v1;
      s.band = 2 * v1 - s.band;
      s.low = 2 * v2 - s.low;

      const sine = Math.sin(2 * Math.PI * t);
      const body = sine * (0.35 + 0.65 * p.sub) + v2 * (0.75 - 0.5 * p.sub) * (1 + 1.8 * bite * s.biteEnv);

      // The lean to one side adds even harmonics, which let small speakers hint at the lowest notes.
      const amount = 0.8 + 4 * p.drive;
      const lean = 0.25;
      const shaped = (Math.tanh(amount * body + lean) - Math.tanh(lean)) / Math.tanh(amount);

      // The pick: a few milliseconds of band-passed noise, the same length on every note.
      s.seed = (s.seed * 9301 + 49297) % 233280;
      const noise = s.seed / 116640 - 1;
      const cg = Math.tan((Math.PI * 1700) / sr);
      const c1 = (s.clickBand + cg * (noise - s.clickLow)) / (1 + cg * (cg + 1));
      const c2 = s.clickLow + cg * c1;
      s.clickBand = 2 * c1 - s.clickBand;
      s.clickLow = 2 * c2 - s.clickLow;
      const click = c1 * s.clickEnv * bite * 1.6;

      const raw = (shaped * 0.8 + click) * s.env * hard;
      // Takes out the offset the lean leaves, well below the lowest note.
      s.dcOut = raw - s.dcIn + s.dcOut * (1 - (2 * Math.PI * 5) / sr);
      s.dcIn = raw;
      io.outputs.out = s.dcOut * 0.5 * Math.pow(10, p.volume / 20);
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.deepbite",
  name: "Deep Bite",
  description: "A deep, round mono bass with a bite at the start of each note",
  version: "1.0.0",
  voices: 1,
  modules: { bass: BassVoice, mix: VoiceMix },
  cables: ({ keys, bass, mix, out }) => [
    [keys.pitch, bass.pitch],
    [keys.bend, bass.pitch],
    [keys.gate, bass.gate],
    [keys.trig, bass.trig],
    [keys.velocity, bass.vel],
    [bass.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  params: {
    bite: "bass.bite",
    biteTime: "bass.biteTime",
    tone: "bass.tone",
    depth: "bass.sub",
    drive: "bass.drive",
    attack: "bass.attack",
    decay: "bass.decay",
    sustain: "bass.sustain",
    release: "bass.release",
    velocity: "bass.velocity",
    glide: "keys.glide",
    bendRange: { param: "keys.bend", label: "Bend Range" },
    octave: "bass.octave",
    volume: "bass.volume",
  },
});
