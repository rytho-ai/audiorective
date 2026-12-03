/**
 * `@audiorective/analysis/skey`: the S-KEY musical key estimator (Deezer, MIT, ICASSP 2025) as an `Analyzer<"key">`.
 * The model runs in the caller's `onnxruntime-web`; this entry holds the resampling, the model download and the mapping of the 24 outputs to keys, and has no
 * DOM dependency, so it runs in a Worker.
 */

import { resamplePCM, type PCMData } from "@audiorective/core";
import {
  AnalysisRequestError,
  normalizeAnalysis,
  type AnalysisResults,
  type AnalyzeOptions,
  type KeyCandidate,
  type KeyMode,
  type KeyTonic,
} from "./index";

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
  /** URL of the S-KEY ONNX model (see docs). Fetched on the first call and kept. */
  readonly modelUrl: string | URL;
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

/** An analyzer of kind `key` that also owns the loaded model. */
export type SkeyAnalyzer = ((audio: PCMData, options?: SkeyAnalyzeOptions) => Promise<AnalysisResults["key"]>) & {
  /** Releases the model session. A later call loads the model again. */
  dispose(): Promise<void>;
};

/** The sample rate the model reads. */
const MODEL_SAMPLE_RATE = 22050;

/** The 24 outputs in the model's order: the 12 major keys from A, then the 12 minor keys from B (the order of the S-KEY checkpoint's `key_map`). Sharp spellings. */
const OUTPUT_KEYS: readonly { readonly tonic: KeyTonic; readonly mode: KeyMode }[] = [
  ...(["A", "A#", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#"] as const).map((tonic) => ({ tonic, mode: "major" as const })),
  ...(["B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#"] as const).map((tonic) => ({ tonic, mode: "minor" as const })),
];

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function downloadModel(url: string | URL, send: typeof fetch, signal: AbortSignal | undefined, report: (fraction: number) => void) {
  let response: Response;
  try {
    response = await send(url, { signal });
  } catch (cause) {
    if (signal?.aborted) throw signal.reason;
    throw new AnalysisRequestError("key", `S-KEY model request failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
  if (!response.ok) throw new AnalysisRequestError("key", `S-KEY model server answered HTTP ${response.status}.`, { status: response.status });
  const total = Number(response.headers.get("content-length")) || 0;
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const parts: Uint8Array[] = [];
  let received = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      received += value.length;
      if (total) report(Math.min(1, received / total));
    }
  } catch (cause) {
    if (signal?.aborted) throw signal.reason;
    throw new AnalysisRequestError("key", `S-KEY model download failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
  const bytes = new Uint8Array(received);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/** The mono signal at the model rate: the mean of the channels, resampled with core's Kaiser-windowed sinc. */
function modelSignal(audio: PCMData): Float32Array {
  const { channels, sampleRate } = audio;
  const frames = channels[0]?.length ?? 0;
  let mono: Float32Array;
  if (channels.length === 1) mono = channels[0];
  else {
    mono = new Float32Array(frames);
    for (const channel of channels) for (let i = 0; i < frames; i++) mono[i] += channel[i];
    for (let i = 0; i < frames; i++) mono[i] /= channels.length;
  }
  return sampleRate === MODEL_SAMPLE_RATE ? mono : resamplePCM({ channels: [mono], sampleRate }, MODEL_SAMPLE_RATE).channels[0];
}

/**
 * S-KEY as an analyzer: the key of the whole piece, from a 328 KB network (Deezer, ICASSP 2025, MIT).
 *
 * Each call downmixes to mono, resamples to 22 050 Hz and runs the network once over the whole signal (a variable-time-constant-Q front end is part of the
 * graph). `scores` lists all 24 keys by the network's softmax probability, best first; `confidence` is the probability of the best key. The model is fetched
 * and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse it. Calls run one after the other. The result
 * passes `normalizeAnalysis`. Audio shorter than a second, or silence, still returns the network's reading; check `confidence`.
 *
 * `options.onProgress` of a call replaces the creation-time `onProgress` for that call. Aborting through `options.signal` rejects with the signal's reason; it
 * takes effect before the run starts and after it ends, since a network run cannot be interrupted. A model that cannot be fetched rejects with
 * `AnalysisRequestError`. The model must take `audio` of shape `[1, samples]` (mono, 22 050 Hz, free length) and return 24 probabilities of shape `[1, 24]`
 * in the order of `scripts/convert-skey.md`.
 */
export function skeyAnalyzer(options: SkeyOptions): SkeyAnalyzer {
  const { modelUrl, ort, executionProviders = ["wasm"] } = options;
  let loading: Promise<SkeySession> | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const session = (signal: AbortSignal | undefined, onProgress: SkeyOptions["onProgress"]): Promise<SkeySession> => {
    loading ??= (async () => {
      onProgress?.({ stage: "model", fraction: 0 });
      const bytes = await downloadModel(modelUrl, options.fetch ?? fetch, signal, (fraction) => onProgress?.({ stage: "model", fraction }));
      const created = await ort.InferenceSession.create(bytes, { executionProviders });
      onProgress?.({ stage: "model", fraction: 1 });
      return created;
    })();
    loading.catch(() => (loading = undefined));
    return loading;
  };

  const run = async (audio: PCMData, analyzeOptions?: SkeyAnalyzeOptions): Promise<AnalysisResults["key"]> => {
    const signal = analyzeOptions?.signal;
    const onProgress = analyzeOptions?.onProgress ?? options.onProgress;
    signal?.throwIfAborted();
    const duration = (audio.channels[0]?.length ?? 0) / audio.sampleRate;
    const model = await session(signal, onProgress);
    signal?.throwIfAborted();

    onProgress?.({ stage: "inference", fraction: 0 });
    await nextTask();
    signal?.throwIfAborted();
    const samples = modelSignal(audio);
    const feeds = { [model.inputNames[0]]: new ort.Tensor("float32", samples, [1, samples.length]) } as Record<string, never>;
    const out = await model.run(feeds);
    const probabilities = out[model.outputNames[0]].data;
    onProgress?.({ stage: "inference", fraction: 1 });
    signal?.throwIfAborted();

    const scores: KeyCandidate[] = OUTPUT_KEYS.map((key, i) => ({ ...key, score: probabilities[i] })).sort((a, b) => b.score - a.score);
    const best = scores[0];
    return normalizeAnalysis("key", { tonic: best.tonic, mode: best.mode, confidence: Math.min(1, Math.max(0, best.score)), scores }, duration);
  };

  const analyzer: SkeyAnalyzer = Object.assign(
    (audio: PCMData, analyzeOptions?: SkeyAnalyzeOptions) => {
      const result = queue.then(() => run(audio, analyzeOptions));
      queue = result.catch(() => undefined);
      return result;
    },
    {
      async dispose() {
        const pending = loading;
        loading = undefined;
        const model = await pending?.catch(() => undefined);
        await model?.release?.();
      },
    },
  );
  return analyzer;
}
