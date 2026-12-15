import { encodeWavBytes, type PCMData } from "@audiorective/core";
import { AnalysisRequestError, AnalysisResultError } from "./errors";
import { isRecord } from "./gate-context";
import type { PITCH_CLASSES } from "./builtin-gates";
import { resolveKind, runGate, type KindRef } from "./kinds";

export { AnalysisRequestError, AnalysisResultError };

export type { PCMData };

/** Onset (transient) times of a piece of audio. */
export interface OnsetsResult {
  /** Onset times in seconds of the source audio, ascending and unique. */
  readonly times: readonly number[];
}

/** Beat grid of a piece of audio. */
export interface BeatsResult {
  /** Beat times in seconds of the source audio, ascending and unique. */
  readonly beats: readonly number[];
  /** Times in seconds of the beats that start a bar; each one is also in `beats`. */
  readonly downbeats?: readonly number[];
  /** Tempo in beats per minute; finite and above 0. An analyzer that returns `tempoCandidates` sets it to the first candidate. */
  readonly bpm?: number;
  /**
   * Other readings of the tempo, most likely first: includes the double and the half of the main tempo, because a tracker often
   * counts at the wrong octave. Each `weight` is from 0 to 1 and weights do not increase along the list.
   */
  readonly tempoCandidates?: readonly TempoCandidate[];
}

/** One reading of the tempo: beats per minute and how likely it is, from 0 to 1. */
export interface TempoCandidate {
  /** Tempo in beats per minute; finite and above 0. */
  readonly bpm: number;
  /** Likelihood from 0 to 1; higher is more likely. */
  readonly weight: number;
}

/** A pitch class by name, with sharps: `"C"`, `"C#"`, `"D"`, `"D#"`, `"E"`, `"F"`, `"F#"`, `"G"`, `"G#"`, `"A"`, `"A#"`, `"B"`. */
export type KeyTonic = (typeof PITCH_CLASSES)[number];

/** The mode of a key. */
export type KeyMode = "major" | "minor";

/** One reading of the key and how well it fits. */
export interface KeyCandidate {
  /** The tonic, a pitch class name with sharps. */
  readonly tonic: KeyTonic;
  /** The mode. */
  readonly mode: KeyMode;
  /** Fit of this key; finite, larger is better. A probability for a model, a correlation for the built-in analyzer. Only the order across the list is portable. */
  readonly score: number;
}

/** The musical key of a piece of audio: one key for the whole piece. */
export interface KeyResult {
  /** The tonic, a pitch class name with sharps. A flat key is its sharp spelling: `"A#"` for B flat. */
  readonly tonic: KeyTonic;
  /** The mode. */
  readonly mode: KeyMode;
  /** How far to trust the key, from 0 to 1. Not a probability; 0 means no key could be found (silence). */
  readonly confidence: number;
  /** Other readings, best first; the first entry is the key above. Scores are finite and do not increase along the list. */
  readonly scores?: readonly KeyCandidate[];
}

/** Loudness and peak level of a piece of audio, measured as ITU-R BS.1770-4 defines them. Each value is `null` when it is undefined for the audio. */
export interface LoudnessResult {
  /** Gated integrated loudness in LUFS. `null` for silence and for audio shorter than one 400 ms block. */
  readonly integratedLUFS: number | null;
  /** True peak in dBTP: the highest level of the signal between the samples, from 4 times oversampling. At least `samplePeakDbFS`. `null` for digital silence. */
  readonly truePeakDbTP: number | null;
  /** Sample peak in dBFS: the highest absolute sample over all channels. `null` for digital silence. */
  readonly samplePeakDbFS: number | null;
}

/** One label of a tag vocabulary and how strongly the audio matches it. */
export interface Tag {
  /** The label, such as `"Guitar"`; non-empty. */
  readonly label: string;
  /** The label's stable identifier in its vocabulary (for AudioSet, the MID such as `"/m/0342h"`); non-empty and unique within a result. */
  readonly id: string;
  /** How strongly the audio matches, from 0 to 1. Each label is scored on its own (several can be high at once); not a calibrated probability. */
  readonly score: number;
}

/** Whole-clip labels of a piece of audio: what it sounds like (instruments, voices, genres), with no times. */
export interface TagsResult {
  /** Every label of the vocabulary, with its score, sorted by `score` from high to low (ties keep the vocabulary's order). */
  readonly tags: readonly Tag[];
  /** Names the label set the scores belong to, such as `"audioset-527"`; compare it before comparing scores across analyzers. */
  readonly vocabulary: string;
}

/** One stretch of the audio with one chord. */
export interface ChordSegment {
  /** Start in seconds of the source audio; at least 0 and before `end`. */
  readonly start: number;
  /** End in seconds of the source audio; after `start` and at most the audio duration. */
  readonly end: number;
  /**
   * The chord in Harte syntax (`root:quality(degrees)/bass`): `"C:maj"`, `"A:min7"`, `"D:maj/3"` (first inversion), `"N"` for no chord and `"X"` for a stretch
   * the analyzer could not label. Non-empty. Never flattened to major or minor: extensions and the bass note stay in the label. `chordLabel` from
   * `@audiorective/analysis/chords` turns it into the form a screen shows (`"C"`, `"Am7"`, `"D/F#"`).
   */
  readonly label: string;
}

/** The chords of a piece of audio over time: a chord for each stretch. */
export interface ChordsResult {
  /** The chord stretches in time order. They do not overlap and lie within the audio; gaps between them mean no label was given there. */
  readonly segments: readonly ChordSegment[];
  /** Names the label set the chords come from, such as `"lv-301"`; compare it before comparing chords across analyzers. */
  readonly vocabulary: string;
}

/** One frame of a pitch curve. */
export interface PitchFrame {
  /** Centre of the analysis window in seconds of the source audio: `index * hop`; at least 0 and at most the audio duration. */
  readonly time: number;
  /** The fundamental frequency in Hz (above 0), or `null` when the frame is unvoiced: silence, noise, or a clarity below the analyzer's threshold. */
  readonly hz: number | null;
  /** How periodic the frame is, from 0 (noise) to 1 (a clean tone). Also given for unvoiced frames, so a caller can apply its own threshold. */
  readonly clarity: number;
}

/** The fundamental frequency (F0) of a monophonic sound over time: one frame every `hop` seconds. */
export interface PitchResult {
  /** Seconds between frames: frame `i` is at `time = i * hop`. Above 0. */
  readonly hop: number;
  /** The frames in time order, from time 0 to the end of the audio. Empty for audio with no samples. */
  readonly frames: readonly PitchFrame[];
  /** The median of the voiced frames' `hz`; `null` when no frame is voiced. */
  readonly medianHz: number | null;
  /** The share of frames that are voiced, from 0 to 1; 0 for no frames. */
  readonly voicedRatio: number;
}

/**
 * Maps each analysis kind to the result an analyzer of that kind returns. Every time is in seconds of the source audio.
 * New kinds extend this interface; the socket itself does not change.
 */
export interface AnalysisResults {
  onsets: OnsetsResult;
  beats: BeatsResult;
  loudness: LoudnessResult;
  key: KeyResult;
  tags: TagsResult;
  chords: ChordsResult;
  pitch: PitchResult;
}

/**
 * The name of an analysis, a key of `AnalysisResults`. A kind of your own joins it by declaration merging, then `defineAnalysisKind` registers its gate:
 *
 * ```ts
 * declare module "@audiorective/analysis" {
 *   interface AnalysisResults {
 *     sections: { sections: { start: number; end: number; label: string }[] };
 *   }
 * }
 * ```
 */
export type AnalysisKind = keyof AnalysisResults;

/** Options every analyzer call accepts, the same for every analyzer. */
export interface AnalyzeOptions {
  /** Aborts the analysis; the returned promise then rejects with the platform `AbortError` (the signal's reason). */
  readonly signal?: AbortSignal;
  /**
   * Called as the analysis advances. `fraction` is the fraction done, 0 to 1 (not time remaining); within one `stage` it does not go down.
   * `stage` names the phase when the analyzer has several (Beat This!: `"model"`, `"spectrogram"`, `"inference"`; S-KEY: `"model"`, `"inference"`)
   * and is `undefined` when it has one. An analyzer that has nothing to report never calls it.
   */
  readonly onProgress?: (fraction: number, stage?: string) => void;
}

/** The socket: any function from audio to the result of kind `K` (a built-in, a wasm or ONNX wrapper, an HTTP plug). The minimal shape; see `DescribedAnalyzer` for what every analyzer in this package returns. */
export type Analyzer<K extends AnalysisKind> = (audio: PCMData, options?: AnalyzeOptions) => Promise<AnalysisResults[K]>;

/** What a catalog lists about one analyzer. Listing a catalog downloads nothing. */
export interface AnalyzerInfo<K extends AnalysisKind = AnalysisKind> {
  /** Unique id: the category and a name, such as `"beats/beat-this-small0"`. */
  readonly id: string;
  /** The category the analyzer belongs to. */
  readonly kind: K;
  /** Display name, such as `"Beat This! (small)"`. */
  readonly name: string;
  /** SPDX licence of what runs: for a model, the weights' licence (it can differ from the code's). */
  readonly license: string;
  /** False when the licence forbids commercial use (for example CC BY-NC-SA weights). */
  readonly commercialUse: boolean;
  /**
   * True when using it obliges the product to release its own source under the licence (AGPL, GPL). Absent or false otherwise (none of the built-ins is copyleft).
   * Not the same as `commercialUse`: an AGPL analyzer may be used commercially, in a product that is itself open source. Filter a closed-source commercial product's
   * menu with `info.commercialUse && !info.copyleft`.
   */
  readonly copyleft?: boolean;
  /** The rate the analyzer works at; the audio is resampled to it for you. `"native"` takes the audio's own rate. */
  readonly sampleRate: number | "native";
  /** Bytes downloaded on first use (model and assets); 0 for pure code. */
  readonly downloadBytes: number;
  /** Shortest audio it accepts, in seconds; shorter audio rejects with `RangeError`. */
  readonly minSeconds?: number;
  /** One line on what it is good and bad at. */
  readonly notes?: string;
}

/**
 * The one shape every analyzer has, built-in or your own: calling it returns the category's result (the socket view: checked by
 * `normalizeAnalysis` and cut to the source duration), and it carries `info`, `native()`, `analyzeWithNative()` and `dispose()`. It is an
 * `Analyzer<K>`, so it goes wherever an analyzer goes. `Native` is what the analyzer produced before the gate: a model's output arrays,
 * the DSP key finder's pitch-class profile, the loudness measurement, an HTTP server's raw `result`. `native()` and `analyzeWithNative()` run the
 * same analysis as a call and are not checked by the gate (they may contain times past the end).
 */
export type DescribedAnalyzer<K extends AnalysisKind, Native = unknown> = Analyzer<K> & {
  /** What the analyzer says about itself; listed in `catalog(kind)` when registered. */
  readonly info: AnalyzerInfo<K>;
  /** What the analyzer produced for `audio`, untouched. */
  native(audio: PCMData, options?: AnalyzeOptions): Promise<Native>;
  /** Both views from one run. */
  analyzeWithNative(audio: PCMData, options?: AnalyzeOptions): Promise<{ result: AnalysisResults[K]; native: Native }>;
  /** Releases what the analyzer holds (a loaded model, caches) once the calls ahead of it have finished; a later call loads it again. Resolves at once when it holds nothing. */
  dispose(): Promise<void>;
};

/** Builds a `DescribedAnalyzer` from one function that returns both views. @internal */
export function describeRun<K extends AnalysisKind, Native>(
  info: AnalyzerInfo<K>,
  run: (audio: PCMData, options: AnalyzeOptions | undefined) => Promise<{ result: AnalysisResults[K]; native: Native }>,
): DescribedAnalyzer<K, Native> {
  return Object.assign(async (audio: PCMData, options?: AnalyzeOptions) => (await run(audio, options)).result, {
    info,
    native: async (audio: PCMData, options?: AnalyzeOptions) => (await run(audio, options)).native,
    analyzeWithNative: (audio: PCMData, options?: AnalyzeOptions) => run(audio, options),
    dispose: () => Promise.resolve(),
  });
}

/**
 * The gate every analyzer's output passes before an app sees it. Returns a fresh result of kind `kind` with times sorted and
 * de-duplicated (exact equality), and drops fields the kind does not define. Throws `AnalysisResultError` (naming the kind and field) when a
 * time is not a finite number or lies outside `[0, durationSeconds]` (out-of-range values are rejected, never clipped, so a wrong
 * sample-rate or unit mix-up shows up instead of being hidden), when `downbeats` are not a subset of `beats`, when `bpm` is not finite and above 0, when a loudness level is neither `null` nor a finite number, when a key has an unknown `tonic` or `mode`, a `confidence` outside 0 to 1, or `scores` that are malformed, repeat a key, increase, or do not start with the key itself, or when a tag has an empty `label` or `id`, a repeated `id` or a `score` outside 0 to 1 (the tags come back sorted by score, high to low), or when a chord stretch has an empty `label`, a time outside the audio, an `end` that is not after its `start`, or overlaps the stretch before it (the segments come back sorted by `start`).
 * `kind` is a built-in kind's name, the name of a kind added with `defineAnalysisKind` or its handle; the gate of a kind of your own is the one you gave it.
 * The rest of the rules: `tempoCandidates` each have a finite `bpm` above 0 and a `weight` from 0 to 1, with weights that do not increase; `tags` and `chords` carry a non-empty `vocabulary`;
 * a pitch result has a `hop` above 0, `frames` whose `time` lies inside the audio and strictly increases, an `hz` that is `null` or above 0, a `clarity` from 0 to 1, a `medianHz` that is `null` or above 0 and a
 * `voicedRatio` from 0 to 1.
 * Throws `TypeError` for an unknown kind and `RangeError` when `durationSeconds` is not a finite number of at least 0.
 */
export function normalizeAnalysis<K extends AnalysisKind>(kind: KindRef<K>, raw: unknown, durationSeconds: number): AnalysisResults[K] {
  const name = resolveKind(kind);
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0)
    throw new RangeError("normalizeAnalysis: durationSeconds must be a finite number of at least 0");
  return runGate(name, raw, durationSeconds) as AnalysisResults[K];
}

/** The duration of `audio` in seconds. @internal */
export function durationOf(audio: PCMData): number {
  return (audio.channels[0]?.length ?? 0) / audio.sampleRate;
}

/** The envelope version `httpAnalyzer` sends and accepts. */
const HTTP_VERSION = 1;

/** Options of `httpAnalyzer`. */
export interface HttpAnalyzerOptions {
  /** The endpoint that receives the POST. */
  readonly url: string | URL;
  /** Extra request headers, such as `Authorization`. `Content-Type` is always `audio/wav`. */
  readonly headers?: HeadersInit;
  /** The `fetch` to use; defaults to the global one. */
  readonly fetch?: typeof fetch;
  /** Sample format of the uploaded WAV: 16 (default), 24 or 32. */
  readonly bitDepth?: 16 | 24 | 32;
}

/**
 * An analyzer that sends the audio to an HTTP server (`native()` is the response's raw `result`; `dispose()` does nothing). It POSTs the audio as WAV bytes (`Content-Type: audio/wav`, same sample rate and
 * channels as the input) and expects JSON `{ "version": 1, "kind": "<kind>", "result": { ... } }`; `result` then passes `normalizeAnalysis`.
 * A failed request, a non-2xx status, a body that is not JSON, or a wrong `version` or `kind` rejects with `AnalysisRequestError`
 * (`status` when a response arrived, `cause` when there is an underlying error); an invalid `result` rejects with `AnalysisResultError`.
 * Aborting through `options.signal` rejects with the platform `AbortError` (the signal's reason), not an `AnalysisRequestError`.
 * The server answers one URL per kind: the request carries no kind, no query string and no multipart body. The body of a non-2xx answer is ignored. The server may return
 * unsorted or duplicated times, which the gate repairs, but not times outside the audio, which it rejects.
 */
export function httpAnalyzer<K extends AnalysisKind>(kindRef: KindRef<K>, options: HttpAnalyzerOptions): DescribedAnalyzer<K> {
  const kind = resolveKind(kindRef);
  const { url, headers, bitDepth } = options;
  const info: AnalyzerInfo<K> = Object.freeze({
    id: `${kind}/http`,
    kind,
    name: "HTTP analyzer",
    license: "unknown",
    commercialUse: true,
    sampleRate: "native",
    downloadBytes: 0,
    notes: "Sends the audio to a server; what runs there is the server's.",
  });
  return describeRun<K, unknown>(info, async (audio, analyzeOptions) => {
    const signal = analyzeOptions?.signal;
    signal?.throwIfAborted();
    const body = encodeWavBytes(audio, { bitDepth });
    const send = options.fetch ?? fetch;
    const requestHeaders = new Headers(headers);
    requestHeaders.set("Content-Type", "audio/wav");
    let response: Response;
    let text: string;
    try {
      response = await send(url, { method: "POST", headers: requestHeaders, body, signal });
      text = await response.text();
    } catch (cause) {
      if (signal?.aborted) throw signal.reason;
      throw new AnalysisRequestError(kind, `Analysis request for "${kind}" failed: ${cause instanceof Error ? cause.message : String(cause)}`, {
        cause,
      });
    }
    const { status } = response;
    if (!response.ok) throw new AnalysisRequestError(kind, `Analysis server answered HTTP ${status} for "${kind}".`, { status });
    let envelope: unknown;
    try {
      envelope = JSON.parse(text);
    } catch (cause) {
      throw new AnalysisRequestError(kind, `Analysis server response for "${kind}" is not valid JSON.`, { status, cause });
    }
    if (!isRecord(envelope) || envelope.version !== HTTP_VERSION)
      throw new AnalysisRequestError(kind, `Analysis server response for "${kind}" must be an object with version ${HTTP_VERSION}.`, { status });
    if (envelope.kind !== kind)
      throw new AnalysisRequestError(kind, `Analysis server answered kind "${String(envelope.kind)}" for a "${kind}" request.`, { status });
    if (!("result" in envelope)) throw new AnalysisRequestError(kind, `Analysis server response for "${kind}" has no result.`, { status });
    return { result: normalizeAnalysis(kind, envelope.result, durationOf(audio)), native: envelope.result };
  });
}

/**
 * An analyzer that ignores the audio and returns `result` (`native()` is `result` as given; `dispose()` does nothing), checked by `normalizeAnalysis` against each call's audio duration. For tests, demos, and
 * times you already have. Rejects with the signal's reason when `options.signal` is already aborted.
 */
export function staticAnalyzer<K extends AnalysisKind>(kindRef: KindRef<K>, result: AnalysisResults[K]): DescribedAnalyzer<K, AnalysisResults[K]> {
  const kind = resolveKind(kindRef);
  const info: AnalyzerInfo<K> = Object.freeze({
    id: `${kind}/static`,
    kind,
    name: "Static result",
    license: "n/a",
    commercialUse: true,
    sampleRate: "native",
    downloadBytes: 0,
    notes: "Ignores the audio and returns the result it was given.",
  });
  return describeRun<K, AnalysisResults[K]>(info, async (audio, options) => {
    options?.signal?.throwIfAborted();
    return { result: normalizeAnalysis(kind, result, durationOf(audio)), native: result };
  });
}
