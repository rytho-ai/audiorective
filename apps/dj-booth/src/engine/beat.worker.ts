// Beat This! and S-KEY off the main thread: one analyzer (one onnx session) per model, living as long as the worker. Follows
// docs/analysis.md ("Host the ONNX Runtime files"): the wasm entry of onnxruntime-web, its two files as URLs through the vite-ort plugin,
// per-call onProgress so every queued track drives its own progress bar, abort through a message. The vendored OpenMIRLab entries
// download and checksum-verify the models; a committed copy is passed as a custom modelUrl with its sha256. The key (S-KEY, ~1 s) runs
// on the same channels right after the beats, in the same onnxruntime instance.
import * as ort from "onnxruntime-web/wasm";
import glueUrl from "ort-asset:loader";
import wasmUrl from "ort-asset:wasm";
import { beatThisAnalyzer } from "@audiorective/analysis/beat-this";
import { skeyAnalyzer } from "@audiorective/analysis/skey";
import type { TrackKey } from "./key";

export type BeatRequest =
  | {
      type: "analyze";
      id: number;
      channels: Float32Array[];
      sampleRate: number;
      /** the pinned model; without `modelUrl` it is downloaded from Hugging Face */
      model: "small0" | "final0";
      /** a copy of the model served by this app, with the sha256 it must have */
      modelUrl?: string;
      modelSha256?: string;
      /** the committed S-KEY copy and its sha256 */
      keyModelUrl: string;
      keyModelSha256: string;
      postprocessing: "dbn" | "peaks";
      threads: number;
    }
  | { type: "cancel"; id: number };
export type BeatReply =
  | { type: "progress"; id: number; stage: "model" | "spectrogram" | "inference" | "key"; fraction: number }
  | { type: "done"; id: number; result: unknown; key: TrackKey | null; ms: number; keyMs: number }
  | { type: "error"; id: number; name: string; message: string };

ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(glueUrl, self.location.href).href };
ort.env.wasm.proxy = false;

const post = (m: BeatReply) => (self as unknown as Worker).postMessage(m);
/** one analyzer per model, keyed by what it loads */
const analyzers = new Map<string, ReturnType<typeof beatThisAnalyzer>>();
const keyAnalyzers = new Map<string, ReturnType<typeof skeyAnalyzer>>();
/**
 * A missing committed model must fail with its name, not with ONNX Runtime's "protobuf parsing failed": a dev server answers a missing static
 * file with the app's index.html, so check the status and the content type before handing the URL to the analyzer.
 */
async function checkModel(url: string, what = "Beat"): Promise<void> {
  const file = new URL(url).pathname.split("/").pop() ?? url;
  let ok = false;
  try {
    const res = await fetch(url, { method: "HEAD" });
    ok = res.ok && !(res.headers.get("content-type") ?? "").includes("text/html");
  } catch {
    ok = false;
  }
  if (!ok)
    throw Object.assign(
      new Error(
        new URL(url).origin === self.location.origin
          ? `${what} model ${file} is missing from apps/dj-booth/public/models (it is committed: restore it from git).`
          : `${what} model ${file} could not be fetched from ${new URL(url).host}.`,
      ),
      { name: "ModelMissingError" },
    );
}

const controllers = new Map<number, AbortController>();

self.onmessage = async (event: MessageEvent<BeatRequest>) => {
  const msg = event.data;
  if (msg.type === "cancel") {
    controllers.get(msg.id)?.abort();
    return;
  }
  const { id } = msg;
  const controller = new AbortController();
  controllers.set(id, controller);
  const t0 = performance.now();
  try {
    const cacheKey = msg.modelUrl ?? msg.model;
    let analyze = analyzers.get(cacheKey);
    if (!analyze) {
      if (msg.modelUrl) await checkModel(msg.modelUrl);
      ort.env.wasm.numThreads = msg.threads;
      analyze = beatThisAnalyzer({
        model: msg.model,
        ...(msg.modelUrl ? { modelUrl: msg.modelUrl, modelSha256: msg.modelSha256 } : {}),
        ort: ort as never,
      });
      analyzers.set(cacheKey, analyze);
    }
    const result = await analyze(
      { channels: msg.channels, sampleRate: msg.sampleRate },
      {
        signal: controller.signal,
        postprocessing: msg.postprocessing,
        onProgress: ({ stage, fraction }) => post({ type: "progress", id, stage, fraction }),
      },
    );
    const ms = performance.now() - t0;
    // the key is a bonus on top of the beats: if it cannot be found the track still gets its grid, and the key reads "—"
    let key: TrackKey | null = null;
    const k0 = performance.now();
    try {
      let skey = keyAnalyzers.get(msg.keyModelUrl);
      if (!skey) {
        await checkModel(msg.keyModelUrl, "Key");
        skey = skeyAnalyzer({ modelUrl: msg.keyModelUrl, modelSha256: msg.keyModelSha256, ort: ort as never });
        keyAnalyzers.set(msg.keyModelUrl, skey);
      }
      const k = await skey(
        { channels: msg.channels, sampleRate: msg.sampleRate },
        {
          signal: controller.signal,
          onProgress: ({ stage, fraction }) => stage === "inference" && post({ type: "progress", id, stage: "key", fraction }),
        },
      );
      key = { tonic: k.tonic, mode: k.mode, confidence: k.confidence };
    } catch (e) {
      if (controller.signal.aborted) throw e;
      console.warn("[beat.worker] key analysis failed:", e);
    }
    post({ type: "progress", id, stage: "key", fraction: 1 });
    post({ type: "done", id, result, key, ms, keyMs: performance.now() - k0 });
  } catch (e) {
    const err = e as Error;
    const fromHub = !msg.modelUrl && err?.name === "AnalysisRequestError";
    const hint = fromHub ? ` (the model comes from Hugging Face: check the connection, or choose small0 in Settings → Library.)` : "";
    post({ type: "error", id, name: err?.name ?? "Error", message: String(err?.message ?? err) + hint });
  } finally {
    controllers.delete(id);
  }
};
