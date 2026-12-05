/// <reference lib="webworker" />
/**
 * LV-Chordia chord detection in a Worker: the tuning, the constant-Q front end and the networks are heavy, so they never run on the page's thread. The page posts the
 * audio, gets progress events back, and cancels by terminating this worker (the network run itself cannot be interrupted). The Soxr resampler the front end needs is the
 * wasm the analysis package ships; the build emits it as a hashed asset and the package finds it next to its entry.
 */
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "ort-asset:wasm";
import glueUrl from "ort-asset:loader";
import { createAnalyzer, defaultAnalyzerId, type DescribedAnalyzer } from "@audiorective/analysis";

export interface ChordRequest {
  id: number;
  channels: Float32Array[];
  sampleRate: number;
}
export type ChordStage = "model" | "tuning" | "cqt" | "inference" | "decoding";
/** one chord stretch, in seconds from the start of the audio: Harte label */
export type ChordSpan = [start: number, end: number, label: string];
export type ChordMessage =
  | { id: number; type: "progress"; stage: ChordStage; fraction: number }
  | { id: number; type: "done"; segments: ChordSpan[] }
  | { id: number; type: "error"; message: string };

// the wasm file is emitted next to the app with a relative URL; this worker runs the network itself, so one thread and no proxy
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(glueUrl, self.location.href).href };
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
// onnxruntime-web 1.23 logs a harmless "Unknown CPU vendor" warning from its wasm core through console.error on some CPUs; errors only
ort.env.logLevel = "error";

let analyzer: DescribedAnalyzer<"chords"> | undefined;

self.onmessage = async (event: MessageEvent<ChordRequest>) => {
  const { id, channels, sampleRate } = event.data;
  try {
    analyzer ??= await createAnalyzer(defaultAnalyzerId("chords"), { ort });
    const r = await analyzer(
      { channels, sampleRate },
      {
        onProgress: (fraction, stage) => self.postMessage({ id, type: "progress", stage: stage as ChordStage, fraction } satisfies ChordMessage),
      },
    );
    self.postMessage({ id, type: "done", segments: r.segments.map((s): ChordSpan => [s.start, s.end, s.label]) } satisfies ChordMessage);
  } catch (e) {
    analyzer = undefined; // a failed load is retried from scratch
    self.postMessage({ id, type: "error", message: e instanceof Error ? e.message : String(e) } satisfies ChordMessage);
  }
};
