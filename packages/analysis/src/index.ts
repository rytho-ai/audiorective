import { encodeWavBytes, type PCMData } from "@audiorective/core";
import { measureLoudness, type LoudnessResult } from "./loudness";

export { measureLoudness, type LoudnessResult };
export { fitBeatGrid, type BeatGrid, type BeatGridOptions } from "./grid";
export { LiveAnalyzer, type LiveAnalyzerOptions } from "./live-analyzer";
export { LiveLoudness, type LiveLoudnessLevels } from "./live-loudness";
export {
  fft,
  measureSpectrogram,
  windowFunction,
  SpectrumArgumentError,
  type FftResult,
  type Spectrogram,
  type SpectrogramOptions,
  type WindowKind,
} from "./spectral";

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

/**
 * Maps each analysis kind to the result an analyzer of that kind returns. Every time is in seconds of the source audio.
 * New kinds extend this interface; the socket itself does not change.
 */
export interface AnalysisResults {
  onsets: OnsetsResult;
  beats: BeatsResult;
  loudness: LoudnessResult;
}

/** The name of an analysis, a key of `AnalysisResults`. */
export type AnalysisKind = keyof AnalysisResults;

/** Options every analyzer call accepts. */
export interface AnalyzeOptions {
  /** Aborts the analysis; the returned promise then rejects with the platform `AbortError` (the signal's reason). */
  readonly signal?: AbortSignal;
}

/** The socket: any function from audio to the result of kind `K` (a built-in, a wasm or ONNX wrapper, an HTTP plug). */
export type Analyzer<K extends AnalysisKind> = (audio: PCMData, options?: AnalyzeOptions) => Promise<AnalysisResults[K]>;

/** Thrown when an analyzer's output breaks the rules of its kind; `kind` and `field` name what was wrong (`times[3]`, `bpm`). */
export class AnalysisResultError extends Error {
  /** The analysis kind whose result was rejected. */
  readonly kind: AnalysisKind;
  /** The offending field, for example `times[3]` or `bpm`; `result` when the whole value has the wrong shape. */
  readonly field: string;
  constructor(kind: AnalysisKind, field: string, problem: string) {
    super(`Analysis result for "${kind}" is invalid: ${field} ${problem}.`);
    this.name = "AnalysisResultError";
    this.kind = kind;
    this.field = field;
  }
}

/** Thrown when `httpAnalyzer` could not get a valid response; `status` is the HTTP status when one arrived, `cause` the underlying error. */
export class AnalysisRequestError extends Error {
  /** The analysis kind that was requested. */
  readonly kind: AnalysisKind;
  /** The HTTP status code, or `undefined` when no response arrived (network failure). */
  readonly status: number | undefined;
  constructor(kind: AnalysisKind, message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AnalysisRequestError";
    this.kind = kind;
    this.status = options.status;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Checks a time list: finite numbers inside `[0, duration]`. Returns it sorted with duplicates removed. */
function timeList(kind: AnalysisKind, field: string, value: unknown, duration: number): number[] {
  if (!Array.isArray(value)) throw new AnalysisResultError(kind, field, "must be an array of times in seconds");
  const times: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const time: unknown = value[i];
    const at = `${field}[${i}]`;
    if (typeof time !== "number" || !Number.isFinite(time)) throw new AnalysisResultError(kind, at, "must be a finite number");
    if (time < 0 || time > duration) throw new AnalysisResultError(kind, at, `must be within 0 and the audio duration (${duration} s)`);
    times.push(time);
  }
  times.sort((a, b) => a - b);
  return times.filter((time, i) => i === 0 || time !== times[i - 1]);
}

function normalizeOnsets(raw: unknown, duration: number): OnsetsResult {
  if (!isRecord(raw)) throw new AnalysisResultError("onsets", "result", "must be an object");
  return { times: timeList("onsets", "times", raw.times, duration) };
}

/** Checks the tempo candidates: finite `bpm` above 0, `weight` from 0 to 1, weights not increasing. */
function tempoCandidateList(value: unknown): TempoCandidate[] {
  if (!Array.isArray(value)) throw new AnalysisResultError("beats", "tempoCandidates", "must be an array of { bpm, weight }");
  const list: TempoCandidate[] = [];
  for (let i = 0; i < value.length; i++) {
    const item: unknown = value[i];
    const at = `tempoCandidates[${i}]`;
    if (!isRecord(item)) throw new AnalysisResultError("beats", at, "must be an object { bpm, weight }");
    const { bpm, weight } = item;
    if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm <= 0)
      throw new AnalysisResultError("beats", `${at}.bpm`, "must be a finite number above 0");
    if (typeof weight !== "number" || !(weight >= 0 && weight <= 1))
      throw new AnalysisResultError("beats", `${at}.weight`, "must be a number from 0 to 1");
    if (i > 0 && weight > list[i - 1].weight)
      throw new AnalysisResultError("beats", `${at}.weight`, "must not be larger than the weight before it (most likely first)");
    list.push({ bpm, weight });
  }
  return list;
}

function normalizeBeats(raw: unknown, duration: number): BeatsResult {
  if (!isRecord(raw)) throw new AnalysisResultError("beats", "result", "must be an object");
  const beats = timeList("beats", "beats", raw.beats, duration);
  const result: { beats: number[]; downbeats?: number[]; bpm?: number; tempoCandidates?: TempoCandidate[] } = { beats };
  if (raw.downbeats !== undefined) {
    const downbeats = timeList("beats", "downbeats", raw.downbeats, duration);
    const known = new Set(beats);
    const stray = downbeats.findIndex((time) => !known.has(time));
    if (stray !== -1) throw new AnalysisResultError("beats", `downbeats[${stray}]`, "must also be one of the beats");
    result.downbeats = downbeats;
  }
  if (raw.bpm !== undefined) {
    if (typeof raw.bpm !== "number" || !Number.isFinite(raw.bpm) || raw.bpm <= 0)
      throw new AnalysisResultError("beats", "bpm", "must be a finite number above 0");
    result.bpm = raw.bpm;
  }
  if (raw.tempoCandidates !== undefined) result.tempoCandidates = tempoCandidateList(raw.tempoCandidates);
  return result;
}

/** A level that is `null` for audio where it is undefined (silence), else a finite number. A missing field counts as `null`. */
function levelOrNull(field: string, value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new AnalysisResultError("loudness", field, "must be null or a finite number");
  return value;
}

function normalizeLoudness(raw: unknown): LoudnessResult {
  if (!isRecord(raw)) throw new AnalysisResultError("loudness", "result", "must be an object");
  return {
    integratedLUFS: levelOrNull("integratedLUFS", raw.integratedLUFS),
    truePeakDbTP: levelOrNull("truePeakDbTP", raw.truePeakDbTP),
    samplePeakDbFS: levelOrNull("samplePeakDbFS", raw.samplePeakDbFS),
  };
}

const gates: { [K in AnalysisKind]: (raw: unknown, duration: number) => AnalysisResults[K] } = {
  onsets: normalizeOnsets,
  beats: normalizeBeats,
  loudness: (raw) => normalizeLoudness(raw),
};

/**
 * The gate every analyzer's output passes before an app sees it. Returns a fresh result of kind `kind` with times sorted and
 * de-duplicated (exact equality), and drops fields the kind does not define. Throws `AnalysisResultError` (naming the kind and field) when a
 * time is not a finite number or lies outside `[0, durationSeconds]` (out-of-range values are rejected, never clipped, so a wrong
 * sample-rate or unit mix-up shows up instead of being hidden), when `downbeats` are not a subset of `beats`, when `bpm` is not finite and above 0, or when a loudness level is neither `null` nor a finite number.
 * Throws `TypeError` for an unknown kind and `RangeError` when `durationSeconds` is not a finite number of at least 0.
 */
export function normalizeAnalysis<K extends AnalysisKind>(kind: K, raw: unknown, durationSeconds: number): AnalysisResults[K] {
  if (!Object.hasOwn(gates, kind)) throw new TypeError(`Unknown analysis kind "${String(kind)}".`);
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0)
    throw new RangeError("normalizeAnalysis: durationSeconds must be a finite number of at least 0");
  return gates[kind](raw, durationSeconds) as AnalysisResults[K];
}

/** The duration of `audio` in seconds. */
function durationOf(audio: PCMData): number {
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
 * An analyzer that sends the audio to an HTTP server. It POSTs the audio as WAV bytes (`Content-Type: audio/wav`, same sample rate and
 * channels as the input) and expects JSON `{ "version": 1, "kind": "<kind>", "result": { ... } }`; `result` then passes `normalizeAnalysis`.
 * A failed request, a non-2xx status, a body that is not JSON, or a wrong `version` or `kind` rejects with `AnalysisRequestError`
 * (`status` when a response arrived, `cause` when there is an underlying error); an invalid `result` rejects with `AnalysisResultError`.
 * Aborting through `options.signal` rejects with the platform `AbortError` (the signal's reason), not an `AnalysisRequestError`.
 */
export function httpAnalyzer<K extends AnalysisKind>(kind: K, options: HttpAnalyzerOptions): Analyzer<K> {
  const { url, headers, bitDepth } = options;
  return async (audio, analyzeOptions) => {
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
    return normalizeAnalysis(kind, envelope.result, durationOf(audio));
  };
}

/**
 * An analyzer that ignores the audio and returns `result`, checked by `normalizeAnalysis` against each call's audio duration. For tests, demos, and
 * times you already have. Rejects with the signal's reason when `options.signal` is already aborted.
 */
export function staticAnalyzer<K extends AnalysisKind>(kind: K, result: AnalysisResults[K]): Analyzer<K> {
  return async (audio, options) => {
    options?.signal?.throwIfAborted();
    return normalizeAnalysis(kind, result, durationOf(audio));
  };
}

/**
 * The built-in loudness analyzer: `measureLoudness` behind the socket, so loudness can be requested like any other kind (and swapped for a server through
 * `httpAnalyzer("loudness", ...)`). Rejects with the signal's reason when `options.signal` is already aborted.
 */
export const loudnessAnalyzer: Analyzer<"loudness"> = async (audio, options) => {
  options?.signal?.throwIfAborted();
  return normalizeAnalysis("loudness", measureLoudness(audio), durationOf(audio));
};
