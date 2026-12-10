import { addRegistered } from "./catalog";
import { resolveKind, type KindRef } from "./kinds";
import type { DspPitchOptions } from "./pitch";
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

/**
 * The options every ONNX-model analyzer factory takes (`ort` is required there). `createAnalyzer` and the factories you give `registerAnalyzer` take
 * `CreateAnalyzerOptions`, the same fields with `ort` optional. A factory adds its own fields (Beat This!: `model`, `postprocessing`).
 */
export interface ModelOptions {
  /** The `onnxruntime-web` module. Choose its wasm path and thread count on `ort.env.wasm` before the first call. */
  readonly ort: OrtModule;
  /** The `fetch` for model files; defaults to the global one. */
  readonly fetch?: typeof fetch;
  /** ONNX execution providers; default `["wasm"]`. */
  readonly executionProviders?: string[];
  /** URL of a model file to use instead of the pinned download (a mirror, or a copy served from your own origin). Requires `modelSha256`. */
  readonly modelUrl?: string | URL;
  /** Lowercase hex SHA-256 of the file at `modelUrl`; required with it, and checked before a session is created. The pinned models' checksums are built in. */
  readonly modelSha256?: string;
}

/** What `createAnalyzer` passes to a factory: the `ModelOptions`, plus `postprocessing` (only Beat This! reads it), `threshold` (only DDC reads it), `padToSeconds` (only EfficientAT reads it), `soxr` (only LV-Chordia reads it), `assets` (only madmom reads it) and `acceptNoncommercialLicense` (required by the analyzers whose licence forbids commercial use); others ignore them. */
export interface CreateAnalyzerOptions extends Omit<ModelOptions, "ort"> {
  /**
   * The `onnxruntime-web` module. Optional here because an analyzer that needs no ONNX model (the DSP key finder, a wrapped wasm library) takes none; every built-in
   * analyzer that runs a model needs it, and `createAnalyzer` rejects with a `TypeError` naming the id when it is missing. A factory you register that does need it checks it itself.
   */
  readonly ort?: OrtModule;
  /** Beat This! only: `"peaks"` (default) or `"dbn"`. */
  readonly postprocessing?: "peaks" | "dbn";
  /** `onsets/ddc` only: the salience a peak needs to count as an onset, 0 to 1; 0.20 by default. */
  readonly threshold?: number;
  /** `tags/efficientat` only: pad shorter audio with silence to this many seconds before tagging (the model was trained on 10 s clips); never done unless you set it. */
  readonly padToSeconds?: number;
  /** `chords/lv-chordia` only: where its Soxr resampler comes from instead of the copy the package ships (see `SoxrOptions`). */
  readonly soxr?: SoxrOptions;
  /** `pitch/dsp` only: its range, hop and thresholds (see `DspPitchOptions`). */
  readonly pitch?: DspPitchOptions;
  /** The madmom ids only: every file of the task as `{ url, sha256 }`, in place of the pinned Hugging Face files (see `MadmomAssets`). */
  readonly assets?: MadmomAssets;
  /**
   * `true` confirms you have read the licence of the weights and that your use is non-commercial. `createAnalyzer` requires it for every analyzer whose `commercialUse` is
   * false (the madmom ids) and throws `TypeError` without it, before it imports or downloads anything.
   */
  readonly acceptNoncommercialLicense?: true;
}

/**
 * Where a madmom task gets its files: one entry per file of the task, each a `url` and the lowercase hex `sha256` of the bytes there (checked before the file is used). A
 * complete replacement, so a mirror or a copy on your own origin needs every file of the task; `Object.keys` of the pinned set are the names (`key.onnx`, `cnn-frontend.json`;
 * `onset.onnx`, `cnn-frontend.json`; `deep-chroma.onnx`, `chords-frontend.json`, `crf-layout.json`, `crf-weights.f32`; `downbeats.onnx`, `downbeats-frontend.json`, `dbn-config.json`).
 */
export type MadmomAssets = Readonly<Record<string, { readonly url: string; readonly sha256: string }>>;

/**
 * Where LV-Chordia gets its Soxr resampler (the `wasm-audio-resampler@2.0.0` WebAssembly module and its loader). The package ships both and resolves the wasm
 * next to its own entry, which works wherever the bundler or the server keeps that file beside the entry; set this when it does not (a host that rewrites asset
 * URLs, a CDN or your own origin, a rebuilt resampler).
 */
export interface SoxrOptions {
  /** Builds the resampler module from the wasm bytes: the `Soxr` factory of `wasm-audio-resampler`'s loader (its `soxr_wasm.js`) as an ES module default export. Default: the loader the package ships. */
  readonly factory?: (options: { wasmBinary: Uint8Array }) => Promise<unknown>;
  /** URL of `soxr.wasm`. Default: the copy the package ships, next to its `/chords` entry. */
  readonly wasmUrl?: string | URL;
  /** Lowercase hex SHA-256 of the file at `wasmUrl`; the binary is checked before it runs. Default: the pinned `wasm-audio-resampler@2.0.0` binary's, so a copy of it served from another URL needs none, and a different build needs this. */
  readonly wasmSha256?: string;
}

/** Options of the four madmom factories (`madmomKeyAnalyzer`, `madmomOnsetsAnalyzer`, `madmomChordsAnalyzer`, `madmomBeatsAnalyzer`): the `ModelOptions`, the licence acknowledgement and, optionally, every file of the task from your own origin. */
export interface MadmomOptions extends ModelOptions, NoncommercialAcknowledgement {
  /** Every file of the task as `{ url, sha256 }`, in place of the pinned Hugging Face files; a complete replacement (see `MadmomAssets`). Not with `modelUrl`, which replaces the network file only. */
  readonly assets?: MadmomAssets;
}

/** Makes the analyzer of a registered id; `createAnalyzer(id, options)` calls it with its `options`. May be asynchronous (a dynamic `import()`). */
export type AnalyzerFactory<K extends AnalysisKind = AnalysisKind> = (
  options: CreateAnalyzerOptions,
) => DescribedAnalyzer<K, any> | Promise<DescribedAnalyzer<K, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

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
  /** Report progress as the fraction done, 0 to 1, and a stage name when you have several phases. Forwards to the caller's `onProgress` when it gave one. */
  readonly onProgress: (fraction: number, stage?: string) => void;
}

/** The description you give `defineAnalyzer` and `defineModelAnalyzer`. */
export interface AnalyzerInfoInput {
  /** Unique id: the category and a name, such as `"onsets/energy"`. */
  readonly id: string;
  readonly name: string;
  /** SPDX licence of what runs; for a model, the weights' licence. */
  readonly license: string;
  /** False when the licence forbids commercial use (CC BY-NC weights, say). Default true. */
  readonly commercialUse?: boolean;
  /**
   * True when using it obliges the product to release its own source under the licence (AGPL, GPL, a network-copyleft licence). Default false. Independent of
   * `commercialUse`: AGPL allows commercial use, so an AGPL analyzer has `commercialUse: true` and `copyleft: true`. A closed-source commercial product lists only
   * `info.commercialUse && !info.copyleft`.
   */
  readonly copyleft?: boolean;
  /** Required: the rate your function wants, or `"native"` for the audio's own. */
  readonly sampleRate: number | "native";
  /** Bytes downloaded on first use; default 0. */
  readonly downloadBytes?: number;
  /** Shortest audio it accepts, in seconds; shorter audio rejects with `RangeError`. */
  readonly minSeconds?: number;
  readonly notes?: string;
  /**
   * What to do with times past the end of the audio (a model that pads its input often reports a few): `"reject"` (default) fails the
   * call with `AnalysisResultError`; `"clip"` drops onset and beat times past the end and cuts spans at the end.
   */
  readonly pastEnd?: "reject" | "clip";
}

function describe<K extends AnalysisKind>(kind: K, input: AnalyzerInfoInput): AnalyzerInfo<K> {
  const { sampleRate } = input;
  if (sampleRate !== "native" && !(typeof sampleRate === "number" && Number.isFinite(sampleRate) && sampleRate > 0))
    throw new RangeError(`Analyzer "${input.id}": sampleRate must be a positive finite number or "native", got ${String(sampleRate)}`);
  if (!input.id) throw new TypeError("An analyzer needs a non-empty id.");
  const info: AnalyzerInfo<K> = {
    id: input.id,
    kind,
    name: input.name,
    license: input.license,
    commercialUse: input.commercialUse ?? true,
    sampleRate,
    downloadBytes: input.downloadBytes ?? 0,
    ...(input.copyleft ? { copyleft: true } : {}),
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
 * Wraps your function as an analyzer of a built-in category, in the full `DescribedAnalyzer` shape. Before your function runs, the audio is
 * downmixed and resampled to `info.sampleRate` (each rate once per source, cached); after, the result passes `normalizeAnalysis` against the
 * source duration, so a broken result fails with `AnalysisResultError` naming the field. Calls run one at a time per analyzer; a signal that is already
 * aborted rejects with its reason before the function starts, and one aborted while the function runs rejects after it returns.
 *
 * With a function, what it returns is the raw result: the gate checks it and `native()` returns it as it came. Pass `{ run, toResult }`
 * instead when the function produces something richer (a profile, scores, an embedding): `run` returns it, `native()` returns it untouched, and
 * `toResult` turns it into the category's raw result for the gate. `dispose()` resolves once the calls ahead of it have finished (there is no model to release).
 * Throws `RangeError` for a `sampleRate` that is not a positive number or `"native"`. It is not listed in the catalog: to list it and let `createAnalyzer` build it, pass it to `registerAnalyzer`.
 */
export function defineAnalyzer<K extends AnalysisKind>(
  kind: KindRef<K>,
  info: AnalyzerInfoInput,
  run: (audio: PreparedAudio, options: RunOptions) => AnalysisResults[K] | Promise<AnalysisResults[K]>,
): DescribedAnalyzer<K, AnalysisResults[K]>;
export function defineAnalyzer<K extends AnalysisKind, Native>(
  kind: KindRef<K>,
  info: AnalyzerInfoInput,
  spec: {
    run(audio: PreparedAudio, options: RunOptions): Native | Promise<Native>;
    toResult(native: Native, audio: PreparedAudio): AnalysisResults[K];
  },
): DescribedAnalyzer<K, Native>;
export function defineAnalyzer<K extends AnalysisKind, Native>(
  kind: KindRef<K>,
  info: AnalyzerInfoInput,
  third:
    | ((audio: PreparedAudio, options: RunOptions) => Native | Promise<Native>)
    | {
        run(audio: PreparedAudio, options: RunOptions): Native | Promise<Native>;
        toResult(native: Native, audio: PreparedAudio): AnalysisResults[K];
      },
): DescribedAnalyzer<K, Native> {
  const { run, toResult } = typeof third === "function" ? { run: third, toResult: undefined } : third;
  return defineModelAnalyzer<K, undefined, Native>(kind, info, {
    load: () => undefined,
    run: (_model, audio, options) => run(audio, options),
    ...(toResult ? { toResult } : {}),
  });
}

// ---------------------------------------------------------------- registerAnalyzer

/** The description `registerAnalyzer` takes: `AnalyzerInfoInput` and the category (`pastEnd` belongs to `defineAnalyzer`, not here). */
export type RegisterInfo<K extends AnalysisKind = AnalysisKind> = Omit<AnalyzerInfoInput, "pastEnd" | "id"> & {
  /** `"<kind>/<name>"`: the category, a slash and a non-empty name. */
  readonly id: `${K}/${string}`;
  /** The category: its name or the handle `defineAnalysisKind` returned. */
  readonly kind: KindRef<K>;
};

/**
 * Lists an analyzer in `catalog(info.kind)` and lets `createAnalyzer(info.id, options)` build it by calling `factory(options)`. The factory
 * runs on every `createAnalyzer` call (so it can use the `ort` of that call) and may be asynchronous; it should return a new analyzer each time.
 * Registering an id again replaces the earlier entry (info and factory, keeping its place in the list), so a module that runs twice (HMR,
 * tests) is safe. The id must be `"<kind>/<name>"` with `kind` equal to `info.kind` and a non-empty name, so `createAnalyzer` can type it from the id; any other id, and a built-in id, throws `TypeError`. A bad `sampleRate` throws `RangeError`. Nothing is built or downloaded
 * until `createAnalyzer` is called.
 */
export function registerAnalyzer<K extends AnalysisKind>(info: RegisterInfo<K>, factory: AnalyzerFactory<K>): void {
  const { kind: kindRef, ...input } = info;
  const kind = resolveKind(kindRef);
  if (!input.id.startsWith(`${kind}/`) || input.id.length === kind.length + 1)
    throw new TypeError(`Analyzer id "${input.id}" must be "${kind}/<name>": the category, a slash and a name.`);
  addRegistered({ info: describe(kind, input), factory: factory as AnalyzerFactory });
}

// ---------------------------------------------------------------- defineModelAnalyzer

/** What `load` receives: the signal and progress callback of the call that triggers the load. */
export interface LoadContext {
  readonly signal?: AbortSignal;
  /** Report the fraction downloaded, 0 to 1 (the caller sees it as stage `"model"` unless you name another). */
  readonly onProgress: (fraction: number, stage?: string) => void;
}

/** The parts of a model-backed analyzer. */
export interface ModelSpec<Model, Native, K extends AnalysisKind = AnalysisKind> {
  /**
   * Builds the model: download it with `fetchVerified`, create the session. Runs on the first call, and again after `dispose()` or a failed
   * load; a failure is never kept. A rejection other than an `AnalysisRequestError` or an abort becomes an `AnalysisRequestError`.
   */
  load(context: LoadContext): Model | Promise<Model>;
  /** Runs the model once and returns what it produced, untouched: this is what `native()` returns. */
  run(model: Model, audio: PreparedAudio, options: RunOptions): Native | Promise<Native>;
  /**
   * Turns the native output into the category's result, typed as that kind's result (`KeyResult` for `"key"`), which then passes `normalizeAnalysis`
   * (and `pastEnd`): the types catch a wrong field, the gate still checks the values. Omit it when the native output already has the category's shape.
   */
  toResult?(native: Native, audio: PreparedAudio): AnalysisResults[K];
  /** Frees the model; called by `dispose()`. For an ONNX model: `(session) => session.release()`. */
  release?(model: Model): void | Promise<void>;
}

/**
 * Builds a model-backed analyzer from its parts, in the full `DescribedAnalyzer` shape. It owns what every model analyzer repeats: the lazy load
 * (retried after a failure, never cached when it fails), the serial queue (calls and `dispose()` share it, so a release never lands in the middle of
 * a run), the audio preparation and result checks of `defineAnalyzer`, and the two views of one run (`native`, `analyzeWithNative`). All share one
 * loaded model: it loads on the first call, and `dispose()` releases it (a later call loads it again).
 */
export function defineModelAnalyzer<K extends AnalysisKind, Model, Native>(
  kindRef: KindRef<K>,
  info: AnalyzerInfoInput,
  spec: ModelSpec<Model, Native, K>,
): DescribedAnalyzer<K, Native> {
  const kind = resolveKind(kindRef);
  const described = describe(kind, info);
  const pastEnd = info.pastEnd ?? "reject";
  const enqueue = serialQueue();
  let loaded: { readonly model: Model } | undefined;

  const ensure = async (options: AnalyzeOptions | undefined): Promise<Model> => {
    if (loaded) return loaded.model;
    const signal = options?.signal;
    try {
      const model = await spec.load({ signal, onProgress: (fraction, stage = "model") => options?.onProgress?.(fraction, stage) });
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

  const execute = (audio: PCMData, options: AnalyzeOptions | undefined) =>
    enqueue(async () => {
      const signal = options?.signal;
      signal?.throwIfAborted();
      const prepared = prepare(described, audio);
      const model = await ensure(options);
      signal?.throwIfAborted();
      const native = await spec.run(model, prepared, { signal, onProgress: (fraction, stage) => options?.onProgress?.(fraction, stage) });
      signal?.throwIfAborted();
      return { native, prepared };
    });

  const result = (done: { native: Native; prepared: PreparedAudio }): AnalysisResults[K] =>
    finish(kind, spec.toResult ? spec.toResult(done.native, done.prepared) : done.native, done.prepared.duration, pastEnd);

  const analyzer = async (audio: PCMData, options?: AnalyzeOptions) => result(await execute(audio, options));
  return Object.assign(analyzer, {
    info: described,
    native: async (audio: PCMData, options?: AnalyzeOptions) => (await execute(audio, options)).native,
    analyzeWithNative: async (audio: PCMData, options?: AnalyzeOptions) => {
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
