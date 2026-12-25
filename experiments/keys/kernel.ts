import { defineModule, dsp, jack, param } from "@audiorective/core";
import { RULES, SIZE } from "./rules.mjs";
export const VOICES = 4;
const outs = ["pitch", "gate", "velocity", "trig"].flatMap((k) => Array.from({ length: VOICES }, (_, v) => `${k}${v}`));
/** One event per sample: kind, a, b. */
export const Keys = defineModule({
  type: "keys",
  title: "Keys",
  params: { voices: param.number({ default: 4, min: 1, max: 4 }), glide: param.number({ default: 0, min: 0, max: 1 }) },
  jacks: {
    kind: jack.controlIn(),
    a: jack.controlIn(),
    b: jack.controlIn(),
    ...Object.fromEntries([...outs, "bend"].map((k) => [k, jack.controlOut()])),
  } as never,
  dsp: dsp({
    prelude: RULES,
    state: new Function(`return { m: new Float64Array(${SIZE}), t: 0 }`) as never,
    sample: new Function(
      "io",
      `const { inputs, outputs, params, state: s, sampleRate } = io;
      const m = s.m;
      if (s.t === 0) { start(m, params.voices, sampleRate); m[GLIDE] = params.glide; }
      for (let v = 0; v < ${VOICES}; v++) settle(m, v, s.t);
      if (inputs.kind > 0) event(m, inputs.kind, inputs.a, inputs.b, s.t);
      ${Array.from({ length: VOICES }, (_, v) => `outputs.pitch${v} = m[${v} * F + PITCH]; outputs.gate${v} = m[${v} * F + GATE]; outputs.velocity${v} = m[${v} * F + VEL]; outputs.trig${v} = m[${v} * F + TRIG] >= 0 ? 1 : 0; move(m, ${v});`).join("\n")}
      outputs.bend = m[BEND];
      s.t += 1;`,
    ) as never,
  }),
});
