// A solo lead: two oscillators into a touch-sensitive filter and drive, delayed vibrato, and an echo.
import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { FeedbackDelayModule } from "@audiorective/effects/modules";
import { definePlugin } from "@audiorective/plugin";
import { Env } from "@audiorective/synth";
import { VcoModule } from "@audiorective/synth/modules";

/** Vibrato that comes in after a note has been held, per voice. `out` is in octaves; the mod wheel adds to it at once. */
const Vibrato = defineModule({
  type: "lead-vibrato",
  title: "Vibrato",
  params: {
    rate: param.number({ label: "Vibrato rate", default: 5.6, min: 3, max: 9, unit: "Hz" }),
    depth: param.number({ label: "Vibrato depth", default: 14, min: 0, max: 60, unit: "cent" }),
    delay: param.number({ label: "Vibrato delay", default: 0.35, min: 0, max: 2, unit: "s" }),
  },
  jacks: {
    gate: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    wheel: jack.controlIn(),
    out: jack.controlOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({ phase: 0, held: 0, last: 0, amount: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      if (inputs.trig > 0.5 && s.last <= 0.5) s.held = 0;
      s.last = inputs.trig;
      if (inputs.gate > 0.5) s.held += 1 / sampleRate;
      // fades in over 0.4 s once the delay has passed; a new note starts plain again
      let onset = (s.held - params.delay) / 0.4;
      onset = onset < 0 ? 0 : onset > 1 ? 1 : onset;
      const cents = params.depth * onset + 50 * inputs.wheel;
      s.amount += (cents - s.amount) * (1 - Math.exp(-1 / (0.02 * sampleRate)));
      s.phase += params.rate / sampleRate;
      if (s.phase >= 1) s.phase -= 1;
      outputs.out = (Math.sin(6.283185307179586 * s.phase) * s.amount) / 1200;
    },
  }),
});

/** The voice's filter, drive and amplifier. How hard the key is struck opens the filter, pushes the drive and raises the level. */
const Tone = defineModule({
  type: "lead-tone",
  title: "Tone",
  params: {
    bright: param.number({ label: "Brightness", default: 3600, min: 300, max: 12000, unit: "Hz", scale: "log" }),
    sing: param.number({ label: "Sing", default: 0.4, min: 0, max: 1 }),
    bite: param.number({ label: "Bite", default: 0.45, min: 0, max: 1 }),
    drive: param.number({ label: "Drive", default: 0.3, min: 0, max: 1 }),
    touch: param.number({ label: "Touch", default: 0.7, min: 0, max: 1 }),
    volume: param.number({ label: "Volume", default: 0.75, min: 0, max: 1 }),
  },
  jacks: {
    in: jack.audioIn({ voices: true }),
    second: jack.audioIn({ voices: true }),
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    velocity: jack.controlIn({ voices: true }),
    env: jack.controlIn({ voices: true }),
    pluck: jack.controlIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
function logCosh(x) { const a = Math.abs(x); return a + Math.log(1 + Math.exp(-2 * a)) - 0.6931471805599453; }
`,
    state: () => ({ vel: 0, ic1: 0, ic2: 0, x: 0, f: 0, dcIn: 0, dcOut: 0, p1: 0, p2: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const env = inputs.env;
      // a note from silence takes its velocity at once; a note over a sounding one glides to it, so it does not click
      if (env < 0.001) s.vel = inputs.velocity;
      else s.vel += (inputs.velocity - s.vel) * (1 - Math.exp(-1 / (0.008 * sampleRate)));
      // 0 at a firm stroke (velocity 0.75), scaled by how much Touch there is
      const hit = (s.vel - 0.75) * params.touch;

      // the filter follows the keyboard, so the top of the range stays as bright as the middle
      let cutoff = params.bright * Math.pow(2, inputs.pitch * 0.6 + hit * 3.5 + inputs.pluck * params.bite * 2.5);
      const top = Math.min(18000, sampleRate * 0.45);
      cutoff = cutoff > top ? top : cutoff < 80 ? 80 : cutoff;
      const g = Math.tan((3.141592653589793 * cutoff) / sampleRate);
      const k = 1.5 - 1.3 * params.sing;
      const a1 = 1 / (1 + g * (g + k));
      const mix = 0.6 * inputs.in + 0.4 * inputs.second;
      const v3 = mix - s.ic2;
      const v1 = a1 * s.ic1 + g * a1 * v3;
      const v2 = s.ic2 + g * v1;
      s.ic1 = 2 * v1 - s.ic1;
      s.ic2 = 2 * v2 - s.ic2;
      // low-pass, with a little of the resonant band added for a vocal edge
      const filtered = v2 + 0.35 * params.sing * v1;

      // soft clipping, anti-aliased by averaging the curve between two samples; the offset adds even harmonics
      let amount = 0.6 + 4 * params.drive * (1 + hit);
      amount = amount < 0.3 ? 0.3 : amount;
      const x = filtered * amount + 0.2;
      const f = logCosh(x);
      const dx = x - s.x;
      const shaped = Math.abs(dx) > 0.00001 ? (f - s.f) / dx : Math.tanh(0.5 * (x + s.x));
      s.x = x;
      s.f = f;
      const clean = shaped - s.dcIn + 0.999 * s.dcOut;
      s.dcIn = shaped;
      s.dcOut = clean;

      // more drive is more colour, not much more level
      const makeup = 1 / Math.tanh(0.45 * amount + 0.25);
      const loud = Math.pow(10, (hit * 22) / 20);
      // a fixed resonance near 2.8 kHz, like a singer's: it stays put while the notes move, and lifts the low ones out of a band
      const pg = Math.tan((3.141592653589793 * 2800) / sampleRate);
      const pk = 0.5;
      const pa = 1 / (1 + pg * (pg + pk));
      const p1 = pa * s.p1 + pg * pa * (clean - s.p2);
      const p2 = s.p2 + pg * p1;
      s.p1 = 2 * p1 - s.p1;
      s.p2 = 2 * p2 - s.p2;
      const voiced = clean + (0.2 + 0.8 * params.sing) * pk * p1;

      outputs.out = 0.34 * params.volume * makeup * loud * env * voiced;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.cantor-lead",
  name: "Cantor Lead",
  description: "A bright, singing solo lead that answers to touch.",
  voices: 6,
  modules: {
    vibrato: Vibrato,
    saw: VcoModule,
    pulse: VcoModule,
    amp: Env,
    pluck: Env,
    tone: Tone,
    mix: VoiceMix,
    echo: FeedbackDelayModule,
  },
  settings: {
    keys: { voices: 1, glide: 0.04, bend: 2 },
    saw: { wave: "saw", fine: -5 },
    pulse: { wave: "pulse", fine: 6, pulseWidth: 0.32 },
    amp: { attack: 0.008, decay: 0.4, sustain: 0.85, release: 0.25 },
    pluck: { attack: 0.002, decay: 0.45, sustain: 0.15, release: 0.25 },
    mix: { spread: 0 },
    echo: { delayTime: 0.34, feedback: 0.3, tone: 3500, wet: 0.18 },
  },
  cables: ({ keys, vibrato, saw, pulse, amp, pluck, tone, mix, echo, out }) => [
    [keys.gate, vibrato.gate],
    [keys.trig, vibrato.trig],
    [keys.mod, vibrato.wheel],
    [keys.pitch, saw.pitch],
    [keys.bend, saw.pitch],
    [vibrato.out, saw.pitch],
    [keys.pitch, pulse.pitch],
    [keys.bend, pulse.pitch],
    [vibrato.out, pulse.pitch],
    [keys.gate, amp.gate],
    [keys.trig, amp.retrig],
    [keys.gate, pluck.gate],
    [keys.trig, pluck.retrig],
    [saw.out, tone.in],
    [pulse.out, tone.second],
    [keys.pitch, tone.pitch],
    [keys.velocity, tone.velocity],
    [amp.env, tone.env],
    [pluck.env, tone.pluck],
    [tone.out, mix.in],
    [mix.left, echo.left],
    [mix.right, echo.right],
    [echo.outLeft, out.left],
    [echo.outRight, out.right],
  ],
  // add new knobs at the end; never rename or reorder after a release
  params: {
    bright: "tone.bright",
    touch: "tone.touch",
    sing: "tone.sing",
    bite: "tone.bite",
    drive: "tone.drive",
    vibDepth: "vibrato.depth",
    vibRate: "vibrato.rate",
    vibDelay: "vibrato.delay",
    glide: "keys.glide",
    attack: "amp.attack",
    release: "amp.release",
    detune: { param: "pulse.fine", label: "Detune" },
    pulseWidth: "pulse.pulseWidth",
    echo: { param: "echo.wet", label: "Echo level" },
    echoTime: { param: "echo.delayTime", label: "Echo time" },
    echoRepeats: { param: "echo.feedback", label: "Echo repeats" },
    voices: { param: "keys.voices", label: "Voices" },
    bendRange: { param: "keys.bend", label: "Bend range" },
    volume: "tone.volume",
  },
});
