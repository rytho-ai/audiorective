/**
 * `@audiorective/analysis/beat-this`: the Beat This! beat and downbeat tracker (CPJKU/beat_this, MIT) as an `Analyzer<"beats">`.
 * The model runs in the caller's `onnxruntime-web`; this entry holds the front end, the chunking and the peak picking, and has no DOM
 * dependency, so it runs in a Worker.
 */

import { resamplePCM, type PCMData } from "@audiorective/core";
import { AnalysisRequestError, normalizeAnalysis, type AnalysisResults, type AnalyzeOptions, type BeatsResult } from "./index";
import { CHUNK, FrameAssembler, chunkInput, chunkStarts } from "./beat-this/frames";
import { MEL_BANDS, MODEL_SAMPLE_RATE, logMelFrames, melFrameCount } from "./beat-this/mel";
import { dbnBeatsFromLogits } from "./beat-this/dbn";
import { beatsFromLogits } from "./beat-this/peaks";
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
  /** URL of the Beat This! ONNX model (`small0` or `final0`, see docs). Fetched on the first call and kept. */
  readonly modelUrl: string | URL;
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

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function downloadModel(url: string | URL, send: typeof fetch, signal: AbortSignal | undefined, report: (fraction: number) => void) {
  let response: Response;
  try {
    response = await send(url, { signal });
  } catch (cause) {
    if (signal?.aborted) throw signal.reason;
    throw new AnalysisRequestError("beats", `Beat This! model request failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
  if (!response.ok) throw new AnalysisRequestError("beats", `Beat This! model server answered HTTP ${response.status}.`, { status: response.status });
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
    throw new AnalysisRequestError("beats", `Beat This! model download failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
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
  return resamplePCM({ channels: [mono], sampleRate }, MODEL_SAMPLE_RATE).channels[0];
}

/**
 * Beat This! as an analyzer: beats and downbeats of the audio, a `bpm` and `tempoCandidates` read from the gaps between beats.
 *
 * Each call downmixes to mono, resamples to 22 050 Hz, computes the log-mel spectrogram and runs the model over 30 s chunks the way
 * the reference implementation does. The model is fetched and the session created on the first call (and again after `dispose()`
 * or a failed load); later calls reuse them. Calls run one after the other. The result passes `normalizeAnalysis`.
 *
 * `options.onProgress` of a call replaces the creation-time `onProgress` for that call. `postprocessing` works the same way: `"peaks"` (default) or `"dbn"`, per call or as the creation-time default; the model run is the same, only the last step differs. Aborting through `options.signal` rejects with the signal's reason; it takes effect between chunks (one network run, a few seconds at most).
 * A model that cannot be fetched rejects with `AnalysisRequestError`. The model must take `spect` of shape `[batch, frames, 128]` with a free frame
 * count and return the beat logits first and the downbeat logits second, as the OpenMIRLab models on Hugging Face (`openmirlab/beat-this-onnx`) and those built by `scripts/convert-beat-this.md` do.
 */
export function beatThisAnalyzer(options: BeatThisOptions): BeatThisAnalyzer {
  const { modelUrl, ort, executionProviders = ["wasm"] } = options;
  let loading: Promise<BeatThisSession> | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const session = (signal: AbortSignal | undefined, onProgress: BeatThisOptions["onProgress"]): Promise<BeatThisSession> => {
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

  const run = async (audio: PCMData, analyzeOptions?: BeatThisAnalyzeOptions): Promise<BeatsResult> => {
    const signal = analyzeOptions?.signal;
    const onProgress = analyzeOptions?.onProgress ?? options.onProgress;
    signal?.throwIfAborted();
    const duration = (audio.channels[0]?.length ?? 0) / audio.sampleRate;
    const model = await session(signal, onProgress);
    signal?.throwIfAborted();

    const samples = modelSignal(audio);
    const frames = melFrameCount(samples.length);
    const spect = new Float32Array(frames * MEL_BANDS);
    for (let from = 0; from < frames; from += CHUNK) {
      const to = Math.min(frames, from + CHUNK);
      spect.set(logMelFrames(samples, from, to), from * MEL_BANDS);
      onProgress?.({ stage: "spectrogram", fraction: to / frames });
      await nextTask();
      signal?.throwIfAborted();
    }
    if (frames === 0) onProgress?.({ stage: "spectrogram", fraction: 1 });

    const assembler = new FrameAssembler(frames);
    const starts = chunkStarts(frames);
    for (let i = 0; i < starts.length; i++) {
      const { rows, data } = chunkInput(spect, frames, starts[i]);
      const feeds = { [model.inputNames[0]]: new ort.Tensor("float32", data, [1, rows, MEL_BANDS]) } as Record<string, never>;
      const out = await model.run(feeds);
      assembler.add(starts[i], out[model.outputNames[0]].data, out[model.outputNames[1]].data);
      onProgress?.({ stage: "inference", fraction: (i + 1) / starts.length });
      await nextTask();
      signal?.throwIfAborted();
    }

    const postprocessing = analyzeOptions?.postprocessing ?? options.postprocessing ?? "peaks";
    const { beats, downbeats } = (postprocessing === "dbn" ? dbnBeatsFromLogits : beatsFromLogits)(assembler.beat, assembler.downbeat);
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

  const analyzer: BeatThisAnalyzer = Object.assign(
    (audio: PCMData, analyzeOptions?: BeatThisAnalyzeOptions) => {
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
