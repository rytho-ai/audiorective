// A small instrument that uses what the generator has to get right: voices taken over, a VoiceMix with spread, a table, a log knob, choices, reports.
import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { Env } from "@audiorective/synth";
import { definePlugin } from "../../src/index";

export const Osc = defineModule({
  type: "test-osc",
  title: "Osc",
  params: {
    wave: param.choice({ label: "Wave", default: "sine", choices: ["sine", "saw", "table"] }),
    bright: param.number({ label: "Bright", default: 1200, min: 100, max: 8000, scale: "log", unit: "Hz" }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    amp: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    tables: { shape: { length: 256, init: (i, size) => Math.pow(Math.sin((6.283185307179586 * i) / size), 3) } },
    state: () => ({ ph: 0, lp: 0, n: 0 }),
    sample({ inputs, outputs, params, state: s, tables, sampleRate, report }) {
      s.ph += (261.6255653005986 * Math.pow(2, inputs.pitch)) / sampleRate;
      s.ph -= Math.floor(s.ph);
      const raw = params.wave === 0 ? Math.sin(6.283185307179586 * s.ph) : params.wave === 1 ? 2 * s.ph - 1 : tables.shape.read(s.ph);
      s.lp += (1 - Math.exp((-6.283185307179586 * params.bright) / sampleRate)) * (raw - s.lp);
      if (s.n === 0) report({ began: 1 });
      s.n = 1;
      outputs.out = s.lp * inputs.amp * inputs.velocity;
    },
  }),
});

export const beep = definePlugin({
  kind: "instrument",
  id: "com.example.beep",
  name: "Beep",
  voices: 3,
  modules: { env: Env, osc: Osc, mix: VoiceMix },
  settings: { env: { attack: 0.003, release: 0.08 }, mix: { spread: 0.7 }, osc: { wave: "saw" } },
  cables: ({ keys, env, osc, mix, out }) => [
    [keys.gate, env.gate],
    [keys.pitch, osc.pitch],
    [keys.velocity, osc.velocity],
    [env.env, osc.amp],
    [osc.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  // the words the saved project uses itself, on purpose
  params: { sound: "osc.wave", data: { param: "osc.bright", label: "Tone" }, level: "mix.level" },
  data: { shape: { table: "osc.shape" } },
});
export default beep;
