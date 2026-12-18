/// <reference lib="webworker" />
/**
 * One analysis category in a Worker. The page posts the audio and the catalog id to run; the worker makes the analyzer with
 * `createAnalyzer(id, { ort })`, keeps it for the next run of the same id, and posts progress events and the result back.
 * Cancelling is `worker.terminate()`: a network run cannot be interrupted.
 */
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "ort-asset:wasm";
import glueUrl from "ort-asset:loader";
import { createAnalyzer, type AnalysisKind, type AnalysisResults, type AnalyzerId, type DescribedAnalyzer } from "@audiorective/analysis";
import { measureSpectrogram } from "@audiorective/analysis/dsp";
import { melColumns, type MelImage } from "./spectro";

export interface AnalysisRequest {
  id: number;
  /** An analysis kind, or "spectrogram": the mel image of the lane, computed here with the package's spectral helpers. */
  kind: AnalysisKind | "spectrogram";
  analyzerId: AnalyzerId | "spectrogram/mel";
  channels: Float32Array[];
  sampleRate: number;
}
export type AnalysisMessage =
  | { id: number; type: "progress"; stage: string; fraction: number }
  | { id: number; type: "done"; result: AnalysisResults[AnalysisKind] | MelImage; seconds: number }
  | { id: number; type: "error"; message: string };

// onnxruntime-web: one thread (no cross-origin isolation needed), no proxy worker, files from the app's own origin
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(glueUrl, self.location.href).href };
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.logLevel = "error"; // 1.23 prints a harmless "Unknown CPU vendor" warning through console.error on some CPUs

let current: { analyzerId: string; analyzer: DescribedAnalyzer<AnalysisKind> } | undefined;

self.onmessage = async (event: MessageEvent<AnalysisRequest>) => {
  const { id, kind, analyzerId, channels, sampleRate } = event.data;
  try {
    if (kind === "spectrogram") {
      const started = performance.now();
      const samples = channels[0]?.length ?? 0;
      const hop = Math.min(2048, Math.max(256, Math.floor(samples / 700))); // at most about 700 frames, then binned to the lane width
      const spec = measureSpectrogram(
        { channels, sampleRate },
        { fftSize: 2048, hop, scale: "mel", melBands: 48, minHz: 30, maxHz: Math.min(8000, sampleRate / 2) },
      );
      const result = melColumns(spec.data, spec.frames, spec.bins, 700);
      self.postMessage({ id, type: "done", result, seconds: (performance.now() - started) / 1000 } satisfies AnalysisMessage);
      return;
    }
    if (current?.analyzerId !== analyzerId) {
      await current?.analyzer.dispose();
      current = undefined;
      current = { analyzerId, analyzer: await createAnalyzer(analyzerId as AnalyzerId, { ort }) };
    }
    const started = performance.now();
    const result = await current.analyzer(
      { channels, sampleRate },
      { onProgress: (fraction, stage) => self.postMessage({ id, type: "progress", stage: stage ?? "", fraction } satisfies AnalysisMessage) },
    );
    self.postMessage({ id, type: "done", result, seconds: (performance.now() - started) / 1000 } satisfies AnalysisMessage);
  } catch (e) {
    current = undefined; // a failed load starts again from scratch
    self.postMessage({ id, type: "error", message: e instanceof Error ? e.message : String(e) } satisfies AnalysisMessage);
  }
};
