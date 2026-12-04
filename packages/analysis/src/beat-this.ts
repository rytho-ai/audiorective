/**
 * `@audiorective/analysis/beat-this`: the Beat This! beat and downbeat tracker (CPJKU/beat_this, MIT) as an `Analyzer<"beats">`.
 * The model runs in the caller's `onnxruntime-web`. The model download (checksum-verified), front end, chunking and post-processing are
 * OpenMIRLab's `beat-this-infer` JavaScript entry, vendored unmodified under `vendor/openmirlab/beat-this`; this entry adds the
 * audio contract (`PCMData`, any rate, any channel count), the queue, the tempo candidates and the result checks. It has no DOM
 * dependency, so it runs in a Worker.
 */

import type { PCMData } from "@audiorective/core";
import { AnalysisRequestError, normalizeAnalysis, type AnalysisResults, type AnalyzeOptions, type BeatsResult } from "./index";
import { createBeatThis, type BeatThisOptions as VendorOptions } from "./vendor/openmirlab/beat-this/index.js";
import { lateFetch, modelFailure, modelSignal, serialQueue } from "./model-analyzer";
import { tempoCandidates } from "./beat-this/tempo";

/** A model output as `onnxruntime-web` returns it; only the data is read. */
export interface BeatThisTensor {
  readonly data: ArrayLike<number>;
}

/** The part of an `onnxruntime-web` `InferenceSession` this entry uses. */
export interface BeatThisSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, never>): Promise<Record<string, BeatThisTensor>>;
  release?(): Promise<void>;
}

/**
 * The part of the `onnxruntime-web` module this entry uses, so the package needs no dependency on it. Pass the module itself:
 * `import * as ort from "onnxruntime-web"`.
 */
export interface BeatThisOrt {
  readonly InferenceSession: {
    create(model: Uint8Array, options?: { executionProviders?: string[] }): Promise<BeatThisSession>;
  };
  readonly Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
}

/** Where the work is: loading the model, computing the spectrogram or running the network. */
export type BeatThisStage = "model" | "spectrogram" | "inference";

/** A progress report of `beatThisAnalyzer`. */
export interface BeatThisProgress {
  /** The stage that is running. */
  readonly stage: BeatThisStage;
  /** Progress of that stage, from 0 to 1. `model` reports only while the first call downloads the model. */
  readonly fraction: number;
}

/**
 * How the beat and downbeat logits become times. `"peaks"` picks the local maxima above one half (fast, no musical model);
 * `"dbn"` decodes them with madmom's dynamic Bayesian network, a model of bar position and tempo (steadier beats and downbeats,
 * especially when the tempo drifts; under half a second for a 5-minute track).
 */
export type BeatThisPostprocessing = "peaks" | "dbn";

/** Options of `beatThisAnalyzer`. */
export interface BeatThisOptions {
  /** The pinned model to use: `"small0"` (default, 8 MB) or `"final0"` (78 MB). Downloaded from Hugging Face on the first call and kept; its SHA-256 is checked before a session is created. */
  readonly model?: "small0" | "final0";
  /** URL of a model file to use instead of the pinned download (a mirror, or a copy served from your own origin). Requires `modelSha256`. */
  readonly modelUrl?: string | URL;
  /** Lowercase hex SHA-256 of the file at `modelUrl`; required with it, and checked before a session is created. */
  readonly modelSha256?: string;
  /** The `onnxruntime-web` module. Choose its wasm path and thread count on `ort.env.wasm` before the first call. */
  readonly ort: BeatThisOrt;
  /** Called while the analysis runs; at least once per stage. */
  readonly onProgress?: (progress: BeatThisProgress) => void;
  /** Default post-processing of every call; `"peaks"` when absent. */
  readonly postprocessing?: BeatThisPostprocessing;
  /** The `fetch` to use for the model; defaults to the global one. */
  readonly fetch?: typeof fetch;
  /** ONNX execution providers; default `["wasm"]`. */
  readonly executionProviders?: string[];
}

/** Options of one `beatThisAnalyzer` call: the socket's `signal` plus this call's own progress callback. */
export interface BeatThisAnalyzeOptions extends AnalyzeOptions {
  /**
   * Progress of this call only. When given it replaces `BeatThisOptions.onProgress` for the call (the creation-time callback does not
   * fire as well), so a queue of calls can each report to their own handler. If this call is the one that downloads the model, the
   * `model` stage reports here too.
   */
  readonly onProgress?: (progress: BeatThisProgress) => void;
  /** Post-processing of this call only; replaces `BeatThisOptions.postprocessing`. */
  readonly postprocessing?: BeatThisPostprocessing;
}

/** An analyzer of kind `beats` that also owns the loaded model. */
export type BeatThisAnalyzer = ((audio: PCMData, options?: BeatThisAnalyzeOptions) => Promise<AnalysisResults["beats"]>) & {
  /** Releases the model session. A later call loads the model again. */
  dispose(): Promise<void>;
};

/** The vendored entry names the peak picker `"minimal"`; this package kept `"peaks"`. */
function toModelPostprocessing(value: BeatThisPostprocessing): "minimal" | "dbn" {
  if (value === "peaks") return "minimal";
  if (value === "dbn") return "dbn";
  throw new RangeError('postprocessing must be "peaks" or "dbn"');
}

/**
 * Beat This! as an analyzer: beats and downbeats of the audio, a `bpm` and `tempoCandidates` read from the gaps between beats.
 *
 * Each call downmixes to mono, resamples to 22 050 Hz and hands the signal to one reusable OpenMIRLab `createBeatThis` instance: it computes the
 * log-mel spectrogram and runs the model over 30 s chunks the way the reference implementation does. The model is downloaded, its SHA-256
 * checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and
 * `dispose()` run one after the other. The result passes `normalizeAnalysis`.
 *
 * `options.onProgress` of a call replaces the creation-time `onProgress` for that call. `postprocessing` works the same way: `"peaks"` (default) or `"dbn"`, per call or as the creation-time default; the model run is the same, only the last step differs.
 * Aborting through `options.signal` rejects with the signal's reason; it takes effect between chunks (one network run, a few seconds at most). The DBN
 * runs synchronously, so an abort that arrives during it takes effect when it ends (under half a second for a 5-minute track).
 * A model that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is
 * created from unverified bytes. `modelUrl` without `modelSha256` throws a `TypeError` when the analyzer is created. A custom model must take `spect` of
 * shape `[batch, frames, 128]` with a free frame count and return `beat` and `downbeat` logits, as the OpenMIRLab models on Hugging Face
 * (`openmirlab/beat-this-onnx`) do.
 */
export function beatThisAnalyzer(options: BeatThisOptions): BeatThisAnalyzer {
  const { model, modelUrl, modelSha256, ort, executionProviders } = options;
  const vendorOptions: VendorOptions = {
    ort: ort as unknown as VendorOptions["ort"],
    postprocessing: toModelPostprocessing(options.postprocessing ?? "peaks"),
    fetch: options.fetch ?? lateFetch,
    onProgress: options.onProgress,
    ...(model === undefined ? {} : { model }),
    ...(modelUrl === undefined ? {} : { modelUrl }),
    ...(modelSha256 === undefined ? {} : { modelSha256 }),
    ...(executionProviders === undefined ? {} : { executionProviders }),
  };
  const tracker = createBeatThis(vendorOptions);
  const enqueue = serialQueue();

  const run = async (audio: PCMData, analyzeOptions?: BeatThisAnalyzeOptions): Promise<BeatsResult> => {
    const signal = analyzeOptions?.signal;
    signal?.throwIfAborted();
    const postprocessing = analyzeOptions?.postprocessing === undefined ? undefined : toModelPostprocessing(analyzeOptions.postprocessing);
    const duration = (audio.channels[0]?.length ?? 0) / audio.sampleRate;
    const samples = modelSignal(audio);
    let beats: number[] = [];
    let downbeats: number[] = [];
    if (samples.length > 0) {
      try {
        ({ beats, downbeats } = await tracker.analyze(samples, { signal, onProgress: analyzeOptions?.onProgress, postprocessing }));
      } catch (error) {
        throw modelFailure("Beat This!", signal, error, (message, status) => new AnalysisRequestError("beats", message, { status, cause: error }));
      }
    }
    const clamp = (times: number[]) => times.map((time) => Math.min(time, duration));
    const candidates = tempoCandidates(beats);
    const raw: { beats: number[]; downbeats: number[]; bpm?: number; tempoCandidates?: typeof candidates } = {
      beats: clamp(beats),
      downbeats: clamp(downbeats),
    };
    if (candidates.length > 0) {
      raw.bpm = candidates[0].bpm;
      raw.tempoCandidates = candidates;
    }
    return normalizeAnalysis("beats", raw, duration);
  };

  return Object.assign((audio: PCMData, analyzeOptions?: BeatThisAnalyzeOptions) => enqueue(() => run(audio, analyzeOptions)), {
    dispose: () => enqueue(() => tracker.dispose()),
  });
}
