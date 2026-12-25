import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

/**
 * The whole bass voice. A sine at the note gives the weight. A saw through a low-pass gives the upper
 * part; the filter starts high and falls fast, which is the bite. Both then go through a soft clipper.
 */
const Bass = defineModule({
  type: "round-bass",
  title: "Round Bass",
  params: {
    weight: param.number({ label: "Weight", default: 0.8, min: 0, max: 1 }),
    growl: param.number({ label: "Growl", default: 0.5, min: 0, max: 1 }),
    tone: param.number({ label: "Tone", default: 180, min: 60, max: 2000, unit: "Hz", scale: "log" }),
    bite: param.number({ label: "Bite", default: 0.6, min: 0, max: 1 }),
    biteTime: param.number({ label: "Bite length", default: 0.12, min: 0.02, max: 0.6, unit: "s", scale: "log" }),
    resonance: param.number({ label: "Resonance", default: 0.25, min: 0, max: 1 }),
    drive: param.number({ label: "Drive", default: 0.3, min: 0, max: 1 }),
    decay: param.number({ label: "Decay", default: 1.5, min: 0.05, max: 8, unit: "s", scale: "log" }),
    sustain: param.number({ label: "Sustain", default: 0.7, min: 0, max: 1 }),
    release: param.number({ label: "Release", default: 0.15, min: 0.03, max: 2, unit: "s", scale: "log" }),
    velocity: param.number({ label: "Velocity", default: 0.6, min: 0, max: 1 }),
    volume: param.number({ label: "Volume", default: -3, min: -36, max: 3, unit: "dB" }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    gate: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    vel: jack.controlIn({ voices: true }),
    mod: jack.controlIn(),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({
      ready: false,
      phase: 0,
      amp: 0,
      stage: 0,
      bite: 0,
      biteSmooth: 0,
      gateWas: 0,
      trigWas: 0,
      hit: 0,
      low: 0,
      band: 0,
      weight: 0,
      growl: 0,
      tone: 0,
      reso: 0,
      drive: 0,
      volume: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const gate = inputs.gate > 0.5 ? 1 : 0;
      const trig = inputs.trig > 0.5 ? 1 : 0;
      const gain = Math.pow(10, params.volume / 20);
      if (!s.ready) {
        s.ready = true;
        s.weight = params.weight;
        s.growl = params.growl;
        s.tone = params.tone;
        s.reso = params.resonance;
        s.drive = params.drive;
        s.volume = gain;
      }
      // knobs glide, so that a turn never steps
      const k = 1 / (0.005 * sampleRate);
      s.weight += (params.weight - s.weight) * k;
      s.growl += (params.growl - s.growl) * k;
      s.tone += (params.tone - s.tone) * k;
      s.reso += (params.resonance - s.reso) * k;
      s.drive += (params.drive - s.drive) * k;
      s.volume += (gain - s.volume) * k;

      if ((gate === 1 && s.gateWas === 0) || (trig === 1 && s.trigWas === 0)) {
        // from silence every note starts at the same point of the wave, so every attack sounds alike
        if (s.amp < 0.001) {
          s.phase = 0;
          s.low = 0;
          s.band = 0;
        }
        s.stage = 1;
        s.bite = 1;
        s.hit = inputs.vel;
      }
      s.gateWas = gate;
      s.trigWas = trig;

      if (gate === 0) {
        s.stage = 0;
        s.amp *= Math.exp(-4.6 / (params.release * sampleRate));
      } else if (s.stage === 1) {
        s.amp += 1 / (0.003 * sampleRate);
        if (s.amp >= 1) {
          s.amp = 1;
          s.stage = 2;
        }
      } else {
        s.amp = params.sustain + (s.amp - params.sustain) * Math.exp(-4.6 / (params.decay * sampleRate));
      }
      s.bite *= Math.exp(-4.6 / (params.biteTime * sampleRate));
      s.biteSmooth += (s.bite - s.biteSmooth) / (0.001 * sampleRate);

      if (gate === 0 && s.amp < 0.00001) {
        s.amp = 0;
        outputs.out = 0;
        return;
      }

      const f = Math.min(261.6255653005986 * Math.pow(2, inputs.pitch), 0.2 * sampleRate);
      const dt = f / sampleRate;

      const sine = Math.sin(6.283185307179586 * s.phase);
      // half a turn ahead, so the saw starts at zero and its fundamental adds to the sine
      let t = s.phase + 0.5;
      if (t >= 1) t -= 1;
      let saw = 2 * t - 1;
      if (t < dt) {
        const a = t / dt;
        saw -= a + a - a * a - 1;
      } else if (t > 1 - dt) {
        const a = (t - 1) / dt;
        saw -= a * a + a + a + 1;
      }
      s.phase += dt;
      if (s.phase >= 1) s.phase -= 1;

      const force = 1 - params.velocity * (1 - s.hit);
      const open = 6 * params.bite * (0.4 + 0.6 * force) * s.biteSmooth + 3 * inputs.mod;
      // higher notes get a somewhat higher cutoff, and it never closes onto the note itself
      let cutoff = Math.max(s.tone * Math.pow(f / 41.2, 0.35), 2 * f) * Math.pow(2, open);
      cutoff = Math.min(cutoff, 9000, 0.4 * sampleRate);

      const g = Math.tan((3.141592653589793 * cutoff) / sampleRate);
      const damp = 1.6 - 1.35 * s.reso;
      const high = (saw - (damp + g) * s.band - s.low) / (1 + damp * g + g * g);
      const band = g * high + s.band;
      const low = g * band + s.low;
      s.band = g * high + band;
      s.low = g * band + low;

      // the bite also lifts the saw for a moment, so it is heard even with Growl low
      const edge = 0.8 * s.growl + 0.9 * params.bite * force * s.biteSmooth;
      const mix = 0.75 * s.weight * sine + edge * low;
      const push = 0.6 + 5 * s.drive * s.drive;
      const shaped = Math.tanh(push * mix) / Math.tanh(0.5 + 0.5 * push);
      outputs.out = 0.7 * s.volume * s.amp * force * shaped;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.roundbass",
  name: "Round Bass",
  description: "A deep, round mono bass with a bite at the start of each note.",
  voices: 1,
  modules: { bass: Bass, mix: VoiceMix },
  cables: ({ keys, bass, mix, out }) => [
    [keys.pitch, bass.pitch],
    [keys.bend, bass.pitch],
    [keys.gate, bass.gate],
    [keys.trig, bass.trig],
    [keys.velocity, bass.vel],
    [keys.mod, bass.mod],
    [bass.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  params: {
    weight: "bass.weight",
    growl: "bass.growl",
    tone: "bass.tone",
    bite: "bass.bite",
    biteTime: "bass.biteTime",
    resonance: "bass.resonance",
    drive: "bass.drive",
    decay: "bass.decay",
    sustain: "bass.sustain",
    release: "bass.release",
    glide: { param: "keys.glide", label: "Glide" },
    velocity: "bass.velocity",
    volume: "bass.volume",
  },
});
