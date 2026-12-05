import { describe, expect, expectTypeOf, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import {
  catalog,
  createAnalyzer,
  defineAnalyzer,
  defineModelAnalyzer,
  registerAnalyzer,
  type DescribedAnalyzer,
  type KeyMode,
  type KeyTonic,
} from "../src/index";
import type { DspKeyNative } from "../src/key";

// The shape of a wrapped wasm library: a model-free analyzer with a loaded instance, a native result richer than the category's, and a copyleft licence.
interface Engine {
  tempo(signal: Float32Array): { bpm: number; ticks: number[]; confidence: number };
  keyOf(signal: Float32Array): { key: string; scale: string; strength: number };
  free(): void;
}
let live = 0;
const loadEngine = async (): Promise<Engine> => (
  live++,
  {
    tempo: (signal) => ({ bpm: 120, ticks: [0, 0.5, 1].filter((t) => t * 8000 <= signal.length), confidence: 3 }),
    keyOf: () => ({ key: "C", scale: "minor", strength: 0.4 }),
    free: () => void live--,
  }
);

const beatsInfo = { id: "beats/wrapped", name: "Wrapped", license: "AGPL-3.0", copyleft: true, sampleRate: 8000 } as const;
const keyInfo = { id: "key/wrapped", name: "Wrapped key", license: "AGPL-3.0", copyleft: true, sampleRate: 8000 } as const;

// No explicit type arguments anywhere: K comes from the kind literal, Model from `load`, Native from `run`, and `toResult` is checked against the kind's result.
const wrappedBeats = () =>
  defineModelAnalyzer("beats", beatsInfo, {
    load: loadEngine,
    release: (engine) => engine.free(),
    run: (engine, { mono }) => engine.tempo(mono),
    toResult: ({ ticks, bpm }) => ({ beats: ticks, bpm }),
  });
const wrappedKey = () =>
  defineModelAnalyzer("key", keyInfo, {
    load: loadEngine,
    release: (engine) => engine.free(),
    run: (engine, { mono }) => engine.keyOf(mono),
    toResult: ({ key, scale, strength }) => ({ tonic: key as KeyTonic, mode: scale as KeyMode, confidence: strength }),
  });

const audio: PCMData = { sampleRate: 8000, channels: [new Float32Array(8000)] };

describe("wrapping a third-party library", () => {
  test("K, Model and Native are inferred, and toResult is typed to the kind's result", async () => {
    const beats = wrappedBeats();
    expectTypeOf(beats).toEqualTypeOf<DescribedAnalyzer<"beats", { bpm: number; ticks: number[]; confidence: number }>>();
    expectTypeOf(wrappedKey()).toEqualTypeOf<DescribedAnalyzer<"key", { key: string; scale: string; strength: number }>>();
    expectTypeOf(defineAnalyzer("beats", beatsInfo, { run: () => ({ ticks: [0.5] }), toResult: ({ ticks }) => ({ beats: ticks }) })).toEqualTypeOf<
      DescribedAnalyzer<"beats", { ticks: number[] }>
    >();
    defineModelAnalyzer("key", keyInfo, {
      load: loadEngine,
      run: (e, { mono }) => e.keyOf(mono),
      // @ts-expect-error a key result's mode is "major" or "minor", not any string
      toResult: (n) => ({ tonic: "C", mode: n.scale, confidence: 1 }),
    });
    expect(await beats(audio)).toEqual({ beats: [0, 0.5, 1], bpm: 120 });
    expect((await beats.native(audio)).confidence).toBe(3);
    await beats.dispose();
  });

  test("a registered, model-free id is created with no options or {}, and dispose frees the instance and a later call reloads it", async () => {
    registerAnalyzer({ ...beatsInfo, kind: "beats" }, () => wrappedBeats());
    registerAnalyzer({ ...keyInfo, kind: "key" }, () => wrappedKey());
    const beats = await createAnalyzer("beats/wrapped");
    const key = await createAnalyzer("key/wrapped", {});
    expectTypeOf(beats).toEqualTypeOf<DescribedAnalyzer<"beats">>();
    expectTypeOf(key).toEqualTypeOf<DescribedAnalyzer<"key">>();
    const before = live;
    expect((await key(audio)).mode).toBe("minor");
    expect(live).toBe(before + 1);
    await key.dispose();
    expect(live).toBe(before);
    expect((await key(audio)).tonic).toBe("C");
    expect(live).toBe(before + 1);
    await key.dispose();
    await beats.dispose();
  });

  test("copyleft is in the catalog, false by default, and independent of commercialUse", () => {
    const listed = catalog("beats").find((info) => info.id === "beats/wrapped");
    expect(listed).toMatchObject({ license: "AGPL-3.0", copyleft: true, commercialUse: true });
    for (const kind of ["onsets", "beats", "key", "loudness", "tags", "chords"] as const)
      for (const info of catalog(kind).filter((entry) => !entry.id.endsWith("/wrapped"))) expect(info.copyleft ?? false).toBe(false);
    const menu = catalog("beats").filter((info) => info.commercialUse && !info.copyleft);
    expect(menu.some((info) => info.id === "beats/wrapped")).toBe(false);
    expect(menu.length).toBeGreaterThan(0);
  });

  test("a built-in model analyzer without ort rejects with a TypeError naming the id, before anything is fetched", async () => {
    let fetched = 0;
    const spy = (async () => (fetched++, new Response())) as typeof fetch;
    const loose = createAnalyzer as (id: string, options?: object) => Promise<unknown>;
    for (const id of ["beats/beat-this-small0", "key/s-key", "onsets/ddc", "tags/efficientat", "chords/lv-chordia"])
      await expect(loose(id, { fetch: spy })).rejects.toThrow(new RegExp(`Analyzer "${id}" runs an ONNX model.*options\\.ort`));
    await expect(loose("beats/madmom", { acceptNoncommercialLicense: true, fetch: spy })).rejects.toThrow(/"beats\/madmom" runs an ONNX model/);
    expect(fetched).toBe(0);
  });

  test("literal built-in ids stay exact: options are required where the model needs them", async () => {
    expectTypeOf(await createAnalyzer("key/dsp")).toEqualTypeOf<DescribedAnalyzer<"key", DspKeyNative>>();
    // @ts-expect-error a built-in model analyzer needs options.ort
    void createAnalyzer("beats/beat-this-small0").catch(() => undefined);
    // @ts-expect-error nor does an empty options object satisfy it
    void createAnalyzer("key/s-key", {}).catch(() => undefined);
    // @ts-expect-error madmom still needs the acknowledgement
    void createAnalyzer("key/madmom", { ort: {} as never }).catch(() => undefined);
  });
});
