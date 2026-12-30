import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { DynamicsCompressorModule } from "@audiorective/effects/modules";
import { describe, expect, it } from "vitest";
import { generateSynth, noticesOf } from "../src/build/generate";
import { definePlugin } from "../src/index";
import { beep } from "./fixtures/beep";
import filtered from "./fixtures/filtered";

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
  it("compiles either step on its own and refuses unsupported storage or body code by name", () => {
    const sample = new Function("io", "io.outputs.out = 0");
    expect(said({ sample, shared: () => ({ n: 0 }) })).toBe("");
    expect(said({ sample, body: new Function("io", "io.report({ value: io.sampleRate })") })).toBe("");
    expect(said({ sample, shared: () => new Map() })).toMatch(/shared\(\).*plain object/);
    expect(said({ sample, shared: () => ({ feedback: { sum: 0 } }) })).toMatch(/shared feedback/);
    expect(said({ sample, body: new Function("io", "io.outputs.out = io.voice") })).toMatch(/body cannot read voice data/);
    expect(said({ sample, body: new Function("io", "io.outputs.out = Math.random()") })).toMatch(/random/);
  });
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
  it("writes knob bounds of any size as C, and refuses endless ones", () => {
    const knob = (min: number, max: number) => {
      const Wide = defineModule({
        type: "wide",
        title: "Wide",
        params: { q: param.number({ default: 1, min, max }) },
        jacks: { left: jack.audioOut(), right: jack.audioOut() },
        dsp: dsp({ sample: new Function("io", "io.outputs.left = io.outputs.right = io.params.q") as never }),
      });
      return definePlugin({
        kind: "instrument",
        id: "com.example.wide",
        name: "Wide",
        voices: 1,
        modules: { wide: Wide },
        cables: ({ wide, out }) => [[wide, out]],
        params: { q: "wide.q" },
      });
    };
    const line = generateSynth(knob(-3.4e38, 1e21))
      .split("\n")
      .find((l) => l.includes('"wide.q"'))!;
    expect(line).toContain("-3.4e+38, 1e+21, 1.0}");
    expect(() => knob(0, Infinity)).toThrow(/wide\.q goes from 0 to Infinity; give the param finite bounds/);
  });
  it("finds the license notices its modules carry, each once, and keeps them out of what has none", () => {
    expect(noticesOf(beep)).toEqual([]);
    const notices = noticesOf({ ...filtered, modules: { ...filtered.modules, again: DynamicsCompressorModule } } as never);
    expect(notices).toEqual([
      expect.stringMatching(/^DynamicsCompressorModule: ported[^]*Copyright \(C\) 2011 Google Inc\.[^]*POSSIBILITY OF SUCH DAMAGE\.$/),
      expect.stringMatching(/^DynamicsCompressorModule: decibels[^]*Copyright \(C\) 1993 by Sun Microsystems[^]*is preserved\.$/),
    ]);
    const c = generateSynth(filtered);
    for (const notice of notices) expect(c.split(notice)).toHaveLength(2);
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

it("routes a stereo effect from track input and rejects keyboard cables", () => {
  const base = { kind: "effect", id: "test.example.track", name: "Track", voices: 1, modules: {}, params: {} } as const;
  const code = generateSynth(definePlugin({ ...base, cables: ({ input, out }) => [[input, out]] }));
  expect(code).toContain("#define TRACK_FX 1");
  expect(code).toContain("s->host_input[0]");
  expect(code).toContain("s->host_input[1]");
  expect(() =>
    definePlugin({
      ...base,
      cables: ({ keys, out }) => [
        [keys.mod, out.left],
        [keys.mod, out.right],
      ],
    }),
  ).toThrow(/track input/);
});
