/**
 * `@audiorective/analysis/key`: the musical key of the whole piece. Results are `KeyResult`. `skeyAnalyzer` is the S-KEY estimator (Deezer,
 * MIT, ICASSP 2025) as a `DescribedAnalyzer<"key", SkeyNative>`; `dspKeyAnalyzer` is the key finder with no model. The S-KEY model runs in the caller's
 * `onnxruntime-web`. Its download (checksum-verified) and network run are OpenMIRLab's `skey-infer` JavaScript entry, vendored unmodified
 * under `vendor/openmirlab/skey`; this entry adds the audio contract (`PCMData`, any rate, any channel count), the queue and the mapping of
 * the 24 probabilities to keys. It has no DOM dependency, so it runs in a Worker.
 */

import {
  AnalysisRequestError,
  defineAnalyzer,
  defineModelAnalyzer,
  type AnalyzerInfo,
  type DescribedAnalyzer,
  type KeyCandidate,
  type KeyMode,
  type KeyTonic,
  type ModelOptions,
  type NativeArray,
} from "./index";
import { BUILTIN } from "./catalog";
import { BRAW, scoreKeys, trackChroma } from "./dsp-key";
import { createSKey, type OrtLike } from "./vendor/openmirlab/skey/index.js";
import { lateFetch, modelFailure } from "./model-analyzer";
import { frames, madmomInstance, runMadmom, type MadmomOptions } from "./madmom";
import { KEY_LABELS } from "./vendor/openmirlab/madmom/index.js";

export type { MadmomOptions } from "./madmom";

/** The built-in key analyzers, default first (the same list as `catalog("key")` without your own). */
export const keyCatalog: readonly AnalyzerInfo[] = BUILTIN.key;

/** Options of `skeyAnalyzer`: the `ModelOptions` every model-backed analyzer takes (`modelUrl` replaces the pinned Hugging Face download). */
export type SkeyOptions = ModelOptions;

/** What S-KEY produced, untouched (`native()`). */
export interface SkeyNative {
  /** The 24 softmax probabilities in the S-KEY checkpoint order (12 major keys from A, then 12 minor keys from B; each list in the sharp spelling from that tonic up): `frames` is 1, `classes` is 24. */
  readonly probabilities: NativeArray;
}

/** An S-KEY analyzer: a `DescribedAnalyzer<"key", SkeyNative>`. */
export type SkeyAnalyzer = DescribedAnalyzer<"key", SkeyNative>;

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
 * `onProgress(fraction, stage)` of a call reports the stages `"model"` (only while the first call downloads the model) and `"inference"` (0 when it starts, 1 when it ends). Aborting through `options.signal` rejects with the signal's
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
    ...(modelUrl === undefined ? {} : { modelUrl: String(modelUrl) }),
    ...(modelSha256 === undefined ? {} : { modelSha256 }),
    ...(executionProviders === undefined ? {} : { executionProviders }),
  });
  const info = BUILTIN.key.find((entry) => entry.id === "key/s-key")!;

  return defineModelAnalyzer<"key", typeof estimator, SkeyNative>("key", info, {
    // The entry (created above, so an invalid option throws at creation) downloads and verifies the model lazily inside `analyze`, reloads it
    // after `dispose()` and retries after a failed load itself, so one instance serves every load.
    load: () => estimator,
    release: (instance) => instance.dispose(),
    async run(instance, audio, { signal, onProgress }) {
      if (audio.mono.length === 0) throw new RangeError("S-KEY needs audio with at least one sample");
      let native: Awaited<ReturnType<typeof estimator.analyze>>;
      try {
        native = await instance.analyze(audio.mono, { signal, onProgress: ({ stage, fraction }) => onProgress(fraction, stage) });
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

/** The number of candidate keys `dspKeyAnalyzer` lists in `scores`. */
const KEY_SCORES = 5;

/** What the DSP key finder produced, untouched (`native()`): the pitch-class profile and the correlation with every key. */
export interface DspKeyNative {
  /** The 12 pitch-class energies from C to B summed over the piece, scaled to a maximum of 1; `null` for digital silence. */
  readonly profile: Float64Array | null;
  /** All 24 keys by correlation, best first; empty for silence. */
  readonly ranked: readonly { readonly tonic: KeyTonic; readonly mode: KeyMode; readonly score: number }[];
}

/**
 * The built-in key analyzer with no model and no dependency (a pure-TypeScript front end, so it runs in a Worker). It sums the pitch-class energy of
 * the whole piece (spectral peaks of 0.19 s frames, a harmonic pitch class profile, a once-per-piece tuning correction) and correlates it with the 24
 * rotations of the Beatport major and minor profiles of Faraldo et al. (2017). `confidence` is the correlation of the best key, mapped from 0.4
 * to 0 and from 0.9 to 1; `scores` lists the five best keys by correlation. One key for the whole piece: a piece that modulates reads as its main key.
 * Silence returns `C` major with `confidence` 0. It works at the audio's own rate (id `"key/dsp"`). Calls yield to the event loop about every 25 ms, so
 * `options.signal` takes effect while it runs and rejects with the signal's reason; `options.onProgress(fraction)` reports 0 to 1 with no stage. Takes no
 * options and holds nothing: `dispose()` resolves at once.
 */
export function dspKeyAnalyzer(): DescribedAnalyzer<"key", DspKeyNative> {
  return defineAnalyzer<"key", DspKeyNative>("key", BUILTIN.key.find((entry) => entry.id === "key/dsp")!, {
    async run({ source }, { signal, onProgress }) {
      const profile = await trackChroma(source, {}, signal, (fraction) => onProgress(fraction));
      return { profile, ranked: profile ? scoreKeys(profile, BRAW) : [] };
    },
    toResult({ ranked }) {
      const best = ranked[0];
      if (!best) return { tonic: "C", mode: "major", confidence: 0 };
      const confidence = Math.min(1, Math.max(0, (best.score - 0.4) / 0.5));
      return { tonic: best.tonic, mode: best.mode, confidence, scores: ranked.slice(0, KEY_SCORES) };
    },
  });
}

/** What madmom's key network produced, untouched (`native()`): its label map and the 24 probabilities in that order. */
export interface MadmomKeyNative {
  /** madmom's own label for the best key, in its spelling (`"Bb major"`, `"A minor"`). */
  readonly key: string;
  /** Index of `key` in `labels` and in `probabilities`. */
  readonly keyIndex: number;
  /** The 24 softmax probabilities in madmom's order: the 12 major keys from A, then the 12 minor keys from A (`frames` is 1, `classes` is 24). Not the S-KEY order: index 12 is A minor. */
  readonly probabilities: NativeArray;
  /** madmom's 24 labels, one per probability, in its own spellings (flats for `Bb`, `Db`, `Eb` and `Ab`, sharps elsewhere). */
  readonly labels: readonly string[];
}

/** A madmom key analyzer: a `DescribedAnalyzer<"key", MadmomKeyNative>`. */
export type MadmomKeyAnalyzer = DescribedAnalyzer<"key", MadmomKeyNative>;

/** The sharp tonic of madmom's flat spellings. */
const SHARP_OF: Readonly<Record<string, KeyTonic>> = { Bb: "A#", Db: "C#", Eb: "D#", Ab: "G#" };

/** madmom's label (`"Bb major"`) as a key with a sharp tonic, or `undefined` for a label this package does not know. */
function parseMadmomKey(label: string): { readonly tonic: KeyTonic; readonly mode: KeyMode } | undefined {
  const [name, mode, ...rest] = label.split(" ");
  if (rest.length > 0 || (mode !== "major" && mode !== "minor")) return undefined;
  const tonic = SHARP_OF[name] ?? name;
  return isTonic(tonic) ? { tonic, mode } : undefined;
}

/** madmom's 24 keys by probability, best first, from its own label map. */
function rankMadmom(labels: readonly string[], probabilities: ArrayLike<number>): KeyCandidate[] {
  if (labels.length !== 24 || probabilities.length !== 24) throw new RangeError("madmom's key output must have 24 labels and 24 probabilities");
  return labels
    .map((label, i) => {
      const key = parseMadmomKey(label);
      if (!key) throw new RangeError(`madmom reported the key label "${label}", which this package cannot read`);
      return { ...key, score: probabilities[i] };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * madmom's genre-agnostic key CNN as a key analyzer: the key of the whole piece, an alternative to the default (`skeyAnalyzer`) for comparison. 3.2 MB: the model and a
 * 0.4 MB front-end table.
 *
 * **Non-commercial and opt-in.** The source is BSD and MIT, but the network is madmom's own weights, CC BY-NC-SA 4.0: for non-commercial use only. The entry is never a
 * default, nothing is downloaded until you call this factory and then analyze, and the factory throws `TypeError` unless `options.acceptNoncommercialLicense` is `true`, the
 * statement that you have read the licence and your use is non-commercial.
 *
 * Each call downmixes to mono, resamples to 44 100 Hz and runs madmom's network once over the whole signal through one reusable OpenMIRLab `createMadmom` instance (`task: "key"`).
 * The result is built from madmom's own label map (it is not S-KEY's: index 12 is A minor, and the flat spellings `Bb`, `Db`, `Eb` and `Ab` become the sharp tonics `A#`, `C#`,
 * `D#` and `G#`). `scores` lists all 24 keys by probability, best first; `confidence` is the probability of the best key. The files are downloaded, their SHA-256 checked and
 * the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result
 * passes `normalizeAnalysis`. Audio shorter than 6 seconds rejects with `RangeError` before anything is downloaded (`info.minSeconds`).
 *
 * `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads), `"frontend"`, `"inference"` and `"decode"`. Aborting rejects with the signal's reason;
 * it takes effect between the stages, not inside the synchronous front end or a running network. A file that cannot be fetched, whose checksum does not match or that cannot
 * be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` (the network only) needs `modelSha256`; `assets` replaces every file.
 */
export function madmomKeyAnalyzer(options: MadmomOptions): MadmomKeyAnalyzer {
  const estimator = madmomInstance("madmom key", "key", options);
  const info = BUILTIN.key.find((entry) => entry.id === "key/madmom")!;
  return defineModelAnalyzer<"key", typeof estimator, MadmomKeyNative>("key", info, {
    load: () => estimator,
    release: (instance) => instance.dispose(),
    async run(instance, audio, run) {
      const done = await runMadmom("madmom key", "key", instance, audio, run);
      const best = rankMadmom(KEY_LABELS, done.probabilities)[0];
      // The entry names its best key by its own label; accept it only when it is the key this table puts first.
      const named = parseMadmomKey(done.key);
      if (done.key !== KEY_LABELS[done.keyIndex] || named?.tonic !== best.tonic || named.mode !== best.mode)
        throw new RangeError(
          `madmom reported ${done.key} (index ${done.keyIndex}), which disagrees with its own probabilities (${best.tonic} ${best.mode})`,
        );
      return { key: done.key, keyIndex: done.keyIndex, probabilities: frames(done.probabilities, 24), labels: KEY_LABELS };
    },
    toResult({ probabilities, labels }) {
      const scores = rankMadmom(labels, probabilities.data);
      const best = scores[0];
      return { tonic: best.tonic, mode: best.mode, confidence: Math.min(1, Math.max(0, best.score)), scores };
    },
  });
}
