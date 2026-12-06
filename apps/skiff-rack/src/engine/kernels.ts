/**
 * The DSP of the VCF, written once as mono code (ENV and VCA are `@audiorective/synth` modules).
 * `dsp()` (core) copies the kernel functions into a generated worklet and runs `sample` for every voice, with one `state` per voice, `inputs`
 * and `outputs` keyed by jack name and `params` keyed by knob name, with the control inputs that `moves` a knob already applied per voice.
 * The functions are serialised, so what they use besides `Math` comes from the prelude (the signal constants of `signal.ts`, declared below for the types only).
 */
import { dsp } from "@audiorective/core";
import { WORKLET_PRELUDE } from "./signal";

declare const V: number;

/** every kernel takes the shared prelude (the constants, the timing wrapper) and asks for the per-process timing the rack shows */
const shared = { prelude: WORKLET_PRELUDE, options: { processorOptions: { cpu: true } } } as const;

/** VCF: state-variable filter in TPT form, coefficients recomputed per sample so audio-rate cutoff CV stays stable. */
export const vcfKernel = dsp({
  ...shared,
  state: () => ({ s1: 0, s2: 0 }),
  sample({ inputs, outputs, params, state, sampleRate }) {
    // the Cutoff CV depth follows the CV Amt knob, which a fixed `depth` cannot say: the jack is read here (the Reso jack `moves` its knob)
    const cv = inputs.cutoff;
    let fc = cv === 0 ? params.cutoff : params.cutoff * Math.pow(2, cv * ((params.cvamt * 0.4) / V));
    const maxF = sampleRate * 0.45;
    fc = fc < 15 ? 15 : fc > maxF ? maxF : fc;
    let q = params.reso;
    q = q < 0.5 ? 0.5 : q > 30 ? 30 : q;
    const g = Math.tan((Math.PI * fc) / sampleRate),
      k = 1 / q;
    const a1 = 1 / (1 + g * (g + k)),
      a2 = g * a1,
      a3 = g * a2;
    const x = Math.tanh(inputs.in * params.drive);
    const v3 = x - state.s2;
    const v1 = a1 * state.s1 + a2 * v3;
    const v2 = state.s2 + a2 * state.s1 + a3 * v3;
    let s1 = 2 * v1 - state.s1;
    const s2 = 2 * v2 - state.s2;
    if (s1 > 8) s1 = 8;
    else if (s1 < -8) s1 = -8;
    // a state that went non-finite starts again from zero
    state.s1 = s1 === s1 && s2 === s2 ? s1 : 0;
    state.s2 = s1 === s1 && s2 === s2 ? s2 : 0;
    outputs.lp = v2;
    outputs.bp = k * v1;
    outputs.hp = x - k * v1 - v2;
  },
});
