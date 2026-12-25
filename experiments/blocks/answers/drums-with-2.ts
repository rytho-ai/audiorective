import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

// Each drum runs in every voice and answers only to its own key. Its tail lives in
// its own state, so a voice taken over by another drum keeps this one ringing.

const hitJacks = {
  pitch: jack.controlIn({ voices: true }),
  trig: jack.controlIn({ voices: true }),
  velocity: jack.controlIn({ voices: true }),
  out: jack.audioOut({ voices: true }),
};

const knob = (label: string, def: number, min: number, max: number, unit?: string) => param.number({ label, default: def, min, max, unit });
const timeKnob = (label: string, def: number, min: number, max: number) => param.number({ label, default: def, min, max, unit: "s", scale: "log" });

const Kick = defineModule({
  type: "kit-kick",
  title: "Kick",
  params: {
    level: knob("Kick level", 0.8, 0, 1),
    tune: param.number({ label: "Kick tune", default: 50, min: 30, max: 100, unit: "Hz", scale: "log" }),
    decay: timeKnob("Kick decay", 0.5, 0.08, 2),
    punch: knob("Kick punch", 0.5, 0, 1),
    click: knob("Kick click", 0.3, 0, 1),
  },
  jacks: hitJacks,
  dsp: dsp({
    state: () => ({ prev: 0, on: 0, phase: 0, amp: 0, sweep: 0, snap: 0, vel: 0, last: 0, fade: 0, seed: 12345 }),
    sample({ inputs, outputs, params, state, sampleRate }) {
      const trig = inputs.trig > 0.5 ? 1 : 0;
      if (trig === 1 && state.prev === 0 && Math.round(60 + 12 * inputs.pitch) === 36) {
        state.on = 1;
        state.phase = 0;
        state.amp = 1;
        state.sweep = 1;
        state.snap = 1;
        state.vel = 0.15 + 0.85 * inputs.velocity * inputs.velocity;
        state.fade = state.last; // carries a cut-off tail down, so a retrigger does not tick
      }
      state.prev = trig;
      let y = 0;
      if (state.on === 1) {
        const freq = params.tune * (1 + 7 * params.punch * state.sweep);
        state.phase += freq / sampleRate;
        state.phase -= Math.floor(state.phase);
        state.seed = (state.seed * 16807) % 2147483647;
        const noise = state.seed / 1073741824 - 1;
        const body = Math.sin(2 * Math.PI * state.phase) * state.amp;
        y = (body * 0.9 + noise * state.snap * params.click * 0.5) * state.vel * params.level;
        state.amp *= Math.exp(-6.9 / (params.decay * sampleRate));
        state.sweep *= Math.exp(-1 / (0.025 * sampleRate));
        state.snap *= Math.exp(-1 / (0.002 * sampleRate));
        if (state.amp < 0.0001) state.on = 0;
      }
      state.fade *= Math.exp(-1 / (0.002 * sampleRate));
      if (Math.abs(state.fade) < 0.000001) state.fade = 0;
      state.last = y + state.fade;
      outputs.out = state.last;
    },
  }),
});

const Snare = defineModule({
  type: "kit-snare",
  title: "Snare",
  params: {
    level: knob("Snare level", 0.7, 0, 1),
    tune: param.number({ label: "Snare tune", default: 185, min: 120, max: 320, unit: "Hz", scale: "log" }),
    decay: timeKnob("Snare decay", 0.22, 0.05, 1),
    snappy: knob("Snare snappy", 0.6, 0, 1),
    tone: param.number({ label: "Snare tone", default: 1800, min: 500, max: 6000, unit: "Hz", scale: "log" }),
  },
  jacks: hitJacks,
  dsp: dsp({
    state: () => ({ prev: 0, on: 0, p1: 0, p2: 0, body: 0, wires: 0, vel: 0, low: 0, low2: 0, last: 0, fade: 0, seed: 54321 }),
    sample({ inputs, outputs, params, state, sampleRate }) {
      const trig = inputs.trig > 0.5 ? 1 : 0;
      if (trig === 1 && state.prev === 0 && Math.round(60 + 12 * inputs.pitch) === 38) {
        state.on = 1;
        state.p1 = 0;
        state.p2 = 0;
        state.body = 1;
        state.wires = 1;
        state.vel = 0.15 + 0.85 * inputs.velocity * inputs.velocity;
        state.fade = state.last;
      }
      state.prev = trig;
      let y = 0;
      if (state.on === 1) {
        state.p1 += params.tune / sampleRate;
        state.p2 += (params.tune * 1.78) / sampleRate;
        state.p1 -= Math.floor(state.p1);
        state.p2 -= Math.floor(state.p2);
        const shell = (Math.sin(2 * Math.PI * state.p1) + 0.6 * Math.sin(2 * Math.PI * state.p2)) * state.body;
        state.seed = (state.seed * 16807) % 2147483647;
        const noise = state.seed / 1073741824 - 1;
        // noise between a high-pass at "tone" and a fixed low-pass
        state.low += (1 - Math.exp((-2 * Math.PI * params.tone) / sampleRate)) * (noise - state.low);
        state.low2 += (1 - Math.exp((-2 * Math.PI * 9000) / sampleRate)) * (noise - state.low - state.low2);
        const wires = state.low2 * state.wires;
        y = (shell * 0.65 * (1 - 0.6 * params.snappy) + wires * 1.4 * params.snappy) * state.vel * params.level;
        state.body *= Math.exp(-6.9 / (params.decay * 0.6 * sampleRate));
        state.wires *= Math.exp(-6.9 / (params.decay * sampleRate));
        if (state.wires < 0.0001) {
          state.on = 0;
          state.low = 0;
          state.low2 = 0;
        }
      }
      state.fade *= Math.exp(-1 / (0.002 * sampleRate));
      if (Math.abs(state.fade) < 0.000001) state.fade = 0;
      state.last = y + state.fade;
      outputs.out = state.last;
    },
  }),
});

const Hat = defineModule({
  type: "kit-hat",
  title: "Closed hi-hat",
  params: {
    level: knob("Hat level", 0.5, 0, 1),
    tune: knob("Hat tune", 1, 0.6, 1.8),
    decay: timeKnob("Hat decay", 0.08, 0.02, 0.4),
    tone: param.number({ label: "Hat tone", default: 7000, min: 3000, max: 11000, unit: "Hz", scale: "log" }),
    noise: knob("Hat noise", 0.35, 0, 1),
  },
  jacks: hitJacks,
  dsp: dsp({
    state: () => ({ prev: 0, on: 0, ph: new Float32Array(6), amp: 0, vel: 0, a: 0, b: 0, last: 0, fade: 0, seed: 999 }),
    prelude: "const HAT_HZ = [205.3, 304.4, 369.6, 522.7, 540, 800];",
    sample({ inputs, outputs, params, state, sampleRate }) {
      const trig = inputs.trig > 0.5 ? 1 : 0;
      if (trig === 1 && state.prev === 0 && Math.round(60 + 12 * inputs.pitch) === 42) {
        state.on = 1;
        state.amp = 1;
        state.vel = 0.15 + 0.85 * inputs.velocity * inputs.velocity;
        state.fade = state.last;
      }
      state.prev = trig;
      let y = 0;
      if (state.on === 1) {
        // six square waves out of tune with each other make the metal
        let metal = 0;
        for (let i = 0; i < 6; i++) {
          // @ts-expect-error HAT_HZ comes from the prelude
          state.ph[i] += (HAT_HZ[i] * params.tune) / sampleRate;
          state.ph[i] -= Math.floor(state.ph[i]);
          metal += state.ph[i] < 0.5 ? 1 : -1;
        }
        state.seed = (state.seed * 16807) % 2147483647;
        const noise = state.seed / 1073741824 - 1;
        const x = (metal / 6) * 1.6 * (1 - params.noise) + noise * params.noise;
        // two high-passes in a row
        const k = 1 - Math.exp((-2 * Math.PI * params.tone) / sampleRate);
        state.a += k * (x - state.a);
        const h = x - state.a;
        state.b += k * (h - state.b);
        y = (h - state.b) * 5 * state.amp * state.vel * params.level;
        state.amp *= Math.exp(-6.9 / (params.decay * sampleRate));
        if (state.amp < 0.0001) {
          state.on = 0;
          state.a = 0;
          state.b = 0;
        }
      }
      state.fade *= Math.exp(-1 / (0.002 * sampleRate));
      if (Math.abs(state.fade) < 0.000001) state.fade = 0;
      state.last = y + state.fade;
      outputs.out = state.last;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.synthkit",
  name: "Synth Kit",
  description: "Kick (36), snare (38) and closed hi-hat (42), all synthesized",
  voices: 8,
  modules: { kick: Kick, snare: Snare, hat: Hat, mix: VoiceMix },
  settings: { mix: { level: 0.6, spread: 0 } },
  cables: ({ keys, kick, snare, hat, mix, out }) => [
    [keys.pitch, kick.pitch],
    [keys.trig, kick.trig],
    [keys.velocity, kick.velocity],
    [keys.pitch, snare.pitch],
    [keys.trig, snare.trig],
    [keys.velocity, snare.velocity],
    [keys.pitch, hat.pitch],
    [keys.trig, hat.trig],
    [keys.velocity, hat.velocity],
    [kick.out, mix.in],
    [snare.out, mix.in],
    [hat.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  params: {
    kickLevel: "kick.level",
    kickTune: "kick.tune",
    kickDecay: "kick.decay",
    kickPunch: "kick.punch",
    kickClick: "kick.click",
    snareLevel: "snare.level",
    snareTune: "snare.tune",
    snareDecay: "snare.decay",
    snareSnappy: "snare.snappy",
    snareTone: "snare.tone",
    hatLevel: "hat.level",
    hatTune: "hat.tune",
    hatDecay: "hat.decay",
    hatTone: "hat.tone",
    hatNoise: "hat.noise",
    volume: { param: "mix.level", label: "Volume" },
  },
});
