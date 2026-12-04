/**
 * `@audiorective/analysis/key`: the musical key of the whole piece. Results are `KeyResult`. `skeyAnalyzer` is the S-KEY estimator (Deezer,
 * MIT, ICASSP 2025) as a `ModelAnalyzer<"key">`; `dspKeyAnalyzer` is the key finder with no model. The S-KEY model runs in the caller's
 * `onnxruntime-web`. Its download (checksum-verified) and network run are OpenMIRLab's `skey-infer` JavaScript entry, vendored unmodified
 * under `vendor/openmirlab/skey`; this entry adds the audio contract (`PCMData`, any rate, any channel count), the queue and the mapping of
 * the 24 probabilities to keys. It has no DOM dependency, so it runs in a Worker.
 */

import type { PCMData } from "@audiorective/core";
import {
  AnalysisRequestError,
  defineModelAnalyzer,
  normalizeAnalysis,
  type AnalyzeOptions,
  type AnalyzerInfo,
  type DescribedAnalyzer,
  type KeyCandidate,
  type KeyMode,
  type KeyTonic,
  type ModelAnalyzer,
  type NativeArray,
} from "./index";
import { BUILTIN } from "./catalog";
import { durationOf } from "./socket";
import { BRAW, scoreKeys, trackChroma } from "./dsp-key";
import { createSKey, type OrtLike } from "./vendor/openmirlab/skey/index.js";
import { lateFetch, modelFailure } from "./model-analyzer";

/** The built-in key analyzers, default first (the same list as `catalog("key")` without your own). */
export const keyCatalog: readonly AnalyzerInfo[] = BUILTIN.key;

/** A model output as `onnxruntime-web` returns it; only the data is read. */
export interface SkeyTensor {
  readonly data: ArrayLike<number>;
}

/** The part of an `onnxruntime-web` `InferenceSession` this entry uses. */
export interface SkeySession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, never>): Promise<Record<string, SkeyTensor>>;
  release?(): Promise<void>;
}

/**
 * The part of the `onnxruntime-web` module this entry uses, so the package needs no dependency on it. Pass the module itself:
 * `import * as ort from "onnxruntime-web/wasm"`.
 */
export interface SkeyOrt {
  readonly InferenceSession: {
    create(model: Uint8Array, options?: { executionProviders?: string[] }): Promise<SkeySession>;
  };
  readonly Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
}

/** Where the work is: loading the model, or resampling and running the network. */
export type SkeyStage = "model" | "inference";

/** A progress report of `skeyAnalyzer`. */
export interface SkeyProgress {
  /** The stage that is running. */
  readonly stage: SkeyStage;
  /** Progress of that stage, from 0 to 1. `model` reports only while the first call downloads the model; `inference` reports 0 when it starts and 1 when it ends. */
  readonly fraction: number;
}

/** Options of `skeyAnalyzer`. */
export interface SkeyOptions {
  /** URL of an S-KEY ONNX model to use instead of the pinned Hugging Face download (a mirror, or a copy on your own origin). Requires `modelSha256`. */
  readonly modelUrl?: string | URL;
  /** Lowercase hex SHA-256 of the file at `modelUrl`; required with it. The default model's checksum is pinned. It is checked before a session is created. */
  readonly modelSha256?: string;
  /** The `onnxruntime-web` module. Choose its wasm path and thread count on `ort.env.wasm` before the first call. */
  readonly ort: SkeyOrt;
  /** Called while the analysis runs; at least once per stage. */
  readonly onProgress?: (progress: SkeyProgress) => void;
  /** The `fetch` to use for the model; defaults to the global one. */
  readonly fetch?: typeof fetch;
  /** ONNX execution providers; default `["wasm"]`. */
  readonly executionProviders?: string[];
}

/** Options of one `skeyAnalyzer` call: the socket's `signal` plus this call's own progress callback. */
export interface SkeyAnalyzeOptions extends AnalyzeOptions {
  /** Progress of this call only. When given it replaces `SkeyOptions.onProgress` for the call. If this call downloads the model, the `model` stage reports here too. */
  readonly onProgress?: (progress: SkeyProgress) => void;
}

/** What S-KEY produced, untouched (`native()`). */
export interface SkeyNative {
  /** The 24 softmax probabilities in the S-KEY checkpoint order (12 major keys from A, then 12 minor keys from B): `frames` is 1, `classes` is 24. */
  readonly probabilities: NativeArray;
}

/** An S-KEY analyzer: a `ModelAnalyzer<"key">` that also takes the staged progress per call. */
export type SkeyAnalyzer = ModelAnalyzer<"key", SkeyNative, SkeyAnalyzeOptions>;

/** The 24 outputs in the model's order: the 12 major keys from A, then the 12 minor keys from B (the order of the S-KEY checkpoint's `key_map`). Sharp spellings. */
const OUTPUT_KEYS: readonly { readonly tonic: KeyTonic; readonly mode: KeyMode }[] = [
  ...(["A", "A#", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#"] as const).map((tonic) => ({ tonic, mode: "major" as const })),
  ...(["B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#"] as const).map((tonic) => ({ tonic, mode: "minor" as const })),
];

const isTonic = (value: string): value is KeyTonic => OUTPUT_KEYS.some((key) => key.tonic === value);

/**
 * S-KEY as an analyzer: the key of the whole piece, from a 328 KB network (Deezer, ICASSP 2025, MIT).
 *
 * Each call downmixes to mono, resamples to 22 050 Hz and runs the network once over the whole signal through one reusable OpenMIRLab `createSKey`
 * instance (a variable-time-constant-Q front end is part of the graph). `scores` lists all 24 keys by the network's softmax probability, best first;
 * `confidence` is the probability of the best key. The model is downloaded, its SHA-256 checked and the session created on the first call (and
 * again after `dispose()` or a failed load); later calls reuse it. Calls and `dispose()` run one after the other. The result passes
 * `normalizeAnalysis`. Audio shorter than a second, or silence, still returns the network's reading; check `confidence`; audio with no samples rejects
 * with a `RangeError`.
 *
 * `options.onProgress` of a call replaces the creation-time `onProgress` for that call. Aborting through `options.signal` rejects with the signal's
 * reason; it takes effect before the run starts and after it ends, since a network run cannot be interrupted. A model that cannot be fetched, whose
 * checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl`
 * without `modelSha256` throws a `TypeError` when the analyzer is created. A custom model must take `audio` of shape `[1, samples]` (mono, 22 050 Hz,
 * free length) and return `probs`, 24 probabilities of shape `[1, 24]` in the order of the pinned model (see the OpenMIRLab `skey-infer` repository).
 */
export function skeyAnalyzer(options: SkeyOptions): SkeyAnalyzer {
  const { modelUrl, modelSha256, ort, executionProviders } = options;
  const estimator = createSKey({
    ort: ort as unknown as OrtLike,
    fetch: options.fetch ?? lateFetch,
    onProgress: options.onProgress,
    ...(modelUrl === undefined ? {} : { modelUrl: String(modelUrl) }),
    ...(modelSha256 === undefined ? {} : { modelSha256 }),
    ...(executionProviders === undefined ? {} : { executionProviders }),
  });
  const info = BUILTIN.key.find((entry) => entry.id === "key/s-key")!;

  return defineModelAnalyzer<"key", typeof estimator, SkeyNative, SkeyAnalyzeOptions>("key", info, {
    // The entry (created above, so an invalid option throws at creation) downloads and verifies the model lazily inside `analyze`, reloads it
    // after `dispose()` and retries after a failed load itself, so one instance serves every load.
    load: () => estimator,
    release: (instance) => instance.dispose(),
    async run(instance, audio, { signal, call }) {
      if (audio.mono.length === 0) throw new RangeError("S-KEY needs audio with at least one sample");
      let native: Awaited<ReturnType<typeof estimator.analyze>>;
      try {
        native = await instance.analyze(audio.mono, { signal, onProgress: call.onProgress });
      } catch (error) {
        throw modelFailure("S-KEY", signal, error, (message, status) => new AnalysisRequestError("key", message, { status, cause: error }));
      }
      const best = rank(native.probs)[0];
      // The entry reports its own tonic as a plain string; accept it only when it is a `KeyTonic` and names the key this table puts first.
      if (!isTonic(native.tonic) || native.tonic !== best.tonic || native.mode !== best.mode) {
        throw new RangeError(
          `S-KEY reported ${native.tonic} ${native.mode}, which disagrees with the 24-key order of this package (${best.tonic} ${best.mode})`,
        );
      }
      return { probabilities: { data: native.probs, frames: 1, classes: OUTPUT_KEYS.length } };
    },
    toResult({ probabilities }) {
      const scores = rank(probabilities.data);
      const best = scores[0];
      return { tonic: best.tonic, mode: best.mode, confidence: Math.min(1, Math.max(0, best.score)), scores };
    },
  });
}

/** The 24 keys by the network's softmax probability, best first. */
function rank(probabilities: ArrayLike<number>): KeyCandidate[] {
  return OUTPUT_KEYS.map((key, i) => ({ ...key, score: probabilities[i] })).sort((a, b) => b.score - a.score);
}

/** Options of `dspKeyAnalyzer`. */
export interface DspKeyAnalyzerOptions {
  /** Called while an analysis runs, with the fraction done from 0 to 1. */
  readonly onProgress?: (fraction: number) => void;
}

/** The number of candidate keys `dspKeyAnalyzer` lists in `scores`. */
const KEY_SCORES = 5;

/**
 * The built-in key analyzer with no model and no dependency (a pure-TypeScript front end, so it runs in a Worker). It sums the pitch-class energy of
 * the whole piece (spectral peaks of 0.19 s frames, a harmonic pitch class profile, a once-per-piece tuning correction) and correlates it with the 24
 * rotations of the Beatport major and minor profiles of Faraldo et al. (2017). `confidence` is the correlation of the best key, mapped from 0.4
 * to 0 and from 0.9 to 1; `scores` lists the five best keys by correlation. One key for the whole piece: a piece that modulates reads as its main key.
 * Silence returns `C` major with `confidence` 0. It works at the audio's own rate (id `"key/dsp"`). Calls yield to the event loop about every 25 ms, so
 * `options.signal` takes effect while it runs and rejects with the signal's reason. `options.onProgress` of a call replaces the creation-time one.
 */
export function dspKeyAnalyzer(options: DspKeyAnalyzerOptions = {}): DescribedAnalyzer<"key"> {
  const analyze = async (audio: PCMData, analyzeOptions?: { readonly signal?: AbortSignal; readonly onProgress?: (fraction: number) => void }) => {
    const signal = analyzeOptions?.signal;
    signal?.throwIfAborted();
    const chroma = await trackChroma(audio, {}, signal, analyzeOptions?.onProgress ?? options.onProgress);
    const duration = durationOf(audio);
    if (!chroma) return normalizeAnalysis("key", { tonic: "C", mode: "major", confidence: 0 }, duration);
    const ranked = scoreKeys(chroma, BRAW);
    const best = ranked[0];
    const confidence = Math.min(1, Math.max(0, (best.score - 0.4) / 0.5));
    return normalizeAnalysis("key", { tonic: best.tonic, mode: best.mode, confidence, scores: ranked.slice(0, KEY_SCORES) }, duration);
  };
  return Object.assign(analyze, { info: BUILTIN.key.find((entry) => entry.id === "key/dsp")! });
}
