---
title: "Analysis: The Socket and Your Own Analyzers"
---

Every analyzer of a kind returns the same result shape. This page covers that shape, the gate that checks it, the HTTP plug, and how to write or combine your own analyzers.

## The socket

An analyzer of kind `K` is a function from audio to a promise of that kind's result. The audio is planar `PCMData`: `{ channels: Float32Array[], sampleRate }`. Convert an `AudioBuffer` with core `pcmFromAudioBuffer` first, as below. Every time in a result is in seconds of the source audio. A kind of your own joins `AnalysisResults` by declaration merging ([A new category](#5-a-new-category)).

```typescript
import { pcmFromAudioBuffer } from "@audiorective/core";
import { httpAnalyzer, staticAnalyzer, type Analyzer } from "@audiorective/analysis";

declare const decoded: AudioBuffer;

// The channels share the AudioBuffer's memory; nothing is copied.
const buffer = pcmFromAudioBuffer(decoded);

// Times you already have, for tests and demos.
const known: Analyzer<"onsets"> = staticAnalyzer("onsets", { times: [0.5, 1.0, 1.5] });

// A backend that implements the HTTP contract below.
const remote: Analyzer<"beats"> = httpAnalyzer("beats", { url: "https://analysis.example/beats", headers: { Authorization: "Bearer token" } });

const controller = new AbortController();
const { beats, bpm } = await remote(buffer, { signal: controller.signal });
const { times } = await known(buffer);
console.log(beats.length, bpm, times.length);
```

## The gate

Every analyzer's output passes `normalizeAnalysis(kind, raw, durationSeconds)` before your app sees it. `httpAnalyzer`, `staticAnalyzer`, `defineAnalyzer` and `defineModelAnalyzer` run it for you. It never clips: a time outside the audio is rejected, so a unit or sample-rate mix-up shows. Its only repair is to sort times and drop exact duplicates. A bad value throws `AnalysisResultError` with the `kind` and the `field`. The rules of each kind are on `normalizeAnalysis` in the [Reference](./analysis-reference.md#reference).

```typescript
import { AnalysisResultError, normalizeAnalysis } from "@audiorective/analysis";

console.log(normalizeAnalysis("onsets", { times: [2, 0.5, 2] }, 10)); // { times: [0.5, 2] }
try {
  normalizeAnalysis("beats", { beats: [0, 1], bpm: 0 }, 10);
} catch (error) {
  if (error instanceof AnalysisResultError) console.log(error.kind, error.field); // "beats" "bpm"
}
```

## The HTTP contract

`httpAnalyzer(kind, { url })` talks to any server that follows this contract. The request is a `POST` of the whole audio as a WAV file, with `Content-Type: audio/wav`. A server answers one URL per kind, so the request does not name the kind. The response is a status 200 JSON envelope:

```json
{ "version": 1, "kind": "beats", "result": { "beats": [0.5, 1.0, 1.5], "downbeats": [0.5], "bpm": 120 } }
```

`version` must be `1` and `kind` must be the kind asked for. `result` has the shape of that kind in `AnalysisResults`, in seconds of the uploaded audio. A server may return unsorted or duplicated times, but not out-of-range ones. Any non-2xx status is a failure, and its body is ignored. A browser app needs the server to allow its origin and its headers (CORS).

## Write your own analyzer

There are five levels. Use the lowest one that fits.

### 1. Your own method for an existing category

`defineAnalyzer(kind, info, run)` wraps a function. Before it runs, the audio is downmixed to mono and resampled to `info.sampleRate`. After it, the result passes `normalizeAnalysis`, so a broken result fails with `AnalysisResultError` naming the field. Pass `{ run, toResult }` when `run` produces something richer than the result. Then `native()` returns what `run` produced. `defineAnalyzer` registers nothing: to list the analyzer in `catalog` and let `createAnalyzer` build it, pass it to `registerAnalyzer(info, () => analyzer)`.

```typescript
import { defineAnalyzer } from "@audiorective/analysis";

export const energyOnsets = defineAnalyzer(
  "onsets",
  { id: "onsets/energy", name: "Energy jumps", license: "MIT", sampleRate: 22050, pastEnd: "clip" },
  ({ mono, sampleRate }, { signal, onProgress }) => {
    const hop = 512;
    const times: number[] = [];
    let previous = 0;
    for (let start = 0; start + hop <= mono.length; start += hop) {
      signal?.throwIfAborted(); // between steps; the wrapper also checks before and after
      let energy = 0;
      for (let i = start; i < start + hop; i++) energy += mono[i]! * mono[i]!;
      if (energy > 4 * previous + 1e-4) times.push(start / sampleRate);
      previous = energy;
      if ((start / hop) % 256 === 0) onProgress(start / mono.length); // (fraction, stage?)
    }
    return { times };
  },
);
```

`info` needs `id`, `name`, `license` and `sampleRate` (a number or `"native"`). Your function gets `{ mono, sampleRate, duration, source }`. `mono` is shared and cached, so do not write to it. A time past the end fails with `AnalysisResultError` unless you set `pastEnd: "clip"`.

### 2. Your own model

`defineModelAnalyzer(kind, info, { load, run, toResult?, release? })` is `defineAnalyzer` for a model. It owns the lazy load, the serial queue, `release` on `dispose()` and the two views of one run. You pass no type arguments: the kind, what `load` returns and what `run` returns give the types.

```typescript
import { createAnalyzer, defineModelAnalyzer, registerAnalyzer, type KeyTonic, type OrtModule } from "@audiorective/analysis";
import { fetchVerified } from "@audiorective/analysis/dsp";

declare const ort: OrtModule; // the onnxruntime-web module your app imported
declare const MODEL_SHA256: string;

const info = { id: "key/mine", kind: "key", name: "My key model", license: "MIT", sampleRate: 16000, downloadBytes: 5_000_000 } as const;

const TONICS: readonly KeyTonic[] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// A model that takes mono 16 kHz audio [1, samples] and returns 24 probabilities: 12 major keys from C, then 12 minor keys from C (this model's own order;
// the built-in S-KEY answers 12 major keys from A, then 12 minor keys from B).
export const myKeyAnalyzer = (ort: OrtModule) =>
  defineModelAnalyzer("key", info, {
    load: async ({ signal, onProgress }) => {
      const bytes = await fetchVerified("key", "/models/key.onnx", MODEL_SHA256, { signal, onProgress });
      return ort.InferenceSession.create(bytes); // typed: a session with run() and release(), no cast
    },
    run: async (session, { mono }) => {
      const out = await session.run({ audio: new ort.Tensor("float32", mono, [1, mono.length]) });
      return { probabilities: { data: out.probs!.data as Float32Array, frames: 1, classes: 24 } }; // native: { data, frames, classes }
    },
    toResult: ({ probabilities }) => {
      const scores = Array.from(probabilities.data, (score, i) => ({
        tonic: TONICS[i % 12]!,
        mode: i < 12 ? ("major" as const) : ("minor" as const),
        score,
      }));
      scores.sort((a, b) => b.score - a.score);
      const best = scores[0]!;
      return { tonic: best.tonic, mode: best.mode, confidence: best.score, scores }; // confidence: the top probability
    },
    release: (session) => session.release(),
  });

// Make it reachable by its catalog id, like the built-ins: it then shows up in catalog("key") and `createAnalyzer` builds it with the `ort` of the call.
registerAnalyzer(info, ({ ort }) => {
  if (!ort) throw new TypeError('"key/mine" runs an ONNX model: pass options.ort to createAnalyzer');
  return myKeyAnalyzer(ort);
});

export const myKey = await createAnalyzer("key/mine", { ort }); // or call myKeyAnalyzer(ort) yourself
```

`registerAnalyzer` comes last because the catalog lists info and must not build anything, while the model analyzer needs the `ort` of the `createAnalyzer` call.

- **Probability to `confidence`.** A model that ends in a softmax reports the probability of its best class as `confidence` and lists every class in `scores`, best first.
- **Native output.** Give array outputs as `{ data, frames, classes }`: the value of frame `t` and class `c` is `data[t * classes + c]`.
- **Parts in `/dsp`.** `preparePCM`, `fetchVerified`, `lazy` and `serialQueue` are the parts `defineModelAnalyzer` uses, for code that does not fit it. `fft`, `createStft`, `melFilterbank` and `windowFunction` build a front end (see [Spectrum](./analysis-signal.md#spectrum)).

### 3. Wrap a third-party wasm library

A library that analyzes audio in its own WebAssembly (Essentia.js, a Rust or C++ build) is wrapped with the same two calls as a model: `defineModelAnalyzer` for the analyzer, `registerAnalyzer` to list it. It needs no `ort`, so `createAnalyzer("beats/essentia")` takes no options. Never add such a library to the package or make it a default: your app depends on it and decides who sees it.

- **Create the wasm module once per Worker**, in a module-level promise, and clear the promise when it rejects. `load` creates an instance from it, and `release` frees the instance.
- **Free what the library allocates.** Embind-style wasm returns vectors that JavaScript's garbage collector does not free. Call `.delete()` on every vector, in a `finally`, or each run leaks wasm memory.
- **Set `info.sampleRate`** to what the library needs. Put its SPDX `license` in `info`, and `copyleft: true` for a copyleft one.
- **Run it in a Worker.** The calls are synchronous wasm.

The pattern, with a stand-in for the library's API:

```typescript
import { defineModelAnalyzer, registerAnalyzer } from "@audiorective/analysis";

// What the library gives you: a wasm module you create instances from, and an instance with a method that returns a vector you must free.
interface Vector {
  delete(): void;
}
interface Engine {
  toVector(samples: Float32Array): Vector;
  tempo(signal: Vector): { bpm: number; ticks: Vector };
  toArray(vector: Vector): number[];
  delete(): void; // frees the instance
}
interface WasmModule {
  createEngine(): Engine;
}
declare function initWasm(): Promise<WasmModule>; // the library's own async start-up

let wasm: Promise<WasmModule> | undefined; // one per Worker
const loadWasm = (): Promise<WasmModule> => {
  const pending = (wasm ??= initWasm());
  pending.catch(() => (wasm = undefined)); // a failure is never kept
  return pending;
};

const info = { id: "beats/wasm-lib", name: "A wasm tempo library", license: "AGPL-3.0", copyleft: true, sampleRate: 44100 } as const;

const wasmBeats = () =>
  defineModelAnalyzer("beats", info, {
    load: async () => (await loadWasm()).createEngine(), // an instance, not the module
    release: (engine) => engine.delete(), // the wasm memory stays; the instance goes
    run: (engine, { mono }) => {
      const signal = engine.toVector(mono);
      try {
        const { bpm, ticks } = engine.tempo(signal);
        try {
          return { bpm, ticks: engine.toArray(ticks) }; // native(): what the library produced
        } finally {
          ticks.delete();
        }
      } finally {
        signal.delete(); // every vector, also when the run throws
      }
    },
    toResult: ({ bpm, ticks }) => ({ beats: ticks, bpm }), // typed as BeatsResult
  });

registerAnalyzer({ ...info, kind: "beats" }, () => wasmBeats());
// later, in the Worker: const beats = await createAnalyzer("beats/wasm-lib"); no options
```

Essentia.js is AGPL-3.0, so its entries set `copyleft: true`, and a closed-source commercial app keeps them out of its menu. This wraps its `RhythmExtractor2013` and `KeyExtractor`:

```typescript fragment: imports essentia.js, which the doc check does not install (AGPL-3.0, an app dependency, never a dependency of this repository)
// essentia-shims.d.ts: the ES builds have no types
declare module "essentia.js/dist/essentia-wasm.es.js" {
  /** The Emscripten module object; `EssentiaJS` appears once the inlined wasm has been instantiated. */
  export const EssentiaWASM: { EssentiaJS?: unknown };
}
declare module "essentia.js/dist/essentia.js-core.es.js" {
  import type Essentia from "essentia.js/dist/core_api";
  const EssentiaClass: new (wasm: unknown, isDebug?: boolean) => Essentia;
  export default EssentiaClass;
}

// essentia.ts
import { defineModelAnalyzer, registerAnalyzer, type KeyTonic } from "@audiorective/analysis";
import type Essentia from "essentia.js/dist/core_api";

const NOTES = "Essentia.js (wasm, AGPL-3.0: using it obliges your app to release its source under the AGPL). Needs 44.1 kHz.";
const base = { license: "AGPL-3.0", copyleft: true, sampleRate: 44100, downloadBytes: 1_900_000, notes: NOTES } as const;
const beatsInfo = { ...base, id: "beats/essentia", name: "Essentia RhythmExtractor2013" } as const;
const keyInfo = { ...base, id: "key/essentia", name: "Essentia KeyExtractor" } as const;

// The wasm module: imported and initialised once per Worker. It starts asynchronously, so wait for the runtime to appear.
let wasmReady: Promise<(typeof import("essentia.js/dist/essentia-wasm.es.js"))["EssentiaWASM"]> | undefined;
function loadWasm() {
  wasmReady ??= (async () => {
    const { EssentiaWASM } = await import("essentia.js/dist/essentia-wasm.es.js");
    for (let i = 0; i < 1000 && !EssentiaWASM.EssentiaJS; i++) await new Promise((r) => setTimeout(r, 10));
    if (!EssentiaWASM.EssentiaJS) throw new Error("Essentia wasm did not initialise");
    return EssentiaWASM;
  })();
  wasmReady.catch(() => (wasmReady = undefined)); // a failure is never kept
  return wasmReady;
}

// load: an Essentia instance on the shared wasm. release: free the instance (the wasm memory stays for the Worker).
async function loadEssentia(): Promise<Essentia> {
  const wasm = await loadWasm();
  const { default: EssentiaClass } = await import("essentia.js/dist/essentia.js-core.es.js");
  return new EssentiaClass(wasm);
}
function releaseEssentia(essentia: Essentia): void {
  essentia.shutdown();
  essentia.delete();
}

// Embind vectors are not garbage collected: free the one you made, and every one an algorithm hands back.
type Vector = { delete(): void };
function withVector<T>(essentia: Essentia, samples: Float32Array, fn: (vector: Vector) => T): T {
  const vector = essentia.arrayToVector(samples) as Vector;
  try {
    return fn(vector);
  } finally {
    vector.delete();
  }
}
function toArray(essentia: Essentia, vector: Vector): number[] {
  const out = Array.from(essentia.vectorToArray(vector));
  vector.delete();
  return out;
}

interface RhythmOutput {
  bpm: number;
  confidence: number;
  ticks: Vector;
  estimates: Vector;
  bpmIntervals: Vector;
}
interface EssentiaKeyNative {
  key: string;
  scale: string;
  strength: number;
}

// K ("beats"), Model (Essentia) and Native (what run returns) are inferred; toResult is checked against BeatsResult.
export const essentiaBeatsAnalyzer = () =>
  defineModelAnalyzer("beats", beatsInfo, {
    load: loadEssentia,
    release: releaseEssentia,
    run: (essentia, { mono }, { signal, onProgress }) => {
      signal?.throwIfAborted();
      onProgress(0, "rhythm");
      const r = withVector(essentia, mono, (v) => essentia.RhythmExtractor2013(v, 208, "multifeature", 40) as RhythmOutput);
      const ticks = toArray(essentia, r.ticks);
      r.estimates.delete();
      r.bpmIntervals.delete();
      onProgress(1, "rhythm");
      return { ticks, bpm: r.bpm, confidence: r.confidence }; // native(): everything Essentia said
    },
    toResult: ({ ticks, bpm }) => ({ beats: ticks, bpm }),
  });

// Essentia names keys with flats ("Eb"); KeyTonic spells sharps. A name we cannot map is an error, and the compiler checks the rest of the shape.
const FLAT_TO_SHARP: Readonly<Record<string, KeyTonic>> = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#" };
const TONICS: readonly KeyTonic[] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
function toTonic(name: string): KeyTonic {
  const tonic = TONICS.find((t) => t === name) ?? FLAT_TO_SHARP[name];
  if (!tonic) throw new RangeError(`Essentia returned a key name we cannot map: ${name}`);
  return tonic;
}

export const essentiaKeyAnalyzer = () =>
  defineModelAnalyzer("key", keyInfo, {
    load: loadEssentia,
    release: releaseEssentia,
    run: (essentia, { mono }, { signal }) => {
      signal?.throwIfAborted();
      return withVector(essentia, mono, (v) => essentia.KeyExtractor(v) as EssentiaKeyNative);
    },
    toResult: ({ key, scale, strength }) => ({
      tonic: toTonic(key),
      mode: scale === "minor" ? "minor" : "major",
      confidence: Math.min(1, Math.max(0, strength)),
    }),
  });

export function registerEssentiaAnalyzers(): void {
  registerAnalyzer({ ...beatsInfo, kind: "beats" }, () => essentiaBeatsAnalyzer());
  registerAnalyzer({ ...keyInfo, kind: "key" }, () => essentiaKeyAnalyzer());
}

// worker.ts: create by id with no options, run, dispose.
import { createAnalyzer } from "@audiorective/analysis";
import type { PCMData } from "@audiorective/core";
import { registerEssentiaAnalyzers } from "./essentia";

registerEssentiaAnalyzers();
type Reply = { type: "done"; bpm: number; tonic: string; mode: string } | { type: "error"; message: string };
const post = (message: Reply): void => postMessage(message); // typed, no cast of `self`

self.onmessage = async (event: MessageEvent<PCMData>) => {
  const beats = await createAnalyzer("beats/essentia"); // no `ort`: there is no ONNX model
  const key = await createAnalyzer("key/essentia");
  try {
    const tempo = await beats(event.data);
    const found = await key(event.data);
    post({ type: "done", bpm: tempo.bpm ?? 0, tonic: found.tonic, mode: found.mode });
  } catch (error) {
    post({ type: "error", message: String(error) });
  } finally {
    await beats.dispose(); // frees the Essentia instances; the next call makes new ones from the same wasm
    await key.dispose();
  }
};
```

### 4. Combine analyzers

`withOptions(analyzer, defaults | adjust)` gives every call default options. `fallbackAnalyzer(primary, fallback)` is "the server first, the built-in if it fails". `fallback` is an analyzer, or a function that makes one on first need. Both return a `DescribedAnalyzer`. An analyzer that sends the audio to a server must send it untouched: declare `sampleRate: "native"` and read `source` instead of `mono`.

```typescript fragment: needs a server and onnxruntime-web, which the doc check does not provide
import * as ort from "onnxruntime-web/wasm";
import { createAnalyzer, fallbackAnalyzer, withOptions, type DescribedAnalyzer } from "@audiorective/analysis";

declare const serverBeats: DescribedAnalyzer<"beats">; // e.g. defineAnalyzer("beats", { sampleRate: "native", ... }, ({ source }) => upload(source))

const beats = withOptions(
  fallbackAnalyzer(serverBeats, () => createAnalyzer("beats/beat-this-small0", { ort })),
  { onProgress: (fraction, stage) => console.log(stage, fraction) },
);
// beats(audio) asks the server and, if it is down, runs the built-in; dispose() releases both.
```

### 5. A new category

A result that fits no built-in kind (song sections, a transcription) is a category of your own. Say what its result is, register its gate, then write analyzers of it as for a built-in.

1. **The type.** Add it to `AnalysisResults` by declaration merging, as in the example below.
2. **The gate.** `defineAnalysisKind(kind, gate)` registers the checker every result of the kind passes and returns a **handle**. `gate(raw, ctx)` returns the result as a fresh value, or rejects it with `ctx.fail`. `ctx` is a `GateContext` with the checks `times`, `spans`, `number` and `string`.
3. **Use the handle.** Pass it where a kind goes: `httpAnalyzer`, `staticAnalyzer`, `defineAnalyzer`, `defineModelAnalyzer`, `registerAnalyzer`, `normalizeAnalysis` and `catalog`. Export it from the module that registers it and import it where you use it, so the registration runs first. A kind name used before its registration throws `TypeError`.

```typescript
import {
  catalog,
  createAnalyzer,
  defineAnalysisKind,
  defineAnalyzer,
  httpAnalyzer,
  normalizeAnalysis,
  registerAnalyzer,
} from "@audiorective/analysis";

declare module "@audiorective/analysis" {
  interface AnalysisResults {
    segments: { readonly segments: readonly { start: number; end: number; label: string }[] };
  }
}

export const segmentsKind = defineAnalysisKind("segments", (raw, ctx) => {
  const { segments } = (raw ?? {}) as { segments?: unknown };
  const list = ctx.spans("segments", segments); // ascending and non-overlapping; bad times, overlaps and empty labels fail with the field named
  if (list.length > 0 && list[0]!.start !== 0) ctx.fail("segments[0].start", "must be 0: the segments cover the whole piece");
  return { segments: list };
});

const halves = defineAnalyzer(segmentsKind, { id: "segments/halves", name: "Two halves", license: "MIT", sampleRate: "native" }, ({ duration }) => ({
  segments: [
    { start: 0, end: duration / 2, label: "first half" },
    { start: duration / 2, end: duration, label: "second half" },
  ],
}));
registerAnalyzer({ id: "segments/halves", kind: segmentsKind, name: "Two halves", license: "MIT", sampleRate: "native" }, () => halves);

console.log(catalog(segmentsKind).map((info) => info.id)); // ["segments/halves"]
const same = await createAnalyzer("segments/halves"); // no model, so no options
const server = httpAnalyzer(segmentsKind, { url: "https://analysis.example/segments" }); // the server answers { version: 1, kind: "segments", result }
console.log(
  normalizeAnalysis(
    segmentsKind,
    {
      segments: [
        { start: 4, end: 8, label: "chorus" },
        { start: 0, end: 4, label: "verse" },
      ],
    },
    8,
  ),
  same.info.kind,
  server.info.id,
);
```
