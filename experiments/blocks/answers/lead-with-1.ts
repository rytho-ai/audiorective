// A solo lead: bright, singing, and it answers to how hard you play. Made for C3 to C7.
import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { FeedbackDelayModule, FilterModule } from "@audiorective/effects/modules";
import { definePlugin } from "@audiorective/plugin";
import { VcoModule } from "@audiorective/synth/modules";

/** Everything the player's hands do to a note: its pitch with vibrato, how loud it is and how far the filter opens. */
const Touch = defineModule({
  type: "lead-touch",
  title: "Touch",
  params: {
    sense: param.number({ label: "Touch", default: 0.75, min: 0, max: 1 }),
    bite: param.number({ label: "Bite", default: 1.4, min: 0, max: 4, unit: "oct" }),
    attack: param.number({ label: "Attack", default: 0.006, min: 0.001, max: 1, unit: "s", scale: "log" }),
    release: param.number({ label: "Release", default: 0.22, min: 0.02, max: 3, unit: "s", scale: "log" }),
    vibrato: param.number({ label: "Vibrato", default: 18, min: 0, max: 60, unit: "cent" }),
    speed: param.number({ label: "Vibrato speed", default: 5.4, min: 3, max: 8, unit: "Hz" }),
    delay: param.number({ label: "Vibrato delay", default: 0.3, min: 0, max: 1.5, unit: "s" }),
    detune: param.number({ label: "Detune", default: 9, min: 0, max: 40, unit: "cent" }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    gate: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    mod: jack.controlIn({ voices: true }),
    pitchLow: jack.controlOut({ voices: true }),
    pitchHigh: jack.controlOut({ voices: true }),
    cutoff: jack.controlOut({ voices: true }),
    amp: jack.controlOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({ env: 0, rising: 0, lastTrig: 0, lastGate: 0, vel: 0, age: 0, fade: 0, phase: 0, bite: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const gate = inputs.gate > 0.5 ? 1 : 0;
      const hit = (inputs.trig > 0.5 && s.lastTrig <= 0.5) || (gate === 1 && s.lastGate === 0);
      s.lastTrig = inputs.trig;
      s.lastGate = gate;

      if (hit) {
        if (s.env < 0.001) s.vel = inputs.velocity;
        s.rising = 1;
        s.age = 0;
        s.bite = 1;
      }
      // a new note over a sounding one changes strength without a click
      if (gate === 1) s.vel += (inputs.velocity - s.vel) / (0.004 * sampleRate);

      // a soft touch also speaks more gently
      const attack = params.attack * (1 + 3 * params.sense * (1 - s.vel));
      if (gate === 0) {
        s.rising = 0;
        s.env -= (s.env * 4.6) / (params.release * sampleRate);
      } else if (s.rising === 1) {
        s.env += 1 / (attack * sampleRate);
        if (s.env >= 1) {
          s.env = 1;
          s.rising = 0;
        }
      } else {
        s.env += (0.82 - s.env) / (0.25 * sampleRate);
      }

      s.age += 1 / sampleRate;
      const want = s.age > params.delay ? 1 : 0;
      s.fade += (want - s.fade) / ((want === 1 ? 0.25 : 0.03) * sampleRate);
      s.phase += params.speed / sampleRate;
      if (s.phase >= 1) s.phase -= 1;
      // the mod wheel adds vibrato at once, up to 50 cents more
      const cents = params.vibrato * s.fade + 50 * inputs.mod;
      const pitch = inputs.pitch + (Math.sin(6.283185307179586 * s.phase) * cents) / 1200;
      outputs.pitchLow = pitch - params.detune / 2400;
      outputs.pitchHigh = pitch + params.detune / 2400;

      s.bite -= s.bite / (0.12 * sampleRate);
      // octaves above the Brightness knob: up with the key, with a harder touch and for a moment at the start of a note
      outputs.cutoff = 0.65 * inputs.pitch + 3 * params.sense * (s.vel - 0.7) + params.bite * s.bite * (0.3 + 0.7 * s.vel);

      const loud = 1 - params.sense + params.sense * Math.pow(s.vel, 1.6);
      outputs.amp = s.env * loud;
    },
  }),
});

/** Warm overdrive that sings more the harder the note is played, then the note's loudness. */
const Drive = defineModule({
  type: "lead-drive",
  title: "Drive",
  params: {
    drive: param.number({ label: "Drive", default: 0.35, min: 0, max: 1 }),
    volume: param.number({ label: "Volume", default: 0.7, min: 0, max: 1 }),
  },
  jacks: {
    in: jack.audioIn({ voices: true }),
    amp: jack.controlIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    // the antiderivative of tanh: taking its slope between two samples keeps the clipping from aliasing
    prelude: `
function logCosh(x) { const a = Math.abs(x); return a + Math.log(1 + Math.exp(-2 * a)) - 0.6931471805599453; }
`,
    state: () => ({ x: 0, dc: 0, y: 0, drive: -1, volume: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      if (s.drive < 0) {
        s.drive = params.drive;
        s.volume = params.volume;
      }
      s.drive += (params.drive - s.drive) / (0.01 * sampleRate);
      s.volume += (params.volume - s.volume) / (0.01 * sampleRate);
      const gain = 0.4 + 5 * s.drive * (0.35 + 0.65 * inputs.amp);
      const x = inputs.in * gain;
      const step = x - s.x;
      const clipped = Math.abs(step) > 0.00001 ? (logCosh(x) - logCosh(s.x)) / step : Math.tanh(0.5 * (x + s.x));
      s.x = x;
      // block DC
      const y = clipped - s.dc + (1 - 125 / sampleRate) * s.y;
      s.dc = clipped;
      s.y = y;
      // keep the loudness about even across the Drive knob
      const level = 0.5 / Math.tanh(0.4 + 3 * s.drive);
      outputs.out = y * level * inputs.amp * s.volume;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.cantor-lead",
  name: "Cantor Lead",
  description: "A bright, singing solo lead that answers to touch.",
  voices: 8,
  modules: { touch: Touch, osc1: VcoModule, osc2: VcoModule, filter: FilterModule, drive: Drive, mix: VoiceMix, echo: FeedbackDelayModule },
  settings: {
    keys: { voices: 1, glide: 0.04, bend: 2 },
    osc1: { wave: "saw", level: 0.6 },
    osc2: { wave: "pulse", pulseWidth: 0.3, level: 0.45 },
    filter: { frequency: 3200, resonance: 4, amount: 1 },
    echo: { delayTime: 0.36, feedback: 0.3, tone: 3500, wet: 0.18 },
  },
  cables: ({ keys, touch, osc1, osc2, filter, drive, mix, echo, out }) => [
    [keys.pitch, touch.pitch],
    [keys.bend, touch.pitch],
    [keys.gate, touch.gate],
    [keys.velocity, touch.velocity],
    [keys.trig, touch.trig],
    [keys.mod, touch.mod],
    [touch.pitchLow, osc1.pitch],
    [touch.pitchHigh, osc2.pitch],
    [osc1.out, filter.in],
    [osc2.out, filter.in],
    [touch.cutoff, filter.cutoff],
    [filter.out, drive.in],
    [touch.amp, drive.amp],
    [drive.out, mix.in],
    [mix.left, echo.left],
    [mix.right, echo.right],
    [echo.outLeft, out.left],
    [echo.outRight, out.right],
  ],
  params: {
    brightness: { param: "filter.frequency", label: "Brightness" },
    resonance: "filter.resonance",
    touch: "touch.sense",
    bite: "touch.bite",
    drive: "drive.drive",
    attack: "touch.attack",
    release: "touch.release",
    glide: { param: "keys.glide", label: "Glide" },
    vibrato: "touch.vibrato",
    vibratoSpeed: "touch.speed",
    vibratoDelay: "touch.delay",
    wave2: { param: "osc2.wave", label: "Second wave" },
    wave2Level: { param: "osc2.level", label: "Second level" },
    pulseWidth: "osc2.pulseWidth",
    detune: "touch.detune",
    echo: { param: "echo.wet", label: "Echo" },
    echoTime: { param: "echo.delayTime", label: "Echo time" },
    echoRepeats: { param: "echo.feedback", label: "Echo repeats" },
    bendRange: { param: "keys.bend", label: "Bend range" },
    voices: { param: "keys.voices", label: "Voices" },
    volume: "drive.volume",
  },
});
