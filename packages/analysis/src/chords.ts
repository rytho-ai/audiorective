/**
 * `@audiorective/analysis/chords`: which chord sounds when. Results are `ChordsResult`: stretches of the audio, each with a label in Harte syntax.
 * `lvChordiaAnalyzer` is LV-Chordia (Music X Lab; MIT), an ensemble of five networks with a 301-label vocabulary (triads, sevenths, extensions, inversions and
 * no-chord), as a `DescribedAnalyzer<"chords", LvChordiaNative>`. The networks run in the caller's `onnxruntime-web`. Its download (checksum-verified), tuning
 * estimate, constant-Q front end, Soxr resampling and HMM decoding are OpenMIRLab's `lv-chordia` JavaScript entry, vendored unmodified under
 * `vendor/openmirlab/lv-chordia`; this entry adds the audio contract (`PCMData`, any rate, any channel count), the queue and the mapping to
 * `{ segments, vocabulary }`, and ships the Soxr resampler the entry needs. `chordLabel` turns a Harte label into the form a screen shows. It has no DOM dependency,
 * so it runs in a Worker. Write your own with `defineAnalyzer("chords", ...)` from the root, or serve one with `httpAnalyzer("chords", ...)`.
 */

import {
  AnalysisRequestError,
  defineModelAnalyzer,
  type AnalyzerInfo,
  type DescribedAnalyzer,
  type ModelOptions,
  type NativeArray,
  type SoxrOptions,
} from "./index";
import { BUILTIN } from "./catalog";
import { ARTIFACTS, createLVChordia, type Artifacts } from "./vendor/openmirlab/lv-chordia/index.js";
import { lateFetch, modelFailure } from "./model-analyzer";
import { frames, madmomInstance, runMadmom, type MadmomOptions } from "./madmom";

export type { MadmomOptions } from "./madmom";

export { chordLabel } from "./chord-label";

/** The built-in chord analyzers, default first (the same list as `catalog("chords")` without your own). */
export const chordsCatalog: readonly AnalyzerInfo[] = BUILTIN.chords;

/** Options of `lvChordiaAnalyzer`: the `ModelOptions` every model-backed analyzer takes, plus where the Soxr resampler comes from. */
export interface LvChordiaOptions extends ModelOptions {
  /** Where the Soxr resampler comes from when the copy the package ships cannot be reached (see `SoxrOptions`). */
  readonly soxr?: SoxrOptions;
}

/** One stretch as LV-Chordia's public form gives it: times rounded to two decimals. */
export interface LvPublicChord {
  readonly start_time: number;
  readonly end_time: number;
  readonly chord: string;
}

/** The six probability heads of the ensemble, in the order the networks have them. Each is frame-major: `data[t * classes + c]`. */
export interface LvChordiaProbabilities {
  /** The triad head: 73 classes. */
  readonly triad: NativeArray;
  /** The bass head: 13 classes. */
  readonly bass: NativeArray;
  /** The seventh head: 4 classes. */
  readonly seventh: NativeArray;
  /** The ninth head: 4 classes. */
  readonly ninth: NativeArray;
  /** The eleventh head: 3 classes. */
  readonly eleventh: NativeArray;
  /** The thirteenth head: 3 classes. */
  readonly thirteenth: NativeArray;
}

/**
 * What LV-Chordia produced, untouched (`native()`): the decoded chords at native precision and in the rounded public form, and the six probability heads. The last
 * stretch ends where the padded network output ends, usually a little past the end of the audio (the socket view cuts it).
 */
export interface LvChordiaNative {
  /** `[start, end, label]` per stretch in seconds, at the network's frame steps of 512 / 22 050 s; labels in Harte syntax; the last `end` is `analyzedDurationSeconds`. */
  readonly rawChords: readonly (readonly [number, number, string])[];
  /** `rawChords` with the times rounded to two decimals: the form the upstream Python package returns. */
  readonly chords: readonly LvPublicChord[];
  /** Ensemble-averaged probabilities of the six heads, as the networks returned them. Not calibrated, and not a confidence of the decoded chord. */
  readonly probabilities: LvChordiaProbabilities;
  /** Rows of every probability head. */
  readonly frames: number;
  /** Seconds per frame: 512 / 22 050. */
  readonly frameDurationSeconds: number;
  /** Seconds of audio that was analyzed (the 22 050 Hz signal). */
  readonly durationSeconds: number;
  /** `frames * frameDurationSeconds`: where the last chord ends. At least `durationSeconds`. */
  readonly analyzedDurationSeconds: number;
  /** The rate the networks read. */
  readonly sampleRate: 22050;
  /** The tuning offset in semitones the front end estimated from the audio (it selects one of 100 constant-Q plans). */
  readonly tuning: number;
  /** The chord dictionary the decoder used (the five-model submission dictionary of 301 states). */
  readonly dictionary: "submission";
}

/** An LV-Chordia analyzer: a `DescribedAnalyzer<"chords", LvChordiaNative>`. */
export type LvChordiaAnalyzer = DescribedAnalyzer<"chords", LvChordiaNative>;

/** The vocabulary name the socket view carries. */
const VOCABULARY = "lv-301";

/** The default Soxr wasm: the file the package ships beside this entry (copied there by the build; in the source tree it sits in the vendored folder). */
const BUNDLED_WASM = () => new URL("./vendor/openmirlab/lv-chordia/assets/soxr.wasm", import.meta.url).href;

/** The default Soxr loader, imported the first time a model loads. */
const BUNDLED_FACTORY = async (options: { wasmBinary: Uint8Array }): Promise<unknown> =>
  (await import("./vendor/openmirlab/lv-chordia/assets/soxr-factory.mjs")).default(options);

/**
 * LV-Chordia as a chord analyzer: which chord sounds when, as stretches of the audio labelled in Harte syntax from a 301-label vocabulary: major, minor, diminished,
 * augmented, suspended, sevenths, ninths, elevenths and thirteenths, first and later inversions (`"D:maj/3"`) and no chord (`"N"`). Chords are never reduced to major or
 * minor. 9.8 MB: the model, two small tables, the Soxr resampler and one tuning plan.
 *
 * Each call downmixes to mono, resamples to 22 050 Hz and hands the signal to one reusable OpenMIRLab `createLVChordia` instance: it estimates the tuning, computes
 * the constant-Q features (resampling with Soxr), runs the five networks as one ONNX model and decodes the chords with an HMM. The model, tables and resampler are
 * downloaded or loaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them.
 * Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`.
 *
 * The networks pad the end of their input, so the last stretch ends past the end of the audio: `{ segments }` cuts it at the end (`pastEnd: "clip"`), `native()` keeps
 * the padded endpoint. The decode is deterministic and has no confidence per chord (`probabilities` in `native()` are per-frame heads, not chord confidences).
 * The run is synchronous DSP between the stages, so run it in a Worker. `onProgress(fraction, stage)` of a call reports the stages `"model"` (only while the first
 * call loads), `"tuning"`, `"cqt"`, `"inference"` and `"decoding"`, each from 0 to 1. Aborting through `options.signal` rejects with the signal's reason; it takes effect
 * between the stages and downloads, not inside the synchronous front end or a running network. A model that cannot be fetched, whose checksum does not match or that
 * cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` without `modelSha256` throws a `TypeError` when the
 * analyzer is created; a custom model must take `cqt` and return the six heads `triad`, `bass`, `seventh`, `ninth`, `eleventh` and `thirteenth`, as `openmirlab/lv-chordia-onnx`
 * does. The tables are always the pinned ones.
 *
 * Audio with fewer than 2 samples at 22 050 Hz rejects with `RangeError`, a non-finite sample with `TypeError`, both before anything is downloaded. Silence and very
 * quiet audio were not part of what the model's JavaScript port was checked on and can decode differently from the Python reference; check such input yourself.
 */
export function lvChordiaAnalyzer(options: LvChordiaOptions): LvChordiaAnalyzer {
  const { modelUrl, modelSha256, ort, executionProviders, soxr } = options;
  if (modelUrl !== undefined && !modelSha256) throw new TypeError("A custom modelUrl requires modelSha256");
  if (soxr?.factory !== undefined && typeof soxr.factory !== "function") throw new TypeError("soxr.factory must be a function");
  const artifacts: Artifacts = modelUrl === undefined ? ARTIFACTS : { ...ARTIFACTS, model: { url: String(modelUrl), sha256: modelSha256! } };
  // Created now so an invalid option throws at creation. The entry downloads and verifies its assets lazily inside `analyze`, reloads them after
  // `dispose()` and retries after a failed load itself, so one instance serves every load.
  const chordia = createLVChordia({
    ort: ort as never,
    artifacts,
    fetch: options.fetch ?? lateFetch,
    soxrFactory: (soxr?.factory ?? BUNDLED_FACTORY) as never,
    soxrWasmUrl: soxr?.wasmUrl === undefined ? BUNDLED_WASM() : String(soxr.wasmUrl),
    ...(soxr?.wasmSha256 === undefined ? {} : { soxrWasmSha256: soxr.wasmSha256 }),
    ...(executionProviders === undefined ? {} : { executionProviders }),
  });
  const info = BUILTIN.chords.find((entry) => entry.id === "chords/lv-chordia")!;

  return defineModelAnalyzer<"chords", typeof chordia, LvChordiaNative>(
    "chords",
    { ...info, pastEnd: "clip" },
    {
      load: () => chordia,
      release: (instance) => instance.dispose(),
      async run(instance, audio, { signal, onProgress }) {
        const { mono } = audio;
        if (mono.length < 2) throw new RangeError("LV-Chordia needs audio with at least 2 samples at 22 050 Hz.");
        for (let i = 0; i < mono.length; i++)
          if (!Number.isFinite(mono[i])) throw new TypeError("LV-Chordia needs finite samples (no NaN or Infinity).");
        try {
          const done = await instance.analyze(mono, {
            signal,
            onProgress: ({ stage, fraction }) => {
              if (stage !== "complete") onProgress(fraction, stage);
            },
          });
          const heads = (data: Float32Array, classes: number): NativeArray => ({ data, frames: done.frames, classes });
          return {
            rawChords: done.rawChords,
            chords: done.chords,
            probabilities: {
              triad: heads(done.probabilities.triad, 73),
              bass: heads(done.probabilities.bass, 13),
              seventh: heads(done.probabilities.seventh, 4),
              ninth: heads(done.probabilities.ninth, 4),
              eleventh: heads(done.probabilities.eleventh, 3),
              thirteenth: heads(done.probabilities.thirteenth, 3),
            },
            frames: done.frames,
            frameDurationSeconds: done.frameDurationSeconds,
            durationSeconds: done.durationSeconds,
            analyzedDurationSeconds: done.analyzedDurationSeconds,
            sampleRate: done.sampleRate,
            tuning: done.tuning,
            dictionary: done.dictionary,
          };
        } catch (error) {
          throw modelFailure("LV-Chordia", signal, error, (message, status) => new AnalysisRequestError("chords", message, { status, cause: error }));
        }
      },
      toResult: ({ rawChords }) => ({
        segments: rawChords.map(([start, end, label]) => ({ start, end, label })),
        vocabulary: VOCABULARY,
      }),
    },
  );
}

/** One stretch as madmom's chord decoder gives it, in its Harte-syntax labels (`"A:maj"`, `"C#:min"`, `"N"`). */
export interface MadmomChord {
  readonly start: number;
  readonly end: number;
  readonly label: string;
}

/**
 * What madmom's chord recognizer produced, untouched (`native()`): the decoded chords on its 100 ms grid and the DeepChroma network's chroma. The last stretch ends where the
 * padded network output ends, usually a little past the end of the audio (the socket view cuts it).
 */
export interface MadmomChordsNative {
  /** `{ start, end, label }` per stretch in seconds, on a grid of 0.1 s; the 25 labels are the 12 major and 12 minor chords on the roots `A` to `G#` (`"A:maj"`, `"A#:min"`) and `"N"`. */
  readonly chords: readonly MadmomChord[];
  /** The DeepChroma network's 12 chroma activations per frame, from A (`frames` is `ceil(samples / 4410)`, `classes` is 12): independent sigmoids, not a chord posterior or the confidence of a chord. */
  readonly chroma: NativeArray;
  /** Frames per second of `chroma`. */
  readonly frameRate: 10;
}

/** A madmom chord analyzer: a `DescribedAnalyzer<"chords", MadmomChordsNative>`. */
export type MadmomChordsAnalyzer = DescribedAnalyzer<"chords", MadmomChordsNative>;

/** The vocabulary name of madmom's chord view: 12 major and 12 minor chords and no-chord. */
const MADMOM_VOCABULARY = "majmin-25";

/**
 * madmom's DeepChroma and CRF chord recognizer as a chord analyzer: major and minor chords and no-chord, an alternative to the default (`lvChordiaAnalyzer`) for comparison
 * when its 25 labels are enough. 2.3 MB: the network, a 0.2 MB front-end table and the learned CRF.
 *
 * **Non-commercial and opt-in.** The source is BSD and MIT, but the network and the CRF are madmom's own weights, CC BY-NC-SA 4.0: for non-commercial use only. The entry is
 * never a default, nothing is downloaded until you call this factory and then analyze, and the factory throws `TypeError` unless `options.acceptNoncommercialLicense` is `true`,
 * the statement that you have read the licence and your use is non-commercial.
 *
 * Each call downmixes to mono, resamples to 44 100 Hz and hands the signal to one reusable OpenMIRLab `createMadmom` instance (`task: "chords"`): it computes the context
 * spectrogram, runs the network for the chroma and decodes the chords with madmom's CRF. The view `{ segments, vocabulary: "majmin-25" }` keeps the labels in Harte syntax
 * (`chordLabel` shows them as `"A"`, `"Am"`). The files are downloaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a
 * failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`. Audio shorter than 6 seconds rejects with
 * `RangeError` before anything is downloaded (`info.minSeconds`).
 *
 * The last stretch ends past the end of the audio (the network pads its input): `{ segments }` cuts it at the end (`pastEnd: "clip"`), `native()` keeps the padded endpoint.
 * The decode is deterministic and has no confidence per chord. `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads), `"frontend"`,
 * `"inference"` and `"decode"`. Aborting rejects with the signal's reason; it takes effect between the stages, not inside the synchronous front end, a running network or the CRF.
 * A file that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes.
 * `modelUrl` (the network only) needs `modelSha256`; `assets` replaces every file.
 */
export function madmomChordsAnalyzer(options: MadmomOptions): MadmomChordsAnalyzer {
  const recognizer = madmomInstance("madmom chords", "chords", options);
  const info = BUILTIN.chords.find((entry) => entry.id === "chords/madmom")!;
  return defineModelAnalyzer<"chords", typeof recognizer, MadmomChordsNative>(
    "chords",
    { ...info, pastEnd: "clip" },
    {
      load: () => recognizer,
      release: (instance) => instance.dispose(),
      async run(instance, audio, run) {
        const done = await runMadmom("madmom chords", "chords", instance, audio, run);
        return { chords: done.chords, chroma: frames(done.chroma, 12), frameRate: done.frameRate };
      },
      toResult: ({ chords }) => ({ segments: chords.map(({ start, end, label }) => ({ start, end, label })), vocabulary: MADMOM_VOCABULARY }),
    },
  );
}
