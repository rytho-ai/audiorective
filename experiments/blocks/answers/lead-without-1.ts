import { VoiceMix, defineModule, dsp, jack } from "@audiorective/core";
import { FeedbackDelayModule } from "@audiorective/effects/modules";
import { definePlugin } from "@audiorective/plugin";

// One voice of the lead: two saws and a pulse, saturation and a resonant low-pass, all at 4x the
// sample rate, with its own envelope and vibrato.
const LeadVoice = defineModule({
  type: "solo-lead-voice",
  title: "Lead voice",
  params: {
    bright: { kind: "number", default: 4200, min: 500, max: 9000, scale: "log", unit: "Hz", label: "Brightness", smoothing: 0.02 },
    presence: { kind: "number", default: 0.45, min: 0, max: 1, label: "Presence", smoothing: 0.02 },
    sing: { kind: "number", default: 0.45, min: 0, max: 1, label: "Sing (resonance)", smoothing: 0.02 },
    touch: { kind: "number", default: 0.7, min: 0, max: 1, label: "Touch sensitivity" },
    drive: { kind: "number", default: 0.35, min: 0, max: 1, label: "Drive", smoothing: 0.02 },
    thick: { kind: "number", default: 8, min: 0, max: 30, unit: "cents", label: "Detune", smoothing: 0.02 },
    pulse: { kind: "number", default: 0.35, min: 0, max: 1, label: "Pulse blend", smoothing: 0.02 },
    attack: { kind: "number", default: 0.006, min: 0.001, max: 0.5, scale: "log", unit: "s", label: "Attack" },
    release: { kind: "number", default: 0.18, min: 0.02, max: 2, scale: "log", unit: "s", label: "Release" },
    vibrato: { kind: "number", default: 14, min: 0, max: 60, unit: "cents", label: "Auto vibrato", smoothing: 0.02 },
    wheel: { kind: "number", default: 45, min: 0, max: 100, unit: "cents", label: "Wheel vibrato" },
    rate: { kind: "number", default: 5.5, min: 3, max: 8, unit: "Hz", label: "Vibrato speed" },
    delay: { kind: "number", default: 0.3, min: 0, max: 1.5, unit: "s", label: "Vibrato delay" },
    level: { kind: "number", default: -10, min: -36, max: 0, unit: "dB", label: "Volume", smoothing: 0.02 },
  },
  jacks: {
    pitch: jack.controlIn({ voices: true, kind: "pitch" }),
    gate: jack.controlIn({ voices: true, kind: "gate" }),
    velocity: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true, kind: "gate" }),
    mod: jack.controlIn(),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({
      a: 0.13,
      b: 0.57,
      c: 0,
      lfo: 0,
      env: 0,
      rising: 0,
      was: 0,
      struck: 0,
      accent: 0,
      vel: 0.7,
      held: 0,
      wheel: 0,
      s1: 0,
      s2: 0,
      line: new Float32Array(96),
      at: 0,
      low: 0,
      u: 0,
      f: 0,
      dcx: 0,
      dcy: 0,
    }),
    prelude: `
      // A 96-tap low-pass (windowed sinc, about 22 kHz at 4 x 48 kHz), for going from 4x to 1x.
      const TAPS = Array.from({ length: 96 }, (_, i) => {
        const t = i - 47.5;
        const w = 0.35875 - 0.48829 * Math.cos((2 * Math.PI * i) / 95) + 0.14128 * Math.cos((4 * Math.PI * i) / 95) - 0.01168 * Math.cos((6 * Math.PI * i) / 95);
        return (Math.sin(2 * Math.PI * 0.115 * t) / (Math.PI * t)) * w;
      });
      // Rounds off a step of a naive wave (polyBLEP).
      function blep(t, dt) {
        if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
        if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
        return 0;
      }
    `,
    sample(io) {
      const s = io.state;
      const p = io.params;
      const sr = io.sampleRate;
      const os = sr * 4;

      const gate = io.inputs.gate > 0.5 ? 1 : 0;
      const trig = io.inputs.trig > 0.5 ? 1 : 0;
      if (gate === 1 && (s.was === 0 || (trig === 1 && s.struck === 0))) {
        // A detached note starts its vibrato afresh; a slurred one keeps singing.
        if (s.was === 0) s.held = 0;
        if (s.env < 0.001) s.vel = io.inputs.velocity;
        s.rising = 1;
        s.accent = 1;
      }
      s.was = gate;
      s.struck = trig;

      if (gate === 1) {
        s.vel += (io.inputs.velocity - s.vel) * (1 - Math.exp(-1 / (0.004 * sr)));
        s.held += 1 / sr;
        if (s.rising === 1) {
          s.env += 1 / (p.attack * sr);
          if (s.env >= 1) {
            s.env = 1;
            s.rising = 0;
          }
        }
      } else {
        s.rising = 0;
        s.env *= Math.exp(-4.6 / (p.release * sr));
        if (s.env < 0.00001) s.env = 0;
      }
      s.accent *= Math.exp(-1 / (0.09 * sr));
      s.wheel += (io.inputs.mod - s.wheel) * (1 - Math.exp(-1 / (0.02 * sr)));

      // A silent voice costs nothing.
      if (s.env === 0 && gate === 0) {
        io.outputs.out = 0;
        return;
      }

      // Vibrato comes in after the delay, over a third of a second. The wheel brings it at once.
      s.lfo += p.rate / sr;
      s.lfo -= Math.floor(s.lfo);
      const bloom = Math.min(1, Math.max(0, (s.held - p.delay) / 0.35));
      const cents = Math.sin(2 * Math.PI * s.lfo) * (p.vibrato * bloom + p.wheel * s.wheel);

      const hz = Math.min(8000, 261.6255653 * Math.pow(2, io.inputs.pitch + cents / 1200));
      const spread = Math.pow(2, p.thick / 1200);
      const da = (hz * spread) / os;
      const db = hz / spread / os;
      const dc = hz / os;

      // How hard: -1 is the softest, 0 a medium-hard 0.75, 0.33 the hardest.
      const hard = (s.vel - 0.75) * 1.333;
      // The filter follows the keyboard, opens with a hard strike and flares at the start of a note.
      const octaves = 0.6 * io.inputs.pitch + p.touch * (2.2 * hard + 1.1 * s.accent * s.vel) - 0.5 * (1 - s.env);
      const cut = Math.min(17000, Math.max(hz * 1.5, p.bright * Math.pow(2, octaves)));
      const g = Math.tan((Math.PI * Math.min(cut, sr * 0.42)) / os);
      const k = 1.5 - 1.3 * p.sing;
      const a1 = 1 / (1 + g * (g + k));
      const a2 = g * a1;
      const a3 = g * a2;

      const push = Math.max(0.15, (0.5 + 2.5 * p.drive * p.drive + 1.2 * p.drive) * Math.pow(2, p.touch * 1.2 * hard));

      let out = 0;
      for (let i = 0; i < 4; i++) {
        s.a += da;
        if (s.a >= 1) s.a -= 1;
        s.b += db;
        if (s.b >= 1) s.b -= 1;
        s.c += dc;
        if (s.c >= 1) s.c -= 1;
        const sawA = 2 * s.a - 1 - blep(s.a, da);
        const sawB = 2 * s.b - 1 - blep(s.b, db);
        let half = s.c + 0.62;
        if (half >= 1) half -= 1;
        // Pulse of width 0.38, without its DC.
        const sq = (s.c < 0.38 ? 1 : -1) + blep(s.c, dc) - blep(half, dc) + 0.24;
        const osc = 0.5 * (sawA + sawB) * (1 - 0.5 * p.pulse) + 0.7 * sq * p.pulse;

        // Saturation, averaged between samples (antiderivative anti-aliasing) to keep the top notes clean.
        const u = osc * push;
        const f = Math.log(Math.cosh(u));
        const du = u - s.u;
        const x = Math.abs(du) > 0.0001 ? (f - s.f) / du : Math.tanh(0.5 * (u + s.u));
        s.u = u;
        s.f = f;
        const v3 = x - s.s2;
        const v1 = a1 * s.s1 + a2 * v3;
        const v2 = s.s2 + a2 * s.s1 + a3 * v3;
        s.s1 = 2 * v1 - s.s1;
        s.s2 = 2 * v2 - s.s2;

        // The last 96 samples, for the low-pass on the way back down.
        s.at = s.at === 0 ? 95 : s.at - 1;
        s.line[s.at] = v2;
      }
      for (let j = 0; j < 96; j++) out += TAPS[j] * s.line[(s.at + j) % 96];

      // Presence: lifts everything above about 1.8 kHz, for the edge that carries over a band.
      s.low += (out - s.low) * (1 - Math.exp((-2 * Math.PI * 1800) / sr));
      out += 2.5 * p.presence * (out - s.low);

      // Block DC from the saturation.
      s.dcy = out - s.dcx + s.dcy * (1 - 60 / sr);
      s.dcx = out;

      // Louder with force; more drive would otherwise also be much louder.
      const loud = Math.pow(10, (p.level - 6 + p.touch * 15 * hard) / 20);
      const even = 1.15 / (0.45 + Math.tanh(push));
      // Resonance and presence past their middle add peaks; take some of that back.
      const tame = 1 / (1 + 0.6 * Math.max(0, p.sing - 0.45) + 0.8 * Math.max(0, p.presence - 0.45));
      io.outputs.out = s.dcy * s.env * loud * even * tame;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.sololead",
  name: "Solo Lead",
  description: "A bright, singing lead that answers to how hard you play.",
  version: "1.0.0",
  voices: 8,
  modules: { voice: LeadVoice, mix: VoiceMix, echo: FeedbackDelayModule },
  settings: {
    keys: { voices: 1, glide: 0.045, bend: 2 },
    mix: { spread: 0, level: 1 },
    echo: { delayTime: 0.36, feedback: 0.3, wet: 0.18, tone: 4000 },
  },
  cables: ({ keys, voice, mix, echo, out }) => [
    [keys.pitch, voice.pitch],
    [keys.bend, voice.pitch],
    [keys.gate, voice.gate],
    [keys.velocity, voice.velocity],
    [keys.trig, voice.trig],
    [keys.mod, voice.mod],
    [voice.out, mix.in],
    [mix, echo],
    [echo, out],
  ],
  params: {
    brightness: "voice.bright",
    presence: "voice.presence",
    sing: "voice.sing",
    touch: "voice.touch",
    drive: "voice.drive",
    detune: "voice.thick",
    pulse: "voice.pulse",
    attack: "voice.attack",
    release: "voice.release",
    glide: { param: "keys.glide", label: "Glide" },
    vibrato: "voice.vibrato",
    wheelVibrato: "voice.wheel",
    vibratoSpeed: "voice.rate",
    vibratoDelay: "voice.delay",
    echo: { param: "echo.wet", label: "Echo amount" },
    echoTime: { param: "echo.delayTime", label: "Echo time" },
    echoRepeats: { param: "echo.feedback", label: "Echo repeats" },
    echoTone: { param: "echo.tone", label: "Echo tone" },
    notes: { param: "keys.voices", label: "Voices (1 = solo)" },
    bendRange: { param: "keys.bend", label: "Bend range" },
    volume: "voice.level",
  },
});
