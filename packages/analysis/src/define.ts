import { registerInfo } from "./catalog";
import { preparePCM } from "./prepare";
import { serialQueue } from "./queue";
import {
  AnalysisRequestError,
  durationOf,
  normalizeAnalysis,
  type AnalysisKind,
  type AnalysisResults,
  type AnalyzeOptions,
  type AnalyzerInfo,
  type DescribedAnalyzer,
  type PCMData,
  type ProgressAnalyzeOptions,
} from "./socket";

// ---------------------------------------------------------------- the model runtime, typed

/** A tensor as `onnxruntime-web` builds and returns it. */
export interface OrtTensor {
  readonly data: unknown;
  readonly dims?: readonly number[];
  dispose?(): void;
}

/** An `onnxruntime-web` inference session: the part analyzers use. */
export interface OrtSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  /** Runs the model once; `feeds` maps input names to tensors. */
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  /** Frees the session. */
  release(): Promise<void>;
}

/**
 * The `onnxruntime-web` module, passed in by the app (an optional peer dependency, never imported by this package). Pass the module itself:
 * `import * as ort from "onnxruntime-web"`. Set `ort.env.wasm` (paths, threads) on your own import before the first call.
 */
export interface OrtModule {
  readonly InferenceSession: {
    create(model: Uint8Array, options?: { executionProviders?: string[] }): Promise<OrtSession>;
  };
  readonly Tensor: new (type: "float32", data: Float32Array, dims: number[]) => OrtTensor;
}

/** Options the model-backed analyzers take. */
export interface ModelOptions {
  /** The `onnxruntime-web` module. */
  readonly ort: OrtModule;
  /** The `fetch` for model files; defaults to the global one. */
  readonly fetch?: typeof fetch;
  /** ONNX execution providers; default `["wasm"]`. */
  readonly executionProviders?: string[];
}

/** Confirms you have read the licence of non-commercial weights; required by analyzers whose `commercialUse` is false. */
export type NoncommercialAcknowledgement = { readonly acceptNoncommercialLicense: true };

/** A model output array, row-major: the value of frame `t` and class `c` is `data[t * classes + c]`. */
export interface NativeArray {
  readonly data: Float32Array;
  /** Rows: time steps, or 1 for a clip-level output. */
  readonly frames: number;
  /** Columns: values per frame. */
  readonly classes: number;
}

// ---------------------------------------------------------------- defineAnalyzer

/** What `defineAnalyzer` hands your function: the audio already downmixed and resampled to `info.sampleRate`. */
export interface PreparedAudio {
  /** Mono (the mean of the channels) at `sampleRate`. Do not write to it or keep it after the call returns: it is cached and shared. */
  readonly mono: Float32Array;
  /** The rate of `mono`: `info.sampleRate`, or the source's own for `"native"`. */
  readonly sampleRate: number;
  /** Duration of the source in seconds. Results must lie within it. */
  readonly duration: number;
  /** The untouched source audio, for analyzers that need every channel. */
  readonly source: PCMData;
}

/** Options `defineAnalyzer` passes to your function. */
export interface RunOptions {
  /** Check it between steps (`signal?.throwIfAborted()`); the wrapper also checks it before and after your function. */
  readonly signal?: AbortSignal;
  /** Report the fraction done, 0 to 1. Forwards to the caller's `onProgress` when it gave one. */
  readonly onProgress: (fraction: number) => void;
}

/** The description you give `defineAnalyzer` and `defineModelAnalyzer`. */
export interface AnalyzerInfoInput {
  /** Unique id: the category and a name, such as `"onsets/energy"`. */
  readonly id: string;
  readonly name: string;
  /** SPDX licence of what runs; for a model, the weights' licence. */
  readonly license: string;
  /** False when the licence forbids commercial use. Default true. */
  readonly commercialUse?: boolean;
  /** Required: the rate your function wants, or `"native"` for the audio's own. */
  readonly sampleRate: number | "native";
  /** Bytes downloaded on first use; default 0. */
  readonly downloadBytes?: number;
  /** Shortest audio it accepts, in seconds; shorter audio rejects with `RangeError`. */
  readonly minSeconds?: number;
  readonly notes?: string;
  /** List it in `catalog(kind)` next to the built-ins. Default false. */
  readonly register?: boolean;
  /**
   * What to do with times past the end of the audio (a model that pads its input often reports a few): `"reject"` (default) fails the
   * call with `AnalysisResultError`; `"clip"` drops onset and beat times past the end and cuts spans at the end.
   */
  readonly pastEnd?: "reject" | "clip";
}

function describe(kind: AnalysisKind, input: AnalyzerInfoInput): AnalyzerInfo {
  const { sampleRate } = input;
  if (sampleRate !== "native" && !(typeof sampleRate === "number" && Number.isFinite(sampleRate) && sampleRate > 0))
    throw new RangeError(`Analyzer "${input.id}": sampleRate must be a positive finite number or "native", got ${String(sampleRate)}`);
  if (!input.id) throw new TypeError("An analyzer needs a non-empty id.");
  const info: AnalyzerInfo = {
    id: input.id,
    kind,
    name: input.name,
    license: input.license,
    commercialUse: input.commercialUse ?? true,
    sampleRate,
    downloadBytes: input.downloadBytes ?? 0,
    ...(input.minSeconds === undefined ? {} : { minSeconds: input.minSeconds }),
    ...(input.notes === undefined ? {} : { notes: input.notes }),
  };
  return Object.freeze(info);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `pastEnd: "clip"`: drops time lists past the end and cuts `segments` at it; anything else is left for the gate to judge. */
function clipPastEnd(raw: unknown, duration: number): unknown {
  if (!isRecord(raw)) return raw;
  const out: Record<string, unknown> = { ...raw };
  for (const field of ["times", "beats", "downbeats"]) {
    const list = out[field];
    if (Array.isArray(list)) out[field] = list.filter((time) => typeof time !== "number" || time <= duration);
  }
  if (Array.isArray(out.segments)) {
    out.segments = out.segments
      .filter((span) => !isRecord(span) || typeof span.start !== "number" || span.start < duration)
      .map((span) => (isRecord(span) && typeof span.end === "number" && span.end > duration ? { ...span, end: duration } : span));
  }
  return out;
}

function prepare(info: AnalyzerInfo, audio: PCMData): PreparedAudio {
  const duration = durationOf(audio);
  if (info.minSeconds !== undefined && duration < info.minSeconds)
    throw new RangeError(`${info.name} needs at least ${info.minSeconds} s of audio, got ${duration} s.`);
  const { mono, sampleRate } = preparePCM(audio, { sampleRate: info.sampleRate });
  return { mono, sampleRate, duration, source: audio };
}

function finish<K extends AnalysisKind>(kind: K, raw: unknown, duration: number, pastEnd: "reject" | "clip"): AnalysisResults[K] {
  return normalizeAnalysis(kind, pastEnd === "clip" ? clipPastEnd(raw, duration) : raw, duration);
}

/**
 * Wraps your function as an analyzer of a built-in category. Before your function runs, the audio is downmixed and resampled to
 * `info.sampleRate` (each rate once per source, cached); after, the result passes `normalizeAnalysis` against the source duration, so a
 * broken result fails with `AnalysisResultError` naming the field. Calls run one at a time per analyzer; a signal that is already aborted
 * rejects with its reason before the function starts, and one aborted while the function runs rejects after it returns. Throws `RangeError`
 * for a `sampleRate` that is not a positive number or `"native"`, and `TypeError` for a `register: true` id that is already listed.
 */
export function defineAnalyzer<K extends AnalysisKind>(
  kind: K,
  info: AnalyzerInfoInput,
  run: (audio: PreparedAudio, options: RunOptions) => AnalysisResults[K] | Promise<AnalysisResults[K]>,
): DescribedAnalyzer<K> {
  const described = describe(kind, info);
  const pastEnd = info.pastEnd ?? "reject";
  if (info.register) registerInfo(described);
  const enqueue = serialQueue();
  const analyzer = (audio: PCMData, options?: ProgressAnalyzeOptions) =>
    enqueue(async () => {
      const signal = options?.signal;
      signal?.throwIfAborted();
      const prepared = prepare(described, audio);
      const raw = await run(prepared, { signal, onProgress: (fraction) => options?.onProgress?.(fraction) });
      signal?.throwIfAborted();
      return finish(kind, raw, prepared.duration, pastEnd);
    });
  return Object.assign(analyzer, { info: described });
}

// ---------------------------------------------------------------- defineModelAnalyzer

/** What `load` receives: the signal and progress callback of the call that triggers the load. */
export interface LoadContext {
  readonly signal?: AbortSignal;
  /** Report the fraction downloaded, 0 to 1. */
  readonly onProgress: (fraction: number) => void;
}

/** Options `defineModelAnalyzer` passes to `run`: those of `defineAnalyzer`, plus the caller's own options object. */
export interface ModelRunOptions<Options extends AnalyzeOptions = ProgressAnalyzeOptions> extends RunOptions {
  /** The options object the caller passed, for model-specific options. `{}` when none. */
  readonly call: Options;
}

/** The parts of a model-backed analyzer. */
export interface ModelSpec<Model, Native, Options extends AnalyzeOptions = ProgressAnalyzeOptions> {
  /**
   * Builds the model: download it with `fetchVerified`, create the session. Runs on the first call, and again after `dispose()` or a failed
   * load; a failure is never kept. A rejection other than an `AnalysisRequestError` or an abort becomes an `AnalysisRequestError`.
   */
  load(context: LoadContext): Model | Promise<Model>;
  /** Runs the model once and returns what it produced, untouched: this is what `native()` returns. */
  run(model: Model, audio: PreparedAudio, options: ModelRunOptions<Options>): Native | Promise<Native>;
  /**
   * Turns the native output into the category's raw result, which then passes `normalizeAnalysis` (and `pastEnd`). Omit it when the native
   * output already has the category's shape.
   */
  toResult?(native: Native, audio: PreparedAudio): unknown;
  /** Frees the model; called by `dispose()`. For an ONNX model: `(session) => session.release()`. */
  release?(model: Model): void | Promise<void>;
}

/**
 * A model-backed analyzer. Calling it returns the category's result (the socket view: checked, and cut to the source duration). `native()`
 * returns everything the model produced, untouched (raw times, probability arrays, embeddings), for research and debugging; it is not
 * checked by the gate and may contain times past the end. `analyzeWithNative()` gives both from one model run. All share one loaded model:
 * it loads on the first call, and `dispose()` releases it (a later call loads it again). Calls and `dispose()` run one at a time.
 */
export type ModelAnalyzer<K extends AnalysisKind, Native, Options extends AnalyzeOptions = ProgressAnalyzeOptions> = DescribedAnalyzer<K, Options> & {
  /** What the model produced for `audio`, untouched. */
  native(audio: PCMData, options?: Options): Promise<Native>;
  /** Both views from one model run. */
  analyzeWithNative(audio: PCMData, options?: Options): Promise<{ result: AnalysisResults[K]; native: Native }>;
  /** Releases the model once the calls ahead of it have finished. */
  dispose(): Promise<void>;
};

/**
 * Builds a model-backed analyzer from its parts. It owns what every model analyzer repeats: the lazy load (retried after a failure, never
 * cached when it fails), the serial queue (calls and `dispose()` share it, so a release never lands in the middle of a run), the audio
 * preparation and result checks of `defineAnalyzer`, and the two views of one run (`native`, `analyzeWithNative`).
 */
export function defineModelAnalyzer<K extends AnalysisKind, Model, Native, Options extends AnalyzeOptions = ProgressAnalyzeOptions>(
  kind: K,
  info: AnalyzerInfoInput,
  spec: ModelSpec<Model, Native, Options>,
): ModelAnalyzer<K, Native, Options> {
  const described = describe(kind, info);
  const pastEnd = info.pastEnd ?? "reject";
  if (info.register) registerInfo(described);
  const enqueue = serialQueue();
  let loaded: { readonly model: Model } | undefined;

  const ensure = async (options: Options | undefined): Promise<Model> => {
    if (loaded) return loaded.model;
    const signal = options?.signal;
    try {
      const model = await spec.load({ signal, onProgress: (fraction) => (options as ProgressAnalyzeOptions | undefined)?.onProgress?.(fraction) });
      loaded = { model };
      return model;
    } catch (cause) {
      if (signal?.aborted) throw signal.reason;
      if (cause instanceof AnalysisRequestError) throw cause;
      throw new AnalysisRequestError(kind, `${described.name} model load failed: ${cause instanceof Error ? cause.message : String(cause)}`, {
        cause,
      });
    }
  };

  const execute = (audio: PCMData, options: Options | undefined) =>
    enqueue(async () => {
      const signal = options?.signal;
      signal?.throwIfAborted();
      const prepared = prepare(described, audio);
      const model = await ensure(options);
      signal?.throwIfAborted();
      const native = await spec.run(model, prepared, {
        signal,
        onProgress: (fraction) => (options as ProgressAnalyzeOptions | undefined)?.onProgress?.(fraction),
        call: options ?? ({} as Options),
      });
      signal?.throwIfAborted();
      return { native, prepared };
    });

  const result = (done: { native: Native; prepared: PreparedAudio }): AnalysisResults[K] =>
    finish(kind, spec.toResult ? spec.toResult(done.native, done.prepared) : done.native, done.prepared.duration, pastEnd);

  const analyzer = async (audio: PCMData, options?: Options) => result(await execute(audio, options));
  return Object.assign(analyzer, {
    info: described,
    native: async (audio: PCMData, options?: Options) => (await execute(audio, options)).native,
    analyzeWithNative: async (audio: PCMData, options?: Options) => {
      const done = await execute(audio, options);
      return { result: result(done), native: done.native };
    },
    dispose: () =>
      enqueue(async () => {
        const held = loaded;
        loaded = undefined;
        if (held) await spec.release?.(held.model);
      }),
  });
}
