/** Structural subset of onnxruntime-web; the caller owns runtime and WASM setup. */
export interface TensorLike {
  readonly type: string;
  readonly dims: readonly number[];
  readonly data: unknown;
  dispose(): void;
}
export interface OrtLike {
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => TensorLike;
  InferenceSession: {
    create(bytes: Uint8Array, options: { executionProviders: string[] }): Promise<{
      readonly inputNames: readonly string[];
      readonly outputNames: readonly string[];
      run(feeds: Record<string, never>): Promise<Record<string, TensorLike>>;
      release(): Promise<void>;
    }>;
  };
}
export interface Progress { stage: 'model' | 'inference'; fraction: 0 | 1 }
export interface SKeyResult {
  probs: Float32Array;
  keyIndex: number;
  /** Native model spelling, e.g. "Bb Major" or "B minor". */
  key: string;
  /** Sharp spelling for consumers, e.g. "A#". */
  tonic: string;
  mode: 'major' | 'minor';
  /** Winning softmax probability; not calibrated certainty. */
  confidence: number;
}
export interface SKey {
  analyze(audio: Float32Array, options?: {
    signal?: AbortSignal; onProgress?: (progress: Progress) => void;
  }): Promise<SKeyResult>;
  /** Releases the session. A later analyze call downloads and loads again. */
  dispose(): Promise<void>;
}
export function createSKey(options: {
  ort: OrtLike;
  modelUrl?: string;
  modelSha256?: string;
  fetch?: typeof globalThis.fetch;
  executionProviders?: string[];
  onProgress?: (progress: Progress) => void;
}): SKey;
export const MODEL: Readonly<{
  repo: string; revision: string; file: string; url: string; sha256: string;
  bytes: number; sampleRate: 22050; opset: 17;
  input: Readonly<{ name: 'audio'; type: 'float32'; shape: readonly [1, 'samples'] }>;
  output: Readonly<{ name: 'probs'; type: 'float32'; shape: readonly [1, 24] }>;
}>;
