export interface Asset { url: string; sha256: string }
export interface Progress { stage: 'model' | 'frontend' | 'inference'; fraction: number }
export interface DDCOptions {
  ort: any;
  model?: Asset;
  frontend?: Asset;
  fetch?: typeof globalThis.fetch;
  executionProviders?: string[];
  threshold?: number;
  onProgress?: (progress: Progress) => void;
}
export interface AnalyzeOptions { signal?: AbortSignal; threshold?: number; onProgress?: (progress: Progress) => void }
export interface DDCResult {
  salience: Float32Array;
  onsetFrames: number[];
  onsets: number[];
  sampleRate: 44100;
  frameRate: 100;
  threshold: number;
  difficulty: 'CHALLENGE';
}
export const MODEL: Readonly<{ repo: string; revision: string; model: Readonly<Asset>; frontend: Readonly<Asset> }>;
export const SAMPLE_RATE: 44100;
export const FRAME_RATE: 100;
export const DEFAULT_THRESHOLD: 0.2;
export function createDDCOnset(options: DDCOptions): {
  analyze(audio: Float32Array, options?: AnalyzeOptions): Promise<DDCResult>;
  dispose(): Promise<void>;
};
