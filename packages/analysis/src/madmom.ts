/**
 * Shared by the four madmom analyzers (`madmomOnsetsAnalyzer` in `/onsets`, `madmomBeatsAnalyzer` in `/beats`, `madmomKeyAnalyzer` in `/key`, `madmomChordsAnalyzer` in
 * `/chords`): the licence acknowledgement, the creation of one OpenMIRLab `createMadmom` instance and the mapping of its failures. madmom's source is BSD and MIT; the
 * neural models and the learned CRF it downloads are madmom's own weights, CC BY-NC-SA 4.0, for non-commercial use only. Nothing here downloads anything: an instance
 * fetches its task's files on the first analysis.
 */

import type { MadmomAssets, ModelOptions, NativeArray, NoncommercialAcknowledgement, PreparedAudio, RunOptions } from "./define";
import type { AnalysisKind } from "./socket";
import { AnalysisRequestError } from "./errors";
import { lateFetch, modelFailure } from "./model-analyzer";
import { createMadmom, MODELS, type MadmomEntry, type MadmomResult, type MadmomTask } from "./vendor/openmirlab/madmom/index.js";

/** Options of the four madmom factories: the `ModelOptions`, the licence acknowledgement and, optionally, every file of the task from your own origin. */
export interface MadmomOptions extends ModelOptions, NoncommercialAcknowledgement {
  /**
   * Every file of the task as `{ url, sha256 }`, in place of the pinned Hugging Face files; a complete replacement (see `MadmomAssets`). Not with `modelUrl`.
   */
  readonly assets?: MadmomAssets;
}

/** The sample rate every madmom task reads. */
export const MADMOM_SAMPLE_RATE = 44100;
/** The shortest audio a madmom task accepts, in seconds. */
export const MADMOM_MIN_SECONDS = 6;

/** The file of each task that `modelUrl` replaces: the network. The tables next to it are always the pinned ones. */
const NETWORK = { key: "key.onnx", onsets: "onset.onnx", chords: "deep-chroma.onnx", downbeats: "downbeats.onnx" } as const satisfies Record<
  MadmomTask,
  string
>;

/** The licence sentence every refusal carries. */
const LICENSE_NOTE =
  "madmom's models are CC BY-NC-SA 4.0 (non-commercial use only); pass acceptNoncommercialLicense: true to confirm you have read the licence and your use is non-commercial.";

/** Throws `TypeError` unless `options` carries `acceptNoncommercialLicense: true`. Runs before anything is created or fetched. */
export function requireAcknowledgement(what: string, options: { readonly acceptNoncommercialLicense?: unknown } | undefined): void {
  if (options?.acceptNoncommercialLicense !== true) throw new TypeError(`${what} needs the licence acknowledgement: ${LICENSE_NOTE}`);
}

/**
 * One madmom instance for `task` (created now, so an invalid option throws at creation; it fetches and verifies its files on the first analysis, reloads them after
 * `dispose()` and retries after a failed load itself).
 */
export function madmomInstance<T extends MadmomTask>(what: string, task: T, options: MadmomOptions): MadmomEntry<T> {
  requireAcknowledgement(what, options);
  const { ort, executionProviders, modelUrl, modelSha256, assets } = options;
  if (modelUrl !== undefined && assets !== undefined) throw new TypeError("Pass assets or modelUrl, not both");
  if (modelUrl !== undefined && !modelSha256) throw new TypeError("A custom modelUrl requires modelSha256");
  const files =
    assets ?? (modelUrl === undefined ? undefined : { ...MODELS[task], [NETWORK[task]]: { url: String(modelUrl), sha256: modelSha256! } });
  return createMadmom<T>({
    ort: ort as never,
    task,
    fetch: options.fetch ?? lateFetch,
    ...(files === undefined ? {} : { assets: files as never }),
    ...(executionProviders === undefined ? {} : { executionProviders }),
  });
}

/**
 * Runs `instance` on the prepared audio (44 100 Hz mono, at least six seconds) and returns what it produced. Failures become `AnalysisRequestError` of `kind`
 * (an abort rejects with the signal's reason); a non-finite sample throws `TypeError` before anything is downloaded.
 */
export async function runMadmom<T extends MadmomTask>(
  what: string,
  kind: AnalysisKind,
  instance: MadmomEntry<T>,
  audio: PreparedAudio,
  { signal, onProgress }: RunOptions,
): Promise<Extract<MadmomResult, { task: T }>> {
  const { mono } = audio;
  if (mono.length < MADMOM_MIN_SECONDS * MADMOM_SAMPLE_RATE)
    throw new RangeError(`${what} needs at least ${MADMOM_MIN_SECONDS} s of audio at 44 100 Hz.`);
  for (let i = 0; i < mono.length; i++) if (!Number.isFinite(mono[i])) throw new TypeError(`${what} needs finite samples (no NaN or Infinity).`);
  try {
    return await instance.analyze(mono, {
      signal,
      // The entry's "download" is the model stage of every analyzer here.
      onProgress: ({ stage, fraction }) => {
        if (stage !== "complete") onProgress(fraction, stage === "download" ? "model" : stage);
      },
    });
  } catch (error) {
    throw modelFailure("madmom", signal, error, (message, status) => new AnalysisRequestError(kind, message, { status, cause: error }));
  }
}

/** A model output as `{ data, frames, classes }`. */
export const frames = (data: Float32Array, classes: number): NativeArray => ({ data, frames: data.length / classes, classes });
