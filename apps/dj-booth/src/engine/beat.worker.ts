// Beat This! and S-KEY off the main thread: one analyzer (one onnx session) per model, living as long as the worker. Follows
// docs/analysis.md ("Host the ONNX Runtime files"): the wasm entry of onnxruntime-web, its two files as URLs through the vite-ort plugin,
// per-call onProgress so every queued track drives its own progress bar, abort through a message. The key (S-KEY, ~1 s) runs on the same
// channels right after the beats, in the same onnxruntime instance.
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
      modelUrl: string;
      modelSha256: string;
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
/** a `fetch` for the analyzer that refuses a model whose bytes do not hash to `sha256` (a changed or truncated download) */
function verifiedFetch(sha256: string): typeof fetch {
  return async (input, init) => {
    const res = await fetch(input, init);
    if (!res.ok) return res;
    const bytes = await res.arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
    if (digest !== sha256)
      throw Object.assign(
        new Error(`Model ${String(input).split("/").pop()} does not match its checksum (got ${digest.slice(0, 12)}…); not using it.`),
        {
          name: "ModelIntegrityError",
        },
      );
    return new Response(bytes, { status: 200, headers: { "content-type": "application/octet-stream" } });
  };
}
const analyzers = new Map<string, ReturnType<typeof beatThisAnalyzer>>();
const keyAnalyzers = new Map<string, ReturnType<typeof skeyAnalyzer>>();
/**
 * A missing model must fail with its name, not with ONNX Runtime's "protobuf parsing failed": a dev server answers a missing static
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
          : `${what} model ${file} could not be fetched from Hugging Face (${new URL(url).host}): check the connection, or choose small0 in Settings → Library.`,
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
    let analyze = analyzers.get(msg.modelUrl);
    if (!analyze) {
      await checkModel(msg.modelUrl);
      ort.env.wasm.numThreads = msg.threads;
      analyze = beatThisAnalyzer({ modelUrl: msg.modelUrl, ort: ort as never, fetch: verifiedFetch(msg.modelSha256) });
      analyzers.set(msg.modelUrl, analyze);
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
        skey = skeyAnalyzer({ modelUrl: msg.keyModelUrl, ort: ort as never, fetch: verifiedFetch(msg.keyModelSha256) });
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
    post({ type: "error", id, name: err?.name ?? "Error", message: String(err?.message ?? err) });
  } finally {
    controllers.delete(id);
  }
};
