// A mono bass for E0 to E3: a sine for the depth, a low-passed saw for the body,
// and a filter that snaps open and shut at the start of each note for the bite.
import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

const BassVoice = defineModule({
  type: "bass-voice",
  title: "Bass voice",
  params: {
    deep: param.number({ label: "Deep", default: 0.75, min: 0, max: 1 }),
    body: param.number({ label: "Body", default: 0.55, min: 0, max: 1 }),
    tone: param.number({ label: "Tone", default: 220, min: 60, max: 2000, unit: "Hz", scale: "log" }),
    bite: param.number({ label: "Bite", default: 0.7, min: 0, max: 1 }),
    biteTime: param.number({ label: "Bite time", default: 0.09, min: 0.015, max: 0.5, unit: "s", scale: "log" }),
    drive: param.number({ label: "Drive", default: 0.25, min: 0, max: 1 }),
    attack: param.number({ label: "Attack", default: 0.003, min: 0.001, max: 0.2, unit: "s", scale: "log" }),
    decay: param.number({ label: "Decay", default: 1.2, min: 0.05, max: 8, unit: "s", scale: "log" }),
    sustain: param.number({ label: "Sustain", default: 0.7, min: 0, max: 1 }),
    release: param.number({ label: "Release", default: 0.12, min: 0.02, max: 3, unit: "s", scale: "log" }),
    touch: param.number({ label: "Velocity", default: 0.6, min: 0, max: 1 }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    gate: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    mod: jack.controlIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({
      ready: false,
      phase: 0,
      amp: 0,
      rising: false,
      snap: 0,
      knock: 0,
      harmonic: 1,
      was: 0,
      vel: 0,
      velTo: 0,
      s1: 0,
      s2: 0,
      deep: 0,
      body: 0,
      tone: 0,
      drive: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      // knobs glide in a few milliseconds, so that a turn never steps
      if (!s.ready) {
        s.ready = true;
        s.deep = params.deep;
        s.body = params.body;
        s.tone = params.tone;
        s.drive = params.drive;
      }
      const k = 1 / (0.005 * sampleRate);
      s.deep += (params.deep - s.deep) * k;
      s.body += (params.body - s.body) * k;
      s.tone += (params.tone - s.tone) * k;
      s.drive += (params.drive - s.drive) * k;

      // a new note: from silence it starts at the same place in the wave every time
      if (inputs.trig > 0.5 && s.was < 0.5) {
        if (s.amp < 0.001) {
          s.phase = 0;
          s.s1 = 0;
          s.s2 = 0;
          s.vel = inputs.velocity;
        }
        s.velTo = inputs.velocity;
        s.rising = true;
        s.snap = 1;
        // the knock is a harmonic of the note near 800 Hz: in tune, and as clear on E0 as on E3
        s.harmonic = Math.max(3, Math.round(800 / (261.6255653005986 * Math.pow(2, inputs.pitch))));
      }
      s.was = inputs.trig;
      s.vel += (s.velTo - s.vel) * (1 / (0.002 * sampleRate));

      // the loudness envelope; decay and release reach 1 % of the way in their time
      if (inputs.gate < 0.5) {
        s.rising = false;
        s.amp += (0 - s.amp) * (4.6 / (params.release * sampleRate));
        if (s.amp < 0.00001) s.amp = 0;
      } else if (s.rising) {
        s.amp += 1 / (params.attack * sampleRate);
        if (s.amp >= 1) {
          s.amp = 1;
          s.rising = false;
        }
      } else {
        s.amp += (params.sustain - s.amp) * (4.6 / (params.decay * sampleRate));
      }
      s.snap -= s.snap * (4.6 / (params.biteTime * sampleRate));
      if (s.snap < 0.00001) s.snap = 0;

      const f = 261.6255653005986 * Math.pow(2, inputs.pitch);
      const dt = f / sampleRate;
      const p = s.phase;
      let saw = 2 * p - 1;
      if (p < dt) {
        const a = p / dt;
        saw -= a + a - a * a - 1;
      } else if (p > 1 - dt) {
        const a = (p - 1) / dt;
        saw -= a * a + a + a + 1;
      }
      // the sine goes the same way as the saw's fundamental, so the two add up
      const sine = -Math.sin(6.283185307179586 * p);
      s.phase = p + dt;
      if (s.phase >= 1) s.phase -= 1;

      // harder notes bite more; the bite is set in octaves above the tone, so the low notes get it too
      const hard = 1 - params.touch * (1 - s.vel);
      const snap = params.bite * s.snap * hard;
      let cutoff = s.tone * Math.pow(f / 55, 0.3) * Math.pow(2, 6 * snap + 3 * inputs.mod);
      if (cutoff > 9000) cutoff = 9000;

      // two-pole low-pass that stays stable while its cutoff moves fast
      const g = Math.tan((3.141592653589793 * cutoff) / sampleRate);
      const r = 1 / (0.8 + 1.4 * params.bite * s.snap);
      const hp = (saw - (r + g) * s.s1 - s.s2) / (1 + r * g + g * g);
      const bp = g * hp + s.s1;
      s.s1 = g * hp + bp;
      const lp = g * bp + s.s2;
      s.s2 = g * bp + lp;

      // the knock rises in 1 ms and is gone well before the filter has closed
      const hit = s.snap * s.snap;
      s.knock += (hit - s.knock) * (1 / (0.001 * sampleRate));
      const turn = 6.283185307179586 * s.harmonic * p;
      const knock = params.bite * hard * s.knock * Math.sin(turn + 1.5 * Math.sin(turn));

      const mix = 0.8 * s.deep * sine + s.body * lp * (1 + 2 * snap);
      // drive adds harmonics, which also lets small speakers suggest the lowest notes
      const push = 0.6 + 5 * s.drive;
      const shaped = Math.tanh(push * mix) / Math.tanh(push * 0.9);
      // the knock goes in after the drive, which would otherwise squash it
      outputs.out = 0.45 * (shaped + 0.6 * knock) * s.amp * (1 - 0.7 * params.touch * (1 - s.vel));
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.deepbite",
  name: "Deep Bite Bass",
  description: "Round mono bass with a snap at the start of each note.",
  version: "1.0.0",
  voices: 1,
  modules: { bass: BassVoice, mix: VoiceMix },
  settings: { mix: { level: 1, spread: 0 } },
  cables: ({ keys, bass, mix, out }) => [
    [keys.pitch, bass.pitch],
    [keys.bend, bass.pitch],
    [keys.gate, bass.gate],
    [keys.trig, bass.trig],
    [keys.velocity, bass.velocity],
    [keys.mod, bass.mod],
    [bass.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  params: {
    deep: "bass.deep",
    body: "bass.body",
    tone: "bass.tone",
    bite: "bass.bite",
    biteTime: "bass.biteTime",
    drive: "bass.drive",
    attack: "bass.attack",
    decay: "bass.decay",
    sustain: "bass.sustain",
    release: "bass.release",
    velocity: "bass.touch",
    glide: "keys.glide",
    bendRange: { param: "keys.bend", label: "Bend range" },
    volume: { param: "mix.level", label: "Volume" },
  },
});
