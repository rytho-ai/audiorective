/**
 * `@audiorective/analysis/beats`: beats, downbeats and tempo. Results are `BeatsResult`. `beatThisAnalyzer` is the Beat This! tracker
 * (CPJKU/beat_this, MIT) as a `ModelAnalyzer<"beats">`. The model runs in the caller's `onnxruntime-web`. The model download
 * (checksum-verified), front end, chunking and post-processing are OpenMIRLab's `beat-this-infer` JavaScript entry, vendored unmodified under
 * `vendor/openmirlab/beat-this`; this entry adds the audio contract (`PCMData`, any rate, any channel count), the queue, the tempo candidates
 * and the result checks. It has no DOM dependency, so it runs in a Worker. `fitBeatGrid` fits a steady grid to a beats result.
 */

import { AnalysisRequestError, defineModelAnalyzer, type AnalyzeOptions, type AnalyzerInfo, type ModelAnalyzer, type NativeArray } from "./index";
import { BUILTIN } from "./catalog";
import { createBeatThis, type BeatThisOptions as VendorOptions } from "./vendor/openmirlab/beat-this/index.js";
import { lateFetch, modelFailure } from "./model-analyzer";
import { tempoCandidates } from "./beat-this/tempo";

export { fitBeatGrid, type BeatGrid, type BeatGridOptions } from "./grid";

/** The built-in beat analyzers, default first (the same list as `catalog("beats")` without your own). */
export const beatsCatalog: readonly AnalyzerInfo[] = BUILTIN.beats;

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

/**
 * What Beat This! produced, untouched (`native()`): the logits per 20 ms frame and the beat and downbeat times of the post-processing, before
 * the socket view clamps them to the duration and adds tempo candidates.
 */
export interface BeatThisNative {
  /** Beat logits, one per frame (`frames` is the frame count, `classes` is 1). */
  readonly beatLogits: NativeArray;
  /** Downbeat logits, one per frame. */
  readonly downbeatLogits: NativeArray;
  /** Beat times in seconds as the post-processing found them; can lie slightly past the end. */
  readonly beats: readonly number[];
  /** Downbeat times in seconds as the post-processing found them. */
  readonly downbeats: readonly number[];
  /** Frames per second of the logits. */
  readonly fps: 50;
}

/** A Beat This! analyzer: a `ModelAnalyzer<"beats">` that also owns the loaded model and takes the staged progress and `postprocessing` per call. */
export type BeatThisAnalyzer = ModelAnalyzer<"beats", BeatThisNative, BeatThisAnalyzeOptions>;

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
  // Created now so an invalid option (a `modelUrl` without `modelSha256`) throws at creation. The entry downloads and verifies the model
  // lazily inside `analyze`, reloads it after `dispose()` and retries after a failed load itself, so one instance serves every load.
  const tracker = createBeatThis(vendorOptions);
  const info = BUILTIN.beats.find((entry) => entry.id === `beats/beat-this-${model ?? "small0"}`);
  if (!info) throw new RangeError('model must be "small0" or "final0"');
  const frames = (data: Float32Array): NativeArray => ({ data, frames: data.length, classes: 1 });

  return defineModelAnalyzer<"beats", typeof tracker, BeatThisNative, BeatThisAnalyzeOptions>("beats", info, {
    load: () => tracker,
    release: (instance) => instance.dispose(),
    async run(instance, audio, { signal, call }) {
      const postprocessing = call.postprocessing === undefined ? undefined : toModelPostprocessing(call.postprocessing);
      if (audio.mono.length === 0)
        return { beatLogits: frames(new Float32Array(0)), downbeatLogits: frames(new Float32Array(0)), beats: [], downbeats: [], fps: 50 };
      try {
        const done = await instance.analyze(audio.mono, { signal, onProgress: call.onProgress, postprocessing });
        return {
          beatLogits: frames(done.beatLogits),
          downbeatLogits: frames(done.downbeatLogits),
          beats: done.beats,
          downbeats: done.downbeats,
          fps: done.fps,
        };
      } catch (error) {
        throw modelFailure("Beat This!", signal, error, (message, status) => new AnalysisRequestError("beats", message, { status, cause: error }));
      }
    },
    toResult({ beats, downbeats }, { duration }) {
      const clamp = (times: readonly number[]) => times.map((time) => Math.min(time, duration));
      const candidates = tempoCandidates([...beats]);
      const raw: { beats: number[]; downbeats: number[]; bpm?: number; tempoCandidates?: typeof candidates } = {
        beats: clamp(beats),
        downbeats: clamp(downbeats),
      };
      if (candidates.length > 0) {
        raw.bpm = candidates[0].bpm;
        raw.tempoCandidates = candidates;
      }
      return raw;
    },
  });
}
