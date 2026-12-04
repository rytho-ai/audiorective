import { describe, expect, test } from "vitest";
import {
  catalog,
  createAnalyzer,
  defineAnalyzer,
  httpAnalyzer,
  staticAnalyzer,
  type AnalysisKind,
  type DescribedAnalyzer,
  type PCMData,
} from "../src/index";
import { loudnessAnalyzer, measureLoudness } from "../src/loudness";
import { dspKeyAnalyzer } from "../src/key";

const tone = (seconds = 2, rate = 22050): PCMData => ({
  sampleRate: rate,
  channels: [Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate))],
});

/** Everything the one shape promises, checked on any analyzer without knowing which it is. */
async function expectFullShape(analyzer: DescribedAnalyzer<AnalysisKind>, audio: PCMData) {
  expect(typeof analyzer).toBe("function");
  expect(analyzer.info.kind).toBeTypeOf("string");
  const result = await analyzer(audio);
  const both = await analyzer.analyzeWithNative(audio);
  expect(both.result).toEqual(result);
  expect(await analyzer.native(audio)).toEqual(both.native);
  await expect(analyzer.dispose()).resolves.toBeUndefined();
  expect(await analyzer(audio)).toEqual(result); // usable after dispose
}

describe("every analyzer has the same shape", () => {
  const audio = tone();
  test("built-in without a model", async () => {
    await expectFullShape(dspKeyAnalyzer(), audio);
    await expectFullShape(loudnessAnalyzer, audio);
  });
  test("plugs", async () => {
    await expectFullShape(staticAnalyzer("onsets", { times: [0.5, 1] }), audio);
    const fetched: typeof fetch = async () => new Response(JSON.stringify({ version: 1, kind: "onsets", result: { times: [1, 0.5] } }));
    await expectFullShape(httpAnalyzer("onsets", { url: "http://x/analyze", fetch: fetched }), audio);
  });
  test("defineAnalyzer, plain function and run + toResult", async () => {
    await expectFullShape(
      defineAnalyzer("onsets", { id: "onsets/a", name: "A", license: "MIT", sampleRate: 22050 }, () => ({ times: [0.25] })),
      audio,
    );
    const rich = defineAnalyzer<"onsets", { peaks: number[] }>(
      "onsets",
      { id: "onsets/b", name: "B", license: "MIT", sampleRate: "native" },
      { run: () => ({ peaks: [0.5] }), toResult: ({ peaks }) => ({ times: peaks }) },
    );
    await expectFullShape(rich, audio);
    expect(await rich.native(audio)).toEqual({ peaks: [0.5] });
  });
});

describe("native() of the analyzers without a model", () => {
  test("loudness is the measurement; the DSP key finder is its profile and all 24 ranked keys; static and http keep the raw result", async () => {
    const audio = tone();
    expect(await loudnessAnalyzer.native(audio)).toEqual(measureLoudness(audio));
    const native = await dspKeyAnalyzer().native(audio);
    expect(native.profile).toHaveLength(12);
    expect(native.ranked).toHaveLength(24);
    const result = { times: [0.5] };
    expect(await staticAnalyzer("onsets", result).native(audio)).toBe(result);
  });
});

describe("createAnalyzer", () => {
  test("makes the built-ins without models by id and rejects an unknown id", async () => {
    const dsp = await createAnalyzer("key/dsp");
    expect(dsp.info.id).toBe("key/dsp");
    expect((await createAnalyzer("loudness/bs1770")).info.id).toBe("loudness/bs1770");
    await expect(createAnalyzer("key/nope", {} as never)).rejects.toBeInstanceOf(TypeError);
  });
  test("every built-in catalog id can be created", async () => {
    const ort = { InferenceSession: { create: async () => ({}) }, Tensor: class {} } as never;
    for (const kind of ["onsets", "beats", "key", "loudness"] as const)
      for (const { id } of catalog(kind)) expect((await createAnalyzer(id, { ort, acceptNoncommercialLicense: true })).info.id).toBe(id);
  });
});
