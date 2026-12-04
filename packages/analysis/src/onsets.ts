/**
 * `@audiorective/analysis/onsets`: where sounds start (transients). Results are `OnsetsResult`. `ddcOnsetsAnalyzer` is the Dance Dance Convolution onset
 * detector (Donahue et al., ICML 2017; MIT) as a `DescribedAnalyzer<"onsets", DdcOnsetsNative>`. The model runs in the caller's `onnxruntime-web`. Its
 * download (checksum-verified), log-mel front end and peak picking are OpenMIRLab's `ddc-onset-infer` JavaScript entry, vendored unmodified under
 * `vendor/openmirlab/ddc-onset`; this entry adds the audio contract (`PCMData`, any rate, any channel count), the queue and the mapping to
 * `{ times }`. It has no DOM dependency, so it runs in a Worker. Write your own with `defineAnalyzer("onsets", ...)` from the root, or serve one with
 * `httpAnalyzer("onsets", ...)`.
 */

import { AnalysisRequestError, defineModelAnalyzer, type AnalyzerInfo, type DescribedAnalyzer, type ModelOptions, type NativeArray } from "./index";
import { BUILTIN } from "./catalog";
import { createDDCOnset, type DDCOptions } from "./vendor/openmirlab/ddc-onset/index.js";
import { lateFetch, modelFailure } from "./model-analyzer";
import { frames, madmomInstance, runMadmom, type MadmomOptions } from "./madmom";

export type { MadmomOptions } from "./madmom";

/** The built-in onset analyzers, default first (the same list as `catalog("onsets")` without your own). */
export const onsetsCatalog: readonly AnalyzerInfo[] = BUILTIN.onsets;

/** Options of `ddcOnsetsAnalyzer`: the `ModelOptions` every model-backed analyzer takes, plus the picking threshold. */
export interface DdcOnsetsOptions extends ModelOptions {
  /** The salience a peak needs to count as an onset, from 0 to 1; 0.20 (the upstream music setting) when absent. Lower finds more, fainter onsets. Out of range throws `RangeError` when the analyzer is created. */
  readonly threshold?: number;
}

/**
 * What DDC produced, untouched (`native()`): the onset salience per 10 ms frame and the picked onsets, including the padded tail frames
 * that lie past the end of the audio (the socket view drops those).
 */
export interface DdcOnsetsNative {
  /** Onset salience, one value from 0 to 1 per frame (`frames` is `ceil((samples + 512) / 441)` of the 44 100 Hz signal, `classes` is 1). A score, not a calibrated probability. */
  readonly salience: NativeArray;
  /** The frame indices the picker selected: local maxima of the smoothed curve whose unsmoothed salience reaches `threshold`. */
  readonly onsetFrames: readonly number[];
  /** `onsetFrames` in seconds (frame / 100); can lie past the end of the audio. */
  readonly onsets: readonly number[];
  /** Frames per second of `salience`. */
  readonly fps: 100;
  /** The threshold the picker used. */
  readonly threshold: number;
}

/** A DDC onset analyzer: a `DescribedAnalyzer<"onsets", DdcOnsetsNative>`. */
export type DdcOnsetsAnalyzer = DescribedAnalyzer<"onsets", DdcOnsetsNative>;

/**
 * Dance Dance Convolution as an onset analyzer: the times where a sound starts (drum hits, plucks, note attacks), a suggestion layer for slicing, not a
 * beat grid or a transcription. 1.3 MB model plus a 0.3 MB front-end table.
 *
 * Each call downmixes to mono, resamples to 44 100 Hz and hands the signal to one reusable OpenMIRLab `createDDCOnset` instance: it computes three log-mel
 * spectrograms (1024, 2048 and 4096-sample windows, 10 ms hop), runs the network once over the whole signal and picks the peaks of the salience curve. The model
 * and the front-end table are downloaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load);
 * later calls reuse them. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`.
 *
 * The network pads the end of its input, so it can report onsets past the end of the audio: `{ times }` drops them (`pastEnd: "clip"`), `native()` keeps them. Audio with no
 * samples gives no onsets. `onProgress(fraction, stage)` of a call reports the stages `"model"` (only while the first call downloads), `"frontend"` and
 * `"inference"`, each from 0 to 1. Aborting through `options.signal` rejects with the signal's reason; it takes effect between the stages and while the
 * front end runs in blocks, but not inside the synchronous picking or a running network. A model that cannot be fetched, whose checksum does not match or that cannot be
 * loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` without `modelSha256` throws a `TypeError` when the analyzer is
 * created; a custom model must take `features` of shape `[frames, 80, 3]` and return `salience` of shape `[frames]`, as `openmirlab/ddc-onset-onnx` does. The front-end table is always the pinned one.
 */
export function ddcOnsetsAnalyzer(options: DdcOnsetsOptions): DdcOnsetsAnalyzer {
  const { modelUrl, modelSha256, ort, executionProviders, threshold } = options;
  if (modelUrl !== undefined && !modelSha256) throw new TypeError("A custom modelUrl requires modelSha256");
  const vendorOptions: DDCOptions = {
    ort,
    fetch: options.fetch ?? lateFetch,
    ...(modelUrl === undefined ? {} : { model: { url: String(modelUrl), sha256: modelSha256! } }),
    ...(executionProviders === undefined ? {} : { executionProviders }),
    ...(threshold === undefined ? {} : { threshold }),
  };
  // Created now so an invalid option throws at creation. The entry downloads and verifies its assets lazily inside `analyze`, reloads them after
  // `dispose()` and retries after a failed load itself, so one instance serves every load.
  const detector = createDDCOnset(vendorOptions);
  const info = BUILTIN.onsets.find((entry) => entry.id === "onsets/ddc")!;
  const used = threshold ?? 0.2;

  return defineModelAnalyzer<"onsets", typeof detector, DdcOnsetsNative>(
    "onsets",
    { ...info, pastEnd: "clip" },
    {
      load: () => detector,
      release: (instance) => instance.dispose(),
      async run(instance, audio, { signal, onProgress }) {
        if (audio.mono.length === 0)
          return { salience: { data: new Float32Array(0), frames: 0, classes: 1 }, onsetFrames: [], onsets: [], fps: 100, threshold: used };
        try {
          const done = await instance.analyze(audio.mono, { signal, onProgress: ({ stage, fraction }) => onProgress(fraction, stage) });
          return {
            salience: { data: done.salience, frames: done.salience.length, classes: 1 },
            onsetFrames: done.onsetFrames,
            onsets: done.onsets,
            fps: 100,
            threshold: done.threshold,
          };
        } catch (error) {
          throw modelFailure("DDC", signal, error, (message, status) => new AnalysisRequestError("onsets", message, { status, cause: error }));
        }
      },
      toResult: ({ onsets }) => ({ times: [...onsets] }),
    },
  );
}

/**
 * What madmom's onset detector produced, untouched (`native()`): the CNN's activation per 10 ms frame and the onsets its picker chose, including the padded tail frames
 * that lie past the end of the audio (the socket view drops those).
 */
export interface MadmomOnsetsNative {
  /** Onset activation, one value per frame (`frames` is `ceil(samples / 441)` of the 44 100 Hz signal, `classes` is 1). A network output, not a calibrated probability. */
  readonly activations: NativeArray;
  /** The picked onsets in seconds (frame / 100): madmom's default picker, activations of at least 0.5 with onsets combined within 30 ms. */
  readonly onsets: readonly number[];
  /** Frames per second of `activations`. */
  readonly frameRate: 100;
}

/** A madmom onset analyzer: a `DescribedAnalyzer<"onsets", MadmomOnsetsNative>`. */
export type MadmomOnsetsAnalyzer = DescribedAnalyzer<"onsets", MadmomOnsetsNative>;

/**
 * madmom's CNN onset detector as an onset analyzer: the times where a sound starts, an alternative to the default (`ddcOnsetsAnalyzer`) for comparison. 1.6 MB: the 1.2 MB
 * model and a 0.4 MB front-end table.
 *
 * **Non-commercial and opt-in.** The source is BSD and MIT, but the network is madmom's own weights, CC BY-NC-SA 4.0: for non-commercial use only. The entry is never a
 * default, nothing is downloaded until you call this factory and then analyze, and the factory throws `TypeError` unless `options.acceptNoncommercialLicense` is `true`,
 * the statement that you have read the licence and your use is non-commercial.
 *
 * Each call downmixes to mono, resamples to 44 100 Hz and hands the signal to one reusable OpenMIRLab `createMadmom` instance (`task: "onsets"`): it computes the three
 * log-mel spectrograms, runs the network over the whole signal and picks the peaks of its 100 fps activation. The files are downloaded, their SHA-256 checked and the
 * session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result
 * passes `normalizeAnalysis`. Audio shorter than 6 seconds rejects with `RangeError` before anything is downloaded (`info.minSeconds`).
 *
 * The network pads the end of its input, so it can report an onset past the end of the audio: `{ times }` drops it (`pastEnd: "clip"`), `native()` keeps it.
 * `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads), `"frontend"`, `"inference"` and `"decode"`. Aborting rejects with the signal's
 * reason; it takes effect between the stages, not inside the synchronous front end or a running network. A file that cannot be fetched, whose checksum does not match or that
 * cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` (the network only) needs `modelSha256`; `assets`
 * replaces every file.
 */
export function madmomOnsetsAnalyzer(options: MadmomOptions): MadmomOnsetsAnalyzer {
  const detector = madmomInstance("madmom onsets", "onsets", options);
  const info = BUILTIN.onsets.find((entry) => entry.id === "onsets/madmom")!;
  return defineModelAnalyzer<"onsets", typeof detector, MadmomOnsetsNative>(
    "onsets",
    { ...info, pastEnd: "clip" },
    {
      load: () => detector,
      release: (instance) => instance.dispose(),
      async run(instance, audio, run) {
        const done = await runMadmom("madmom onsets", "onsets", instance, audio, run);
        return { activations: frames(done.activations, 1), onsets: done.onsets, frameRate: done.frameRate };
      },
      toResult: ({ onsets }) => ({ times: [...onsets] }),
    },
  );
}
