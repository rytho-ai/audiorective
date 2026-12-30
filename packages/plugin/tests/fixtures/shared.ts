// The right channel exposes the feedback arriving back at the voices.
import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "../../src/index";

declare function accumulate(target: { sum: number }, input: number): void;
const Bank = defineModule({
  type: "shared-bank",
  title: "Bank",
  params: { level: param.number({ default: 0.25, min: 0, max: 1 }) },
  jacks: {
    gate: jack.controlIn({ voices: true, kind: "gate" }),
    cv: jack.controlIn({ voices: true, moves: "level", depth: 0.25 }),
    tap: jack.audioOut({ voices: true }),
    out: jack.audioOut(),
  },
  dsp: dsp({
    prelude: "function accumulate(target, input){ target.sum += input; }",
    tables: { shape: { length: 8, init: (i) => 0.75 + i / 32 } },
    shared: ({ sampleRate }) => ({ sum: 0, previous: 0, index: 0, scale: 24000 / sampleRate, line: new Float32Array(Math.round(sampleRate / 1000)) }),
    state: () => ({ env: 0 }),
    sample({ shared, inputs, outputs, state, params }) {
      state.env += (inputs.gate - state.env) * 0.1;
      accumulate(shared, state.env * params.level);
      outputs.tap = shared.previous * 0.5;
      outputs.out = -1;
    },
    body({ shared, params, outputs, tables, report }) {
      const old = shared.line[shared.index];
      shared.line[shared.index] = shared.sum;
      shared.index = (shared.index + 1) % shared.line.length;
      shared.previous = (old + shared.sum) * params.level * shared.scale * tables.shape.at(3);
      outputs.out = shared.previous;
      shared.sum = 0;
      report({ value: shared.previous });
    },
  }),
});
export default definePlugin({
  kind: "instrument",
  id: "com.example.shared",
  name: "Shared",
  voices: 3,
  modules: { bank: Bank, mix: VoiceMix },
  cables: ({ keys, bank, mix, out }) => [
    [keys.gate, bank.gate],
    [keys.velocity, bank.cv],
    [bank.tap, mix.in],
    [bank.out, out.left],
    [mix.right, out.right],
  ],
  params: { level: "bank.level" },
});
