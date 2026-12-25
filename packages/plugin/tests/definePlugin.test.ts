import { VoiceMix } from "@audiorective/core";
import { Env, Vca } from "@audiorective/synth";
import { describe, expect, it } from "vitest";
import { PluginDefinitionError, definePlugin } from "../src/index";
import { Osc, beep } from "./fixtures/beep";

const base = { kind: "instrument", id: "com.example.t", name: "T", voices: 4, modules: { env: Env, osc: Osc, mix: VoiceMix } } as const;
/** The problems of a definition the types would refuse. */
const problems = (d: object): readonly string[] => {
  try {
    definePlugin({ ...base, params: {}, cables: good, ...d } as never);
  } catch (error) {
    if (error instanceof PluginDefinitionError) return error.problems;
    throw error;
  }
  return [];
};
/* eslint-disable @typescript-eslint/no-explicit-any */
const good = ({ keys, osc, mix, out }: any) => [
  [keys.pitch, osc.pitch],
  [osc.out, mix.in],
  [mix.left, out.left],
  [mix.right, out.right],
];

describe("definePlugin", () => {
  it("resolves knobs with their start, and needs no AudioContext", () => {
    expect(beep.params.map((p) => [p.id, p.module, p.param, p.label, p.start])).toEqual([
      ["sound", "osc", "wave", "Wave", "saw"],
      ["data", "osc", "bright", "Tone", 1200],
      ["level", "mix", "level", "Level", 1],
    ]);
    expect(problems({})).toEqual([]);
  });
  it("lists every problem at once", () => {
    const all = problems({ id: "nope", voices: 40, params: { a: "osc.nothing", b: "gone.x" }, au: { manufacturer: "abcd", subtype: "Ok12" } });
    expect(all).toHaveLength(5);
    expect(all.join("\n")).toMatch(/reverse-domain[^]*voices: 40[^]*au\.manufacturer[^]*osc has wave, bright[^]*gone\.x/);
  });
  it.each([
    ["a jack that does not exist", ({ osc, mix }: any) => [[osc.nope, mix.in]], /osc has no jack "nope"; it has pitch/],
    ["an input as the start", (j: any) => [...good(j), [j.osc.pitch, j.osc.amp]], /osc\.pitch is an input/],
    [
      "voices into one signal",
      ({ osc, out }: any) => [
        [osc.out, out.left],
        [osc.out, out.right],
      ],
      /VoiceMix/,
    ],
    ["two cables into one jack", (j: any) => [...good(j), [j.keys.gate, j.osc.pitch]], /another cable already ends there/],
    [
      "a silent side",
      ({ osc, mix, out }: any) => [
        [osc.out, mix.in],
        [mix.left, out.left],
      ],
      /out\.right/,
    ],
  ])("refuses %s", (_, cables, message) => expect(problems({ cables }).join("\n")).toMatch(message));
  it("refuses a loop", () => {
    const cables = (j: any) => [...good(j), [j.osc.out, j.vca.in], [j.vca.out, j.osc.amp]];
    const text = problems({ modules: { ...base.modules, vca: Vca }, cables }).join("\n");
    expect(text).toMatch(/is a loop/);
  });
  it("refuses a setting outside the param and a param two knobs turn", () => {
    expect(problems({ settings: { osc: { bright: 9 } }, params: { a: "osc.bright", b: "osc.bright" } }).join("\n")).toMatch(
      /9 is outside 100 to 8000[^]*already turned by "a"/,
    );
  });
});
