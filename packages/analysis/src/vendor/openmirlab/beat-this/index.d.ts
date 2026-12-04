/** Caller-owned runtime shape; compatible with onnxruntime-web. */
export interface OrtTensor {
  readonly data: unknown;
  readonly dims?: readonly number[];
  dispose?(): void;
}
export interface OrtSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, never>): Promise<Record<string, OrtTensor>>;
  release?(): Promise<void>;
}
export interface BeatThisOrt {
  readonly InferenceSession: {
    create(bytes: Uint8Array, options?: { executionProviders?: string[] }): Promise<OrtSession>;
  };
  readonly Tensor: new (type: "float32", data: Float32Array, dims: readonly number[]) => unknown;
}
export interface BeatThisProgress {
  readonly stage: "model" | "spectrogram" | "inference";
  readonly fraction: number;
}
export type BeatThisPostprocessing = "minimal" | "dbn";
export interface BeatThisAnalyzeOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: BeatThisProgress) => void;
  /** Overrides the tracker's postprocessor for this call only. */
  readonly postprocessing?: BeatThisPostprocessing;
}
export interface BeatThisOptions {
  readonly ort: BeatThisOrt;
  readonly model?: "small0" | "final0";
  /** Defaults to minimal for compatibility; Python's native default is DBN. */
  readonly postprocessing?: BeatThisPostprocessing;
  readonly modelUrl?: string | URL;
  readonly modelSha256?: string;
  readonly fetch?: typeof fetch;
  readonly executionProviders?: string[];
  readonly onProgress?: (progress: BeatThisProgress) => void;
}
export interface BeatThisResult {
  readonly beats: number[];
  readonly downbeats: number[];
  readonly beatLogits: Float32Array;
  readonly downbeatLogits: Float32Array;
  readonly fps: 50;
  readonly durationSeconds: number;
}
export interface BeatThis {
  analyze(audio: Float32Array, options?: BeatThisAnalyzeOptions): Promise<BeatThisResult>;
  /** Releases the session; a subsequent analyze call reloads it. Rejects while busy. */
  dispose(): Promise<void>;
}
export declare const SAMPLE_RATE: 22050;
export declare const MODELS: Readonly<Record<"small0" | "final0", Readonly<{
  url: string; revision: string; file: string; sha256: string; bytes: number;
}>>>;
export declare function createBeatThis(options: BeatThisOptions): BeatThis;
