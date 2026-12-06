/**
 * The DSP of the three modules that are per voice and need nothing from the worklet's port: VCF, ENV and VCA, each written once as mono code.
 * `dsp()` (core) copies the kernel functions into a generated worklet and runs `sample` for every voice, with one `state` per voice, `inputs`
 * and `outputs` keyed by jack name and `params` keyed by knob name, with the control inputs that `moves` a knob already applied per voice.
 * The functions are serialised, so what they use besides `Math` comes from the prelude (the signal constants of `signal.ts`, declared below for the types only).
 */
import { dsp } from "@audiorective/core";
import { WORKLET_PRELUDE } from "./signal";

declare const V: number;
declare const GATE_HIGH: number;
declare const GATE_ON: number;
declare const GATE_OFF: number;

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

/**
 * ENV: ADSR. The gate is a signal: a Schmitt trigger (on above 1 V, off below 0.5 V) on any cable, from any source. Decay and release are exponential and
 * reach 1 % of their distance after the knob time; their factors are kept in the state and made again only when the knob moves.
 */
export const envKernel = dsp({
  ...shared,
  state: () => ({ level: 0, stage: 0, gate: false, retrig: false, a: -1, ua: 0, d: -1, cd: 0, r: -1, cr: 0 }),
  sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
    if (params.attack !== s.a) {
      s.a = params.attack;
      s.ua = 1 / (params.attack * fs);
    }
    if (params.decay !== s.d) {
      s.d = params.decay;
      s.cd = Math.exp(Math.log(0.01) / (params.decay * fs));
    }
    if (params.release !== s.r) {
      s.r = params.release;
      s.cr = Math.exp(Math.log(0.01) / (params.release * fs));
    }
    // stages: 0 idle, 1 attack, 2 decay, 3 sustain, 4 release
    const g = inputs.gate;
    if (!s.gate && g > GATE_ON) {
      s.gate = true;
      s.stage = 1;
    } else if (s.gate && g < GATE_OFF) {
      s.gate = false;
      if (s.stage !== 0) s.stage = 4;
    }
    const re = inputs.retrig;
    if (!s.retrig && re > GATE_ON) {
      s.retrig = true;
      s.stage = 1;
    } else if (s.retrig && re < GATE_OFF) s.retrig = false;
    let lv = s.level;
    const sus = params.sustain;
    if (s.stage === 1) {
      lv += s.ua;
      if (lv >= 1) {
        lv = 1;
        s.stage = 2;
      }
    } else if (s.stage === 2) {
      lv = sus + (lv - sus) * s.cd;
      if (Math.abs(lv - sus) < 1e-4) {
        lv = sus;
        s.stage = 3;
      }
    } else if (s.stage === 3) lv = sus;
    else if (s.stage === 4) {
      lv *= s.cr;
      if (lv < 1e-4) {
        lv = 0;
        s.stage = 0;
      }
    }
    s.level = lv;
    outputs.env = lv * GATE_HIGH;
    outputs.inv = -lv * GATE_HIGH;
  },
});

/** VCA: out = In x (Level + 0.5 x CV x CV-amount), per voice. CV of 10 V (2.0 in samples) opens the VCA fully at CV-amount 1. */
export const vcaKernel = dsp({
  ...shared,
  sample({ inputs, outputs, params }) {
    outputs.out = inputs.in * (params.level + 0.5 * params.cv * inputs.cv);
  },
});
