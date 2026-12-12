// The drawn-wave oscillator: a library `defineModule` + `dsp` kernel (the library generates the worklet).
// One shared 2048-point table replaced live through `tables.wave.set`; per voice: phase, FM modulator, morph toward a sine.
import { defineModule, dsp, jack, param } from "@audiorective/core";
import { TABLE } from "./wave";

export const DrawnVco = defineModule({
  type: "drawn-vco",
  title: "Drawn VCO",
  params: {
    freq: param.number({ default: 261.63, min: 16, max: 4200, unit: "Hz", scale: "log" }), // Hz at pitch 0 (C4)
    ratio: param.number({ default: 1, min: 0.25, max: 8 }), // modulator frequency / note frequency
    index: param.number({ default: 0, min: 0, max: 12 }), // phase-modulation index, radians
    morph: param.number({ default: 0, min: 0, max: 1 }), // 0 = drawn wave, 1 = sine
  },
  jacks: {
    pitch: jack.controlIn({ moves: "freq", depth: { octaves: 1 }, kind: "pitch", voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    tables: { wave: { length: TABLE, init: (i, n) => Math.sin((2 * Math.PI * i) / n) } },
    state: () => ({ ph: 0, mph: 0, idx: 0, mor: 0 }),
    sample({ outputs, params, state, tables, sampleRate }) {
      state.idx += (params.index - state.idx) * 0.004; // ~5 ms glide so depth and morph never step
      state.mor += (params.morph - state.mor) * 0.004;
      const f = params.freq / sampleRate;
      const x = state.ph + (state.idx / (2 * Math.PI)) * Math.sin(2 * Math.PI * state.mph);
      outputs.out = (1 - state.mor) * tables.wave.read(x) + state.mor * Math.sin(2 * Math.PI * x);
      state.ph = (state.ph + f) % 1;
      state.mph = (state.mph + f * params.ratio) % 1;
    },
  }),
});
