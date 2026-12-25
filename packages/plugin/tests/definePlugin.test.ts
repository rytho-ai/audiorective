import { VoiceMix } from "@audiorective/core";
import { Env, Vca } from "@audiorective/synth";
import { describe, expect, it } from "vitest";
import { PluginDefinitionError, definePlugin } from "../src/index";
import echo from "./fixtures/echo";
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
  it("names a module that is not there, once and with the rest", () => {
    const cables = ({ keys, osk, osc, mix, out }: any) => [
      [keys.pitch, osk.pitch],
      [osk.out, mix.in],
      [osk, mix],
      [osc.out, mix.in],
      [mix, out],
    ];
    const all = problems({ version: "1", cables, data: { wave: { table: "osk.wave", start: [0, 1] } } });
    expect(all).toHaveLength(3);
    expect(all.join("\n")).toMatch(
      /version[^]*cables: there is no module "osk"; there is keys, out, env, osc, mix[^]*data\.wave: there is no module "osk"/,
    );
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
    ["the same cable twice", (j: any) => [...good(j), [j.keys.pitch, j.osc.pitch]], /this cable is there twice/],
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
  it("takes a stereo cable as the two it stands for", () => {
    const of = echo.cables.map(([a, b]) => `${a.module}.${a.jack} ${b.module}.${b.jack}`);
    expect(of.slice(5)).toEqual([
      "mix.left drive.left",
      "mix.right drive.right",
      "drive.outLeft echo.left",
      "drive.outRight echo.right",
      "echo.outLeft out.left",
      "echo.outRight out.right",
    ]);
  });
  it("says why a stereo cable cannot be", () => {
    expect(problems({ cables: ({ osc, out }: any) => [[osc, out]] }).join("\n")).toMatch(/osc has no stereo output/);
    expect(problems({ cables: ({ mix, osc }: any) => [[mix, osc]] }).join("\n")).toMatch(/osc has no stereo input/);
    expect(problems({ cables: ({ mix, out }: any) => [[mix, out.left]] }).join("\n")).toMatch(/mix -> out\.left: one end is a whole module/);
    expect(problems({ cables: ({ keys, out }: any) => [[keys, out]] }).join("\n")).toMatch(/keys has no stereo output/);
  });
  it("checks what data starts with", () => {
    const start = (n: number, v = 0) => problems({ data: { shape: { table: "osc.shape", start: Array(n).fill(v) } } }).join();
    expect(start(256)).toBe("");
    expect(start(255)).toMatch(/exactly 256 samples; this has 255/);
    expect(start(256, NaN)).toMatch(/finite/);
  });
  it("sets and turns the keys as it does a module", () => {
    const cables = (j: any) => [...good(j), [j.keys.bend, j.osc.pitch], [j.keys.mod, j.osc.amp]];
    expect(problems({ cables, settings: { keys: { glide: 0.1, bend: 12 } }, params: { slide: "keys.glide", poly: "keys.voices" } })).toEqual([]);
    expect(problems({ settings: { keys: { glide: 2, bond: 1 } } }).join("\n")).toMatch(
      /2 is outside 0 to 1[^]*keys has no such param; it has glide, bend, voices/,
    );
    expect(problems({ settings: { keys: { voices: 5 } } }).join()).toMatch(/5 is outside 1 to 4/);
    expect(problems({ params: { a: "keys.ccA" } }).join()).toMatch(/keys has glide, bend, voices/);
  });
});
