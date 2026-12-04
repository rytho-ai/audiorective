// The beat and key analyzers off the main thread, built with createAnalyzer from a catalog id: one analyzer (one onnx session) per id, living as long as the worker. Follows
// docs/analysis.md ("Host the ONNX Runtime files"): the wasm entry of onnxruntime-web, its two files as URLs through the vite-ort plugin,
// per-call onProgress so every queued track drives its own progress bar, abort through a message. The vendored OpenMIRLab entries
// download and checksum-verify the models; a committed copy is passed as modelUrl + modelSha256 to createAnalyzer. The key (S-KEY ~1 s, or
// the DSP finder with no model) runs on the same channels right after the beats, in the same onnxruntime instance; so do the sound tags (EfficientAT,
// downloaded from Hugging Face on the first call, the whole track in one pass) when they are on, then the chords (LV-Chordia, 9.6 MB from Hugging Face on the first
// call; its Soxr resampler is the wasm the analysis package ships, which Vite emits as a hashed asset next to the worker) when they are on.
import * as ort from "onnxruntime-web/wasm";
import glueUrl from "ort-asset:loader";
import wasmUrl from "ort-asset:wasm";
import { createAnalyzer, type DescribedAnalyzer } from "@audiorective/analysis";
import { isAnalyzerId, type ModelChoice } from "./models";
import type { TrackKey } from "./key";
import { storedChords, type TrackChord } from "./chords";
import { storedTags, type TrackTag } from "./tags";

export type BeatRequest =
  | {
      type: "analyze";
      id: number;
      channels: Float32Array[];
      sampleRate: number;
      /** the beat analyzer: a catalog id and, when this app serves a copy of its model, the URL and sha256; without one it downloads from Hugging Face */
      beat: ModelChoice;
      /** the key analyzer, the same way */
      key: ModelChoice;
      /** the tag analyzer, or null for no tags */
      tags: ModelChoice | null;
      /** the chord analyzer, or null for no chords */
      chords: ModelChoice | null;
      postprocessing: "dbn" | "peaks";
      threads: number;
    }
  | { type: "cancel"; id: number };
export type BeatReply =
  | { type: "progress"; id: number; stage: "model" | "spectrogram" | "inference" | "key" | "tags" | "chords"; fraction: number }
  | {
      type: "done";
      id: number;
      result: unknown;
      key: TrackKey | null;
      tags: TrackTag[] | null;
      chords: TrackChord[] | null;
      ms: number;
      keyMs: number;
      tagsMs: number;
      chordsMs: number;
    }
  | { type: "error"; id: number; name: string; message: string };

ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(glueUrl, self.location.href).href };
ort.env.wasm.proxy = false;

const post = (m: BeatReply) => (self as unknown as Worker).postMessage(m);
/** the committed copy of a model, when the app serves one, as `createAnalyzer` options */
const local = (c: ModelChoice) => (c.modelUrl ? { modelUrl: c.modelUrl, modelSha256: c.modelSha256 } : {});
/** one analyzer per id and post-processing, living as long as the worker (the post-processing is fixed when an analyzer is made) */
const analyzers = new Map<string, DescribedAnalyzer<"beats">>();
const keyAnalyzers = new Map<string, DescribedAnalyzer<"key">>();
const tagAnalyzers = new Map<string, DescribedAnalyzer<"tags">>();
const chordAnalyzers = new Map<string, DescribedAnalyzer<"chords">>();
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

/** LV-Chordia reports four stages of its own; the bar shows them as one, in the share of time each took on two minutes of audio (one wasm thread): 4 %, 8 %, 87 % and 1 % */
const CHORD_STAGES: Record<string, [number, number]> = { tuning: [0, 0.04], cqt: [0.04, 0.08], inference: [0.12, 0.87], decoding: [0.99, 0.01] };
const chordsFraction = (stage: string | undefined, fraction: number) => {
  const [base, span] = CHORD_STAGES[stage ?? ""] ?? [0, 0];
  return base + span * fraction;
};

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
    const beatKey = `${msg.beat.id}|${msg.postprocessing}`;
    let analyze = analyzers.get(beatKey);
    if (!analyze) {
      if (!isAnalyzerId("beats", msg.beat.id)) throw new TypeError(`"${msg.beat.id}" is not a beats analyzer id.`);
      if (msg.beat.modelUrl) await checkModel(msg.beat.modelUrl);
      ort.env.wasm.numThreads = msg.threads;
      // one onnx session per id: the other post-processing's analyzer of this id is released before this one loads its own
      const other = analyzers.get(`${msg.beat.id}|${msg.postprocessing === "dbn" ? "peaks" : "dbn"}`);
      analyzers.delete(`${msg.beat.id}|${msg.postprocessing === "dbn" ? "peaks" : "dbn"}`);
      await other?.dispose();
      analyze = await createAnalyzer(msg.beat.id, { ort, postprocessing: msg.postprocessing, ...local(msg.beat) });
      analyzers.set(beatKey, analyze);
    }
    const result = await analyze(
      { channels: msg.channels, sampleRate: msg.sampleRate },
      {
        signal: controller.signal,
        onProgress: (fraction, stage) => post({ type: "progress", id, stage: stage as "model" | "spectrogram" | "inference", fraction }),
      },
    );
    const ms = performance.now() - t0;
    // the key is a bonus on top of the beats: if it cannot be found the track still gets its grid, and the key reads "—"
    let key: TrackKey | null = null;
    const k0 = performance.now();
    try {
      let findKey = keyAnalyzers.get(msg.key.id);
      if (!findKey) {
        if (!isAnalyzerId("key", msg.key.id)) throw new TypeError(`"${msg.key.id}" is not a key analyzer id.`);
        if (msg.key.modelUrl) await checkModel(msg.key.modelUrl, "Key");
        findKey = await createAnalyzer(msg.key.id, { ort, ...local(msg.key) });
        keyAnalyzers.set(msg.key.id, findKey);
      }
      const k = await findKey(
        { channels: msg.channels, sampleRate: msg.sampleRate },
        // S-KEY reports its model download too; the bar shows the inference only
        { signal: controller.signal, onProgress: (fraction, stage) => stage !== "model" && post({ type: "progress", id, stage: "key", fraction }) },
      );
      key = { tonic: k.tonic, mode: k.mode, confidence: k.confidence };
    } catch (e) {
      if (controller.signal.aborted) throw e;
      console.warn("[beat.worker] key analysis failed:", e);
    }
    const keyMs = performance.now() - k0;
    post({ type: "progress", id, stage: "key", fraction: 1 });
    // the tags are a bonus too (the model comes from Hugging Face): if they cannot be found the track keeps its grid and key, and shows no tags
    let tags: TrackTag[] | null = null;
    const g0 = performance.now();
    if (msg.tags) {
      const choice = msg.tags;
      try {
        let tag = tagAnalyzers.get(choice.id);
        if (!tag) {
          if (!isAnalyzerId("tags", choice.id)) throw new TypeError(`"${choice.id}" is not a tags analyzer id.`);
          if (choice.modelUrl) await checkModel(choice.modelUrl, "Tag");
          tag = await createAnalyzer(choice.id, { ort, ...local(choice) });
          tagAnalyzers.set(choice.id, tag);
        }
        const found = await tag(
          { channels: msg.channels, sampleRate: msg.sampleRate },
          // the first call downloads the model (4 MB); the bar shows the inference only
          {
            signal: controller.signal,
            onProgress: (fraction, stage) => stage !== "model" && post({ type: "progress", id, stage: "tags", fraction }),
          },
        );
        tags = storedTags(found);
      } catch (e) {
        if (controller.signal.aborted) throw e;
        console.warn("[beat.worker] tag analysis failed:", e);
      }
      post({ type: "progress", id, stage: "tags", fraction: 1 });
    }
    const tagsMs = performance.now() - g0;
    // the chords are a bonus as well (9.6 MB from Hugging Face): without them the track keeps its grid, key and tags, and the decks show no chord
    let chords: TrackChord[] | null = null;
    const c0 = performance.now();
    if (msg.chords) {
      const choice = msg.chords;
      try {
        let chordia = chordAnalyzers.get(choice.id);
        if (!chordia) {
          if (!isAnalyzerId("chords", choice.id)) throw new TypeError(`"${choice.id}" is not a chords analyzer id.`);
          if (choice.modelUrl) await checkModel(choice.modelUrl, "Chord");
          chordia = await createAnalyzer(choice.id, { ort, ...local(choice) });
          chordAnalyzers.set(choice.id, chordia);
        }
        const found = await chordia(
          { channels: msg.channels, sampleRate: msg.sampleRate },
          // the first call downloads the model; the bar shows the work after it (tuning, features, network, decoding) as one stage
          {
            signal: controller.signal,
            onProgress: (fraction, stage) =>
              stage !== "model" && post({ type: "progress", id, stage: "chords", fraction: chordsFraction(stage, fraction) }),
          },
        );
        chords = storedChords(found);
      } catch (e) {
        if (controller.signal.aborted) throw e;
        console.warn("[beat.worker] chord analysis failed:", e);
      }
      post({ type: "progress", id, stage: "chords", fraction: 1 });
    }
    post({ type: "done", id, result, key, tags, chords, ms, keyMs, tagsMs, chordsMs: performance.now() - c0 });
  } catch (e) {
    const err = e as Error;
    const fromHub = !msg.beat.modelUrl && err?.name === "AnalysisRequestError";
    const hint = fromHub ? ` (the model comes from Hugging Face: check the connection, or choose the small model in Settings → Library.)` : "";
    post({ type: "error", id, name: err?.name ?? "Error", message: String(err?.message ?? err) + hint });
  } finally {
    controllers.delete(id);
  }
};
