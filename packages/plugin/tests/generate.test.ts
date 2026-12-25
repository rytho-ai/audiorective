import { VoiceMix, defineModule, dsp, jack } from "@audiorective/core";
import { describe, expect, it } from "vitest";
import { generateSynth } from "../src/build/generate";
import { definePlugin } from "../src/index";
import { beep } from "./fixtures/beep";

type Kernel = Parameters<typeof dsp>[0];
/** What the generator says to one kernel. */
const said = (kernel: object) => {
  const Odd = defineModule({
    type: "odd",
    title: "Odd",
    params: {},
    jacks: { in: jack.controlIn({ voices: true }), out: jack.audioOut({ voices: true }) },
    dsp: dsp(kernel as Kernel),
  });
  const plugin = definePlugin({
    kind: "instrument",
    id: "com.example.odd",
    name: "Odd",
    voices: 2,
    modules: { odd: Odd, mix: VoiceMix },
    cables: ({ keys, odd, mix, out }) => [
      [keys.gate, odd.in],
      [odd.out, mix.in],
      [mix.left, out.left],
      [mix.right, out.right],
    ],
    params: {},
  });
  try {
    generateSynth(plugin);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
};

describe("generateSynth", () => {
  it("writes the same text each time", () => expect(generateSynth(beep)).toBe(generateSynth(beep)));
  it("takes a plain kernel", () => expect(said({ sample: new Function("io", "io.outputs.out = io.inputs.in * 0.5") })).toBe(""));
  // nothing is converted on a guess: each is named with its module
  it("refuses what it cannot turn into the same C", () => {
    const list: [object, RegExp][] = [
      [{ sample: new Function("io", "io.outputs.out = Math.random()") }, /odd/i],
      [{ sample: new Function("io", "io.outputs.out = [1, 2].map((x) => x).length") }, /odd/i],
      [{ sample: new Function("io", "io.outputs.nope = 1") }, /output that does not exist/],
      [
        {
          state: new Function("sampleRate", "return { d: new Float32Array(Math.round((sampleRate || 48000) / 10)), s: 'text' }"),
          sample: new Function("io", "io.outputs.out = 0"),
        },
        /state/,
      ],
    ];
    for (const [kernel, message] of list) expect(said(kernel)).toMatch(message);
  });
  it("says which module is not a dsp() module", () => {
    const Native = defineModule({
      type: "nat",
      title: "Nat",
      params: {},
      jacks: { left: jack.audioOut(), right: jack.audioOut() },
      build: () => ({}) as never,
    });
    const plugin = definePlugin({
      kind: "instrument",
      id: "com.example.nat",
      name: "Nat",
      voices: 1,
      modules: { nat: Native },
      cables: ({ nat, out }) => [
        [nat.left, out.left],
        [nat.right, out.right],
      ],
      params: {},
    });
    expect(() => generateSynth(plugin)).toThrow(/nat: Nat is not a dsp\(\) module/);
  });
});
