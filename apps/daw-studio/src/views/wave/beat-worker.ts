/// <reference lib="webworker" />
/**
 * Beat This! in a Worker: the spectrogram and the network are heavy, so they never run on the page's thread. The page posts the audio and
 * the model choice, gets progress events back, and cancels by terminating this worker (the network run itself cannot be interrupted).
 */
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "ort-asset:wasm";
import glueUrl from "ort-asset:loader";
import { beatThisAnalyzer, type BeatThisAnalyzer, type BeatThisOrt } from "@audiorective/analysis/beat-this";

export interface BeatRequest {
  id: number;
  /** the pinned model; without `modelUrl` the analyzer downloads it from Hugging Face */
  model: "small0" | "final0";
  /** a model hosted elsewhere, with the SHA-256 its bytes must have */
  modelUrl?: string;
  modelSha256?: string;
  channels: Float32Array[];
  sampleRate: number;
}
export type BeatMessage =
  | { id: number; type: "progress"; stage: "model" | "spectrogram" | "inference"; fraction: number }
  | { id: number; type: "done"; beats: number[]; downbeats: number[]; bpm?: number; tempoCandidates?: { bpm: number; weight: number }[] }
  | { id: number; type: "error"; message: string };

// the wasm file is emitted next to the app with a relative URL; this worker runs the network itself, so one thread and no proxy
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(glueUrl, self.location.href).href };
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
// onnxruntime-web 1.23 logs a harmless "Unknown CPU vendor" warning from its wasm core through console.error on some CPUs; errors only
ort.env.logLevel = "error";

let analyzer: BeatThisAnalyzer | undefined;
let analyzerFor = "";
let job = 0;

self.onmessage = async (event: MessageEvent<BeatRequest>) => {
  const { id, model, modelUrl, modelSha256, channels, sampleRate } = event.data;
  const wanted = modelUrl ? `${modelUrl}#${modelSha256}` : model;
  job = id;
  try {
    if (analyzerFor !== wanted) {
      await analyzer?.dispose();
      analyzerFor = wanted;
      analyzer = beatThisAnalyzer({
        model,
        ...(modelUrl ? { modelUrl, modelSha256 } : {}),
        ort: ort as unknown as BeatThisOrt,
        onProgress: ({ stage, fraction }) => self.postMessage({ id: job, type: "progress", stage, fraction } satisfies BeatMessage),
      });
    }
    const r = await analyzer!({ channels, sampleRate });
    self.postMessage({
      id,
      type: "done",
      beats: [...r.beats],
      downbeats: [...(r.downbeats ?? [])],
      bpm: r.bpm,
      tempoCandidates: r.tempoCandidates?.map((c) => ({ bpm: c.bpm, weight: c.weight })),
    } satisfies BeatMessage);
  } catch (e) {
    analyzer = undefined; // a failed load is retried from scratch
    analyzerFor = "";
    self.postMessage({ id, type: "error", message: e instanceof Error ? e.message : String(e) } satisfies BeatMessage);
  }
};
