/// <reference lib="webworker" />
/**
 * DDC onset detection in a Worker: the front end and the network are heavy, so they never run on the page's thread. The page posts the audio
 * and the picking threshold, gets progress events back, and cancels by terminating this worker (the network run itself cannot be interrupted).
 */
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "ort-asset:wasm";
import glueUrl from "ort-asset:loader";
import { createAnalyzer, defaultAnalyzerId, type DescribedAnalyzer } from "@audiorective/analysis";

export interface OnsetRequest {
  id: number;
  /** the salience a peak needs to count, 0 to 1 */
  threshold: number;
  channels: Float32Array[];
  sampleRate: number;
}
export type OnsetStage = "model" | "frontend" | "inference";
export type OnsetMessage =
  | { id: number; type: "progress"; stage: OnsetStage; fraction: number }
  | { id: number; type: "done"; times: number[] }
  | { id: number; type: "error"; message: string };

// the wasm file is emitted next to the app with a relative URL; this worker runs the network itself, so one thread and no proxy
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(glueUrl, self.location.href).href };
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
// onnxruntime-web 1.23 logs a harmless "Unknown CPU vendor" warning from its wasm core through console.error on some CPUs; errors only
ort.env.logLevel = "error";

let analyzer: DescribedAnalyzer<"onsets"> | undefined;
let analyzerFor = -1;

self.onmessage = async (event: MessageEvent<OnsetRequest>) => {
  const { id, threshold, channels, sampleRate } = event.data;
  try {
    if (!analyzer || analyzerFor !== threshold) {
      await analyzer?.dispose();
      analyzer = undefined;
      analyzer = await createAnalyzer(defaultAnalyzerId("onsets"), { ort, threshold });
      analyzerFor = threshold;
    }
    const r = await analyzer(
      { channels, sampleRate },
      {
        onProgress: (fraction, stage) => self.postMessage({ id, type: "progress", stage: stage as OnsetStage, fraction } satisfies OnsetMessage),
      },
    );
    self.postMessage({ id, type: "done", times: [...r.times] } satisfies OnsetMessage);
  } catch (e) {
    analyzer = undefined; // a failed load is retried from scratch
    analyzerFor = -1;
    self.postMessage({ id, type: "error", message: e instanceof Error ? e.message : String(e) } satisfies OnsetMessage);
  }
};
