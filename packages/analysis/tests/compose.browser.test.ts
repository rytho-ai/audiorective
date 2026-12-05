import { describe, expect, expectTypeOf, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import type { BeatThisAnalyzer } from "../src/beats";
import type { DspKeyNative } from "../src/key";
import {
  AnalysisRequestError,
  AnalysisResultError,
  catalog,
  createAnalyzer,
  defaultAnalyzerId,
  defineAnalyzer,
  fallbackAnalyzer,
  registerAnalyzer,
  withOptions,
  type AnalysisKind,
  type AnalyzeOptions,
  type AnalyzerId,
  type CreateAnalyzerOptions,
  type DescribedAnalyzer,
} from "../src/index";

const audio: PCMData = { sampleRate: 8000, channels: [new Float32Array(8000)] };
const ort = {} as CreateAnalyzerOptions["ort"];
const options: CreateAnalyzerOptions = { ort };

const info = { id: "onsets/compose-test", kind: "onsets", name: "Compose test", license: "MIT", sampleRate: "native" } as const;
const made = (times: number[]) => defineAnalyzer("onsets", info, () => ({ times }));
const failing = (error: Error) =>
  defineAnalyzer("onsets", { ...info, id: "onsets/failing" }, () => {
    throw error;
  });

describe("registerAnalyzer and createAnalyzer", () => {
  test("a registered id is built by createAnalyzer with the call's options, and re-registering replaces it", async () => {
    let seen: CreateAnalyzerOptions | undefined;
    registerAnalyzer(info, (o) => ((seen = o), made([0.1])));
    expect(catalog("onsets").some((i) => i.id === info.id)).toBe(true);
    const first = await createAnalyzer(info.id, options);
    expect(seen?.ort).toBe(ort);
    expect(await first(audio)).toEqual({ times: [0.1] });
    registerAnalyzer(info, async () => made([0.2]));
    expect(catalog("onsets").filter((i) => i.id === info.id)).toHaveLength(1);
    const typed = await createAnalyzer(info.id, options); // "onsets/compose-test": typed by its prefix
    expectTypeOf(typed).toEqualTypeOf<DescribedAnalyzer<"onsets">>();
    expect(await typed(audio)).toEqual({ times: [0.2] });
    const stored: AnalyzerId<"onsets"> = info.id;
    expectTypeOf(await createAnalyzer(stored, options)).toEqualTypeOf<DescribedAnalyzer<"onsets">>();
    expectTypeOf(await createAnalyzer(String(stored), options)).toEqualTypeOf<DescribedAnalyzer<AnalysisKind>>();
    expectTypeOf(await createAnalyzer("key/dsp")).toEqualTypeOf<DescribedAnalyzer<"key", DspKeyNative>>();
    // a factory whose analyzer is of another kind than the id's prefix is refused
    registerAnalyzer({ ...info, id: "onsets/liar" }, (() => failing(new Error("x"))) as never);
    await expect(createAnalyzer("onsets/liar", options)).resolves.toBeDefined();
    registerAnalyzer({ ...info, id: "onsets/wrong" }, (() => defineAnalyzer("beats", { ...info, id: "beats/x" }, () => ({ beats: [] }))) as never);
    await expect(createAnalyzer("onsets/wrong", options)).rejects.toBeInstanceOf(TypeError);
    await expect(createAnalyzer("onsets/unlisted", options)).rejects.toBeInstanceOf(TypeError);
  });

  test("registerAnalyzer requires the id to be <kind>/<name>", () => {
    const factory = () => made([]);
    expect(() => registerAnalyzer({ ...info, id: "compose-test" as never }, factory)).toThrow(TypeError);
    expect(() => registerAnalyzer({ ...info, id: "key/compose-test" as never }, factory)).toThrow(TypeError);
    expect(() => registerAnalyzer({ ...info, id: "onsets/" as never }, factory)).toThrow(TypeError);
  });

  test("defaultAnalyzerId is a literal id createAnalyzer takes without a cast", async () => {
    const id: "key/s-key" = defaultAnalyzerId("key");
    expect(id).toBe("key/s-key");
    const loud = await createAnalyzer(defaultAnalyzerId("loudness"));
    expect(loud.info.id).toBe("loudness/bs1770");
    for (const kind of ["onsets", "beats", "key", "loudness"] as const) expect(catalog(kind)[0]?.id).toBe(defaultAnalyzerId(kind));
  });
});

describe("withOptions", () => {
  test("adds default options to call, native and analyzeWithNative; the call's own win", async () => {
    const seen: (number | undefined)[] = [];
    const base = defineAnalyzer("onsets", { ...info, id: "onsets/progress" }, (_audio, { onProgress }) => (onProgress(0.5), { times: [] }));
    const wrapped = withOptions(base, { onProgress: (f) => seen.push(f) });
    expect(wrapped.info).toBe(base.info);
    await wrapped(audio);
    await wrapped.native(audio);
    await wrapped.analyzeWithNative(audio);
    expect(seen).toEqual([0.5, 0.5, 0.5]);
    await wrapped(audio, { onProgress: () => seen.push(-1) });
    expect(seen.at(-1)).toBe(-1);
    const adjusted = withOptions(base, (o) => ({ ...o, onProgress: (f) => seen.push(f * 10) }));
    await adjusted(audio);
    expect(seen.at(-1)).toBe(5);
    await wrapped.dispose();
  });

  test("both forms infer the kind and native type from the analyzer", () => {
    const beats = {} as BeatThisAnalyzer;
    const plain = withOptions(beats, { onProgress: () => {} });
    const adjusted = withOptions(beats, (options) => ({ ...options, onProgress: (fraction, stage) => void [fraction, stage] }));
    const annotated = withOptions(beats, (options: AnalyzeOptions) => options);
    expectTypeOf(plain).toEqualTypeOf<BeatThisAnalyzer>();
    expectTypeOf(adjusted).toEqualTypeOf<BeatThisAnalyzer>();
    expectTypeOf(annotated).toEqualTypeOf<BeatThisAnalyzer>();
    expectTypeOf(fallbackAnalyzer(beats, () => beats)).toEqualTypeOf<BeatThisAnalyzer>();
  });
});

describe("fallbackAnalyzer", () => {
  test("uses the primary while it works and never makes the lazy fallback", async () => {
    let makes = 0;
    const both = fallbackAnalyzer(made([0.1]), () => (makes++, made([0.2])));
    expect(await both(audio)).toEqual({ times: [0.1] });
    expect(makes).toBe(0);
  });

  test("falls back on AnalysisRequestError and AnalysisResultError, makes the fallback once, and remakes it after dispose", async () => {
    let makes = 0;
    for (const error of [new AnalysisRequestError("onsets", "down"), new AnalysisResultError("onsets", "times", "bad")]) {
      makes = 0;
      const both = fallbackAnalyzer(failing(error), async () => (makes++, made([0.2])));
      expect(await both(audio)).toEqual({ times: [0.2] });
      expect(await both.native(audio)).toEqual({ times: [0.2] });
      expect((await both.analyzeWithNative(audio)).native).toEqual({ times: [0.2] });
      expect(makes).toBe(1);
      await both.dispose();
      await both(audio);
      expect(makes).toBe(2);
    }
  });

  test("rethrows aborts and errors that are not about the primary, and a fallback failure", async () => {
    const controller = new AbortController();
    const aborted = fallbackAnalyzer(
      defineAnalyzer("onsets", { ...info, id: "onsets/abort" }, async () => {
        controller.abort();
        throw new AnalysisRequestError("onsets", "fetch aborted");
      }),
      made([0.2]),
    );
    await expect(aborted(audio, { signal: controller.signal })).rejects.toBeDefined();
    expect(controller.signal.aborted).toBe(true);
    await expect(fallbackAnalyzer(failing(new RangeError("short")), made([0.2]))(audio)).rejects.toBeInstanceOf(RangeError);
    await expect(fallbackAnalyzer(failing(new TypeError("bug")), made([0.2]))(audio)).rejects.toBeInstanceOf(TypeError);
    const bothFail = fallbackAnalyzer(failing(new AnalysisRequestError("onsets", "a")), failing(new AnalysisRequestError("onsets", "b")));
    await expect(bothFail(audio)).rejects.toThrow("b");
  });

  test("an aborted signal does not reach the fallback", async () => {
    let ran = 0;
    const fb = defineAnalyzer("onsets", { ...info, id: "onsets/fb" }, () => (ran++, { times: [] }));
    const both = fallbackAnalyzer(failing(new AnalysisRequestError("onsets", "down")), fb);
    await expect(both(audio, { signal: AbortSignal.abort() })).rejects.toBeDefined();
    expect(ran).toBe(0);
  });

  test("dispose disposes both, even when one rejects", async () => {
    const disposed: string[] = [];
    const track = (name: string, fail = false): DescribedAnalyzer<"onsets"> =>
      Object.assign(made([]), {
        dispose: async () => {
          disposed.push(name);
          if (fail) throw new Error(name);
        },
      });
    await expect(fallbackAnalyzer(track("primary", true), track("fallback")).dispose()).rejects.toThrow("primary");
    expect(disposed.sort()).toEqual(["fallback", "primary"]);
  });
});
