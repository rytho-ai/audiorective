import { dsp } from "@audiorective/core";
import { preludeOf, type SignalScale } from "./signal";

declare const SYNTH_HIGH: number;
declare const SYNTH_GATE_ON: number;
declare const SYNTH_GATE_OFF: number;

/**
 * ENV: ADSR. The gate is a signal read by a Schmitt trigger (on above a tenth of a high gate, off below a twentieth), so any cable triggers it, not
 * only a keyboard. Attack is linear; decay and release are exponential and reach 1 % of their distance after the param's time. The factors are kept in
 * the state and made again only when a param moves. A rising edge on `retrig` restarts the attack without the gate going low.
 */
export const envKernel = (scale?: SignalScale, extra?: { prelude?: string; options?: AudioWorkletNodeOptions }) =>
  dsp({
    prelude: preludeOf(scale, "", extra?.prelude),
    options: extra?.options,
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
      if (!s.gate && g > SYNTH_GATE_ON) {
        s.gate = true;
        s.stage = 1;
      } else if (s.gate && g < SYNTH_GATE_OFF) {
        s.gate = false;
        if (s.stage !== 0) s.stage = 4;
      }
      const re = inputs.retrig;
      if (!s.retrig && re > SYNTH_GATE_ON) {
        s.retrig = true;
        s.stage = 1;
      } else if (s.retrig && re < SYNTH_GATE_OFF) s.retrig = false;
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
      outputs.env = lv * SYNTH_HIGH;
      outputs.inv = -lv * SYNTH_HIGH;
    },
  });

/** VCA: out = in x (level + cv x (control / full scale)), per voice. A full control signal (an envelope at its peak) opens the VCA by `cv`. */
export const vcaKernel = (scale?: SignalScale, extra?: { prelude?: string; options?: AudioWorkletNodeOptions }) =>
  dsp({
    prelude: preludeOf(scale, "", extra?.prelude),
    options: extra?.options,
    sample({ inputs, outputs, params }) {
      outputs.out = inputs.in * (params.level + (params.cv * inputs.cv) / SYNTH_HIGH);
    },
  });
