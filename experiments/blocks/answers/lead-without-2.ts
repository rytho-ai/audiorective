// Cantor: a bright, singing solo lead that answers to how hard it is played.
import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { FeedbackDelayModule } from "@audiorective/effects/modules";
import { definePlugin } from "@audiorective/plugin";

// One whole voice: two saws and a pulse, a resonant low-pass and a soft drive, all at 4x the sample rate so that
// the top of the keyboard does not alias, then a 64-tap filter back down.
const LeadVoice = defineModule({
  type: "cantor-voice",
  title: "Cantor voice",
  description: "A solo lead voice.",
  params: {
    bright: param.number({ label: "Brightness", default: 5500, min: 600, max: 14000, unit: "Hz", scale: "log" }),
    sing: param.number({ label: "Sing (resonance)", default: 0.45, min: 0, max: 1 }),
    touch: param.number({ label: "Touch (velocity)", default: 0.8, min: 0, max: 1 }),
    thick: param.number({ label: "Thickness (detune)", default: 9, min: 0, max: 30, unit: "cents" }),
    hollow: param.number({ label: "Pulse blend", default: 0.35, min: 0, max: 1 }),
    drive: param.number({ label: "Drive", default: 0.3, min: 0, max: 1 }),
    attack: param.number({ label: "Attack", default: 0.008, min: 0.002, max: 1, unit: "s", scale: "log" }),
    release: param.number({ label: "Release", default: 0.25, min: 0.02, max: 3, unit: "s", scale: "log" }),
    vibDepth: param.number({ label: "Vibrato depth", default: 18, min: 0, max: 80, unit: "cents" }),
    vibRate: param.number({ label: "Vibrato rate", default: 5.4, min: 2, max: 9, unit: "Hz" }),
    vibDelay: param.number({ label: "Vibrato delay", default: 0.35, min: 0, max: 2, unit: "s" }),
  },
  jacks: {
    pitch: jack.audioIn({ voices: true }),
    gate: jack.audioIn({ voices: true }),
    velocity: jack.audioIn({ voices: true }),
    trig: jack.audioIn({ voices: true }),
    mod: jack.audioIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
function blep(t, dt) {
  if (t < dt) { const a = t / dt; return a + a - a * a - 1; }
  if (t > 1 - dt) { const b = (t - 1) / dt; return b * b + b + b + 1; }
  return 0;
}
function wrap(p) { return p - Math.floor(p); }
function soft(x) { return x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x); }
// windowed sinc, cut at 0.115 of the 4x rate (22 kHz at 48 kHz)
function firTap(i) {
  const m = i - 31.5;
  const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / 63) + 0.08 * Math.cos((4 * Math.PI * i) / 63);
  return (Math.sin(2 * Math.PI * 0.115 * m) / (Math.PI * m)) * w;
}
`,
    tables: { fir: { length: 64, init: (i) => firTap(i) } },
    state: () => ({
      p1: 0,
      p2: 0.37,
      p3: 0.71,
      ic1: 0,
      ic2: 0,
      env: 0,
      stage: 0,
      trig: 0,
      vel: 0,
      age: 0,
      lfo: 0,
      buf: new Float64Array(128),
      w: 0,
      live: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate, tables }) {
      const gate = inputs.gate > 0.5;
      const struck = inputs.trig > 0.5;
      if (struck && s.trig === 0) {
        s.stage = 1;
        s.age = 0;
        s.lfo = 0;
        // a voice starting from silence takes the new velocity at once
        if (s.env < 0.001) s.vel = inputs.velocity;
        s.live = 1;
      }
      s.trig = struck ? 1 : 0;
      if (!gate && s.stage !== 0) s.stage = 3;

      if (s.stage === 1) {
        s.env += 1 / (params.attack * sampleRate);
        if (s.env >= 1) {
          s.env = 1;
          s.stage = 2;
        }
      } else if (s.stage === 2) {
        // a small fall after the strike, then it holds for as long as the key does
        s.env += (0.82 - s.env) * (1 - Math.exp(-1 / (0.25 * sampleRate)));
      } else {
        s.env *= Math.exp(-4.6 / (params.release * sampleRate));
      }

      if (s.live === 0 || (s.stage !== 1 && !gate && s.env < 0.0001)) {
        if (s.live === 1) {
          s.live = 0;
          s.stage = 0;
          s.env = 0;
          s.ic1 = 0;
          s.ic2 = 0;
          for (let k = 0; k < 128; k++) s.buf[k] = 0;
        }
        outputs.out = 0;
        return;
      }

      s.vel += (inputs.velocity - s.vel) * (1 - Math.exp(-1 / (0.003 * sampleRate)));
      const touch = params.touch;
      const hard = s.vel;

      // vibrato blooms after the delay; the mod wheel brings it at once and deeper
      s.age += 1 / sampleRate;
      const bloom = Math.min(1, Math.max(0, (s.age - params.vibDelay) / 0.4));
      const cents = params.vibDepth * bloom + 60 * inputs.mod;
      s.lfo = wrap(s.lfo + params.vibRate / sampleRate);
      const octave = inputs.pitch + (Math.sin(2 * Math.PI * s.lfo) * cents) / 1200;

      const rate = 4 * sampleRate;
      const hz = 261.6255653 * Math.pow(2, octave);
      const dt = Math.min(0.2, hz / rate);
      const spread = Math.pow(2, params.thick / 1200);
      const dt1 = dt * spread;
      const dt2 = dt / spread;
      const width = 0.42 - 0.12 * hard;

      // brighter when struck harder, and follows the keyboard part of the way
      const lift = touch * (hard - 0.7) * 3.2 + 0.4 * inputs.pitch + 0.7 * (s.env - 0.82);
      const cutoff = Math.min(19000, Math.max(hz * 1.6, params.bright * Math.pow(2, lift)));
      const g = Math.tan((Math.PI * cutoff) / rate);
      const damp = 1.5 - 1.3 * params.sing;
      const a1 = 1 / (1 + g * (g + damp));
      const a2 = g * a1;
      const a3 = g * a2;
      const push = 0.6 + params.drive * (1.5 + 4 * (1 - touch + touch * hard));
      const hollow = params.hollow;

      for (let j = 0; j < 4; j++) {
        s.p1 = wrap(s.p1 + dt1);
        s.p2 = wrap(s.p2 + dt2);
        s.p3 = wrap(s.p3 + dt);
        const saw1 = 2 * s.p1 - 1 - blep(s.p1, dt1);
        const saw2 = 2 * s.p2 - 1 - blep(s.p2, dt2);
        const pulse = (s.p3 < width ? 1 : -1) + blep(s.p3, dt) - blep(wrap(s.p3 - width), dt) - (2 * width - 1);
        const x = 0.5 * (saw1 + saw2) * (1 - 0.5 * hollow) + 0.7 * pulse * hollow;
        const v3 = x - s.ic2;
        const v1 = a1 * s.ic1 + a2 * v3;
        const v2 = s.ic2 + a2 * s.ic1 + a3 * v3;
        s.ic1 = 2 * v1 - s.ic1;
        s.ic2 = 2 * v2 - s.ic2;
        const y = soft(v2 * push);
        s.buf[s.w] = y;
        s.buf[s.w + 64] = y;
        s.w = s.w === 63 ? 0 : s.w + 1;
      }

      let sum = 0;
      for (let k = 0; k < 64; k++) sum += tables.fir.at(k) * s.buf[s.w + k];

      const loud = 1 - touch + touch * hard * Math.sqrt(hard);
      // drive adds level as well as grit; take most of the level back
      outputs.out = (sum * s.env * loud * 0.7) / Math.sqrt(Math.max(1, push * 0.7));
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.cantor",
  name: "Cantor",
  description: "A bright, singing solo lead",
  version: "1.0.0",
  voices: 8,
  modules: { lead: LeadVoice, mix: VoiceMix, echo: FeedbackDelayModule },
  settings: {
    keys: { voices: 1, glide: 0.045, bend: 2 },
    mix: { level: 0.8, spread: 0 },
    echo: { delayTime: 0.36, feedback: 0.3, wet: 0.18, tone: 4500 },
  },
  cables: ({ keys, lead, mix, echo, out }) => [
    [keys.pitch, lead.pitch],
    [keys.bend, lead.pitch],
    [keys.gate, lead.gate],
    [keys.velocity, lead.velocity],
    [keys.trig, lead.trig],
    [keys.mod, lead.mod],
    [lead.out, mix.in],
    [mix, echo],
    [echo, out],
  ],
  // Projects remember these: add new ones at the end, never rename or reorder.
  params: {
    bright: "lead.bright",
    sing: "lead.sing",
    touch: "lead.touch",
    drive: "lead.drive",
    thick: "lead.thick",
    pulse: "lead.hollow",
    attack: "lead.attack",
    release: "lead.release",
    vibratoDepth: "lead.vibDepth",
    vibratoRate: "lead.vibRate",
    vibratoDelay: "lead.vibDelay",
    glide: { param: "keys.glide", label: "Glide" },
    bendRange: { param: "keys.bend", label: "Bend range" },
    notes: { param: "keys.voices", label: "Voices (1 = solo)" },
    echoAmount: { param: "echo.wet", label: "Echo amount" },
    echoTime: { param: "echo.delayTime", label: "Echo time" },
    echoRepeats: { param: "echo.feedback", label: "Echo repeats" },
    echoTone: { param: "echo.tone", label: "Echo tone" },
    volume: { param: "mix.level", label: "Volume" },
  },
});
