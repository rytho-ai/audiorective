/**
 * `@audiorective/analysis/tags`: what a whole clip sounds like. Results are `TagsResult`: every label of a vocabulary with a score, no times.
 * `efficientAtAnalyzer` is EfficientAT (Schmid, Koutini and Widmer; MIT) in its mn04 size, trained on AudioSet, as a `DescribedAnalyzer<"tags", EfficientAtNative>`. The
 * model runs in the caller's `onnxruntime-web`. Its download (checksum-verified), pre-emphasis and log-mel front end and ranking are OpenMIRLab's `efficientat-infer`
 * JavaScript entry, vendored unmodified under `vendor/openmirlab/efficientat`; this entry adds the audio contract (`PCMData`, any rate, any channel count), the queue and
 * the mapping to `{ tags, vocabulary }`. It has no DOM dependency, so it runs in a Worker. Write your own with `defineAnalyzer("tags", ...)` from the root, or serve one
 * with `httpAnalyzer("tags", ...)`.
 */

import { AnalysisRequestError, defineModelAnalyzer, type AnalyzerInfo, type DescribedAnalyzer, type ModelOptions, type NativeArray } from "./index";
import { BUILTIN } from "./catalog";
import { ARTIFACTS, createEfficientAT, type Artifacts } from "./vendor/openmirlab/efficientat/index.js";
import { lateFetch, modelFailure } from "./model-analyzer";

/** The built-in tag analyzers, default first (the same list as `catalog("tags")` without your own). */
export const tagsCatalog: readonly AnalyzerInfo[] = BUILTIN.tags;

/** The sample rate EfficientAT reads; the audio is resampled to it for you. */
const RATE = 32000;

/** Options of `efficientAtAnalyzer`: the `ModelOptions` every model-backed analyzer takes, plus explicit padding. */
export interface EfficientAtOptions extends ModelOptions {
  /**
   * Pads audio shorter than this many seconds with silence at the end before tagging (EfficientAT was trained on 10 s clips, and a short clip can rank differently when
   * padded). Never done unless you set it, so by default the labels describe exactly the audio you passed. A value shorter than the audio rejects with `RangeError` on the call;
   * a non-positive or non-finite one throws `RangeError` when the analyzer is created.
   */
  readonly padToSeconds?: number;
}

/**
 * What EfficientAT produced, untouched (`native()`): scores and the embedding as the model returned them, and the vocabulary in its native order.
 * Index `i` of `scores`, `labels` and `mids` is the same class.
 */
export interface EfficientAtNative {
  /** The 527 AudioSet scores, one row (`frames` is 1, `classes` is 527). Independent sigmoid values, not a softmax and not calibrated: several can be high at once. */
  readonly scores: NativeArray;
  /** The 527 AudioSet class names, in the native order. */
  readonly labels: readonly string[];
  /** The 527 AudioSet MIDs (`"/m/09x0r"`), in the same order; unique. */
  readonly mids: readonly string[];
  /** The 384 pooled backbone features, one row (`frames` is 1, `classes` is 384). Unnormalized, not aligned to text. */
  readonly embedding: NativeArray;
  /** What the model was given: the samples of the 32 000 Hz input, of what the network read (with padding), the padding added and the `padToSeconds` used (`null` for none). */
  readonly audio: {
    readonly inputSamples: number;
    readonly modelSamples: number;
    readonly paddingSamples: number;
    readonly padToSeconds: number | null;
  };
  /** The SHA-256 of each file the result was computed from (model, front-end table, labels, MIDs). */
  readonly artifactSha256: { readonly model: string; readonly frontend: string; readonly labels: string; readonly mids: string };
}

/** An EfficientAT tag analyzer: a `DescribedAnalyzer<"tags", EfficientAtNative>`. */
export type EfficientAtAnalyzer = DescribedAnalyzer<"tags", EfficientAtNative>;

/** The vocabulary name the socket view carries. */
const VOCABULARY = "audioset-527";

/** The shortest input the network's front end accepts, in samples (more than this). */
const MIN_SAMPLES = 513;

/**
 * EfficientAT (mn04) as a tag analyzer: what the whole clip sounds like, as a score for each of the 527 AudioSet labels (instruments, voices, genres, noises).
 * There are no times and no single "this is a guitar track" verdict: several labels are high at once, and a score is not a probability. 4.0 MB: the model and three small tables.
 *
 * Each call downmixes to mono, resamples to 32 000 Hz and hands the signal to one reusable OpenMIRLab `createEfficientAT` instance, which computes the log-mel
 * features and runs the network once over the whole clip: no windowing, no padding unless you set `padToSeconds`. The model and tables are downloaded, their SHA-256 checked and the
 * session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The socket
 * view `{ tags, vocabulary: "audioset-527" }` lists all 527 labels, best first, with the MID as `id`.
 *
 * Audio with no samples, with fewer than 514 samples at 32 000 Hz after padding, or with a non-finite sample rejects with `RangeError` or `TypeError` before anything is
 * downloaded. `onProgress(fraction, stage)` of a call reports the stages `"model"` (only while the first call downloads), `"frontend"` and `"inference"`, each from 0 to 1.
 * Aborting through `options.signal` rejects with the signal's reason; it takes effect between the stages, not inside the synchronous front end or a running network.
 * A model that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes.
 * `modelUrl` without `modelSha256` throws a `TypeError` when the analyzer is created; a custom model must read `mel` of shape `[1, 128, frames]` and return `scores` (1 by 527)
 * and `embedding` (1 by 384), as `openmirlab/efficientat-onnx` does. The three tables are always the pinned ones.
 */
export function efficientAtAnalyzer(options: EfficientAtOptions): EfficientAtAnalyzer {
  const { modelUrl, modelSha256, ort, executionProviders, padToSeconds } = options;
  if (modelUrl !== undefined && !modelSha256) throw new TypeError("A custom modelUrl requires modelSha256");
  if (padToSeconds !== undefined && !(typeof padToSeconds === "number" && Number.isFinite(padToSeconds) && padToSeconds > 0))
    throw new RangeError(`padToSeconds must be a positive finite number of seconds, got ${String(padToSeconds)}`);
  const artifacts: Artifacts = modelUrl === undefined ? ARTIFACTS : { ...ARTIFACTS, model: { url: String(modelUrl), sha256: modelSha256! } };
  // Created now so an invalid option throws at creation. The entry downloads and verifies its assets lazily inside `analyze`, reloads them after
  // `dispose()` and retries after a failed load itself, so one instance serves every load.
  const tagger = createEfficientAT({
    ort: ort as never,
    artifacts,
    fetch: options.fetch ?? lateFetch,
    ...(executionProviders === undefined ? {} : { executionProviders }),
  });
  const info = BUILTIN.tags.find((entry) => entry.id === "tags/efficientat")!;

  return defineModelAnalyzer<"tags", typeof tagger, EfficientAtNative>("tags", info, {
    load: () => tagger,
    release: (instance) => instance.dispose(),
    async run(instance, audio, { signal, onProgress }) {
      const { mono } = audio;
      const modelSamples = padToSeconds === undefined ? mono.length : Math.max(mono.length, Math.round(padToSeconds * RATE));
      if (mono.length === 0) throw new RangeError("EfficientAT needs audio with at least one sample.");
      if (padToSeconds !== undefined && Math.round(padToSeconds * RATE) < mono.length)
        throw new RangeError(`padToSeconds (${padToSeconds} s) is shorter than the audio (${mono.length / RATE} s).`);
      if (modelSamples <= MIN_SAMPLES)
        throw new RangeError(
          `EfficientAT needs more than ${MIN_SAMPLES} samples at ${RATE} Hz (${(MIN_SAMPLES / RATE).toFixed(3)} s); pass padToSeconds to pad short audio.`,
        );
      for (let i = 0; i < mono.length; i++)
        if (!Number.isFinite(mono[i])) throw new TypeError("EfficientAT needs finite samples (no NaN or Infinity).");
      let assets = 0;
      try {
        const done = await instance.analyze(mono, {
          signal,
          ...(padToSeconds === undefined ? {} : { padToSeconds }),
          onProgress: ({ stage, asset, fraction }) => {
            if (stage === "download") {
              // Four files, one after the other: the download as a whole is the "model" stage.
              if (asset !== undefined && fraction === 1) assets++;
              onProgress(assets / 4, "model");
            } else onProgress(fraction, stage);
          },
        });
        return {
          scores: { data: done.scores, frames: 1, classes: done.scores.length },
          labels: done.labels,
          mids: done.mids,
          embedding: { data: done.embedding, frames: 1, classes: done.embedding.length },
          audio: {
            inputSamples: done.audio.inputSamples,
            modelSamples: done.audio.modelSamples,
            paddingSamples: done.audio.paddingSamples,
            padToSeconds: done.audio.padToSeconds,
          },
          artifactSha256: done.artifactSha256,
        };
      } catch (error) {
        throw modelFailure("EfficientAT", signal, error, (message, status) => new AnalysisRequestError("tags", message, { status, cause: error }));
      }
    },
    toResult: ({ scores, labels, mids }) => ({
      tags: labels.map((label, i) => ({ label, id: mids[i], score: scores.data[i] })),
      vocabulary: VOCABULARY,
    }),
  });
}
