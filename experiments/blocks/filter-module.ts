import { defineModule, dsp, jack, param } from "@audiorective/core";
/** A filter for each voice. The `cutoff` jack moves the frequency by `amount` octaves per 1, at audio rate: cable an envelope, an LFO or `keys.velocity` there. */
export const FilterModule = defineModule({
  type: "filter",
  title: "Filter",
  description: "Low-pass, high-pass, band-pass or notch, 12 dB per octave, the sound of the browser's BiquadFilterNode.",
  params: {
    type: param.choice({ label: "Type", default: "lowpass", choices: ["lowpass", "highpass", "bandpass", "notch"] }),
    frequency: param.number({ label: "Cutoff", default: 1000, min: 20, max: 20000, unit: "Hz", scale: "log" }),
    /** Decibels at the cutoff for low-pass and high-pass; how narrow for the others. */
    resonance: param.number({ label: "Resonance", default: 1, min: 0, max: 24 }),
    amount: param.number({ label: "Cutoff amount", default: 4, min: -8, max: 8, unit: "oct" }),
  },
  jacks: { in: jack.audioIn({ voices: true }), cutoff: jack.controlIn({ voices: true }), out: jack.audioOut({ voices: true }) },
  dsp: dsp({
    state: () => ({ f: 0, fTo: -1, q: 0, c: 0, x1: 0, x2: 0, y1: 0, y2: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const to = Math.log2(params.frequency);
      if (s.fTo < 0) {
        s.f = to;
        s.q = params.resonance;
        s.c = params.amount;
        s.fTo = 1;
      }
      // a knob glides in 3 ms, so that a turn never steps
      const k = 1 / (0.003 * sampleRate);
      s.f += (to - s.f) * k;
      s.q += (params.resonance - s.q) * k;
      s.c += (params.amount - s.c) * k;
      let f = Math.pow(2, s.f + s.c * inputs.cutoff);
      f = f < 10 ? 10 : f > 0.49 * sampleRate ? 0.49 * sampleRate : f;
      const w = (6.283185307179586 * f) / sampleRate;
      const cos = Math.cos(w);
      const al = Math.sin(w) / (2 * (params.type < 1.5 ? Math.pow(10, s.q / 20) : Math.max(0.1, s.q)));
      const t = params.type;
      const b0 = t < 0.5 ? (1 - cos) / 2 : t < 1.5 ? (1 + cos) / 2 : t < 2.5 ? al : 1;
      const b1 = t < 0.5 ? 1 - cos : t < 1.5 ? -1 - cos : t < 2.5 ? 0 : -2 * cos;
      const b2 = t < 2.5 && t > 1.5 ? -al : b0;
      const x = inputs.in;
      const y = (b0 * x + b1 * s.x1 + b2 * s.x2 + 2 * cos * s.y1 - (1 - al) * s.y2) / (1 + al);
      s.x2 = s.x1;
      s.x1 = x;
      s.y2 = s.y1;
      s.y1 = y;
      outputs.out = y;
    },
  }),
});
