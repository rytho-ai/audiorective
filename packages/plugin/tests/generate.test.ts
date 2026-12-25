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
  it("sizes memory by the sample rate, and says when it cannot", () => {
    const line = (prelude: string, state: string, sample = "io.outputs.out = io.state.a[0]") =>
      said({ prelude, state: new Function(state), sample: new Function("io", sample) });
    expect(line("const N = Math.round(sampleRate / 10);", "return { a: new Float32Array(N), c: 1 / N }")).toBe("");
    expect(line("function n(s) { return Math.ceil(s * sampleRate); }", "return { a: new Float32Array(n(0.1)) }")).toBe("");
    expect(line("const N = sampleRate / 10;", "return { a: new Float32Array(N).fill(1) }")).toMatch(
      /state a depends on the sample rate; that can be/,
    );
    expect(line("", "const a = new Float32Array(sampleRate); return { a }")).toMatch(/one object literal/);
    expect(line("const T = [sampleRate, 1];", "return { a: new Float32Array(4) }", "io.outputs.out = T[0]")).toMatch(
      /not a number; make it in state/,
    );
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
