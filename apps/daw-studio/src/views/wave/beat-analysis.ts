/**
 * Beat analysis for the Waveform tab: the Worker client, the result cache and the model check.
 * - The Worker runs Beat This! (onnxruntime-web, wasm); cancelling terminates it, so Cancel is instant (the model reloads next time).
 * - Results are cached in IndexedDB per audio content hash and model URL, so the same audio is never analysed twice, in any project.
 */
import { beatsCatalog } from "@audiorective/analysis/beats";
import { defaultAnalyzerId } from "@audiorective/analysis";
import type { BeatMessage, BeatRequest } from "./beat-worker";

export interface AnalysisResult {
  beats: number[];
  downbeats: number[];
  bpm?: number;
  tempoCandidates?: { bpm: number; weight: number }[];
}
export type AnalysisStage = "model" | "spectrogram" | "inference";

/** The model the studio loads unless the setting says otherwise: a path relative to the page, so a build under any subpath finds it. */
export const DEFAULT_MODEL_URL = "models/beat_this_small0.onnx";
export const DEFAULT_MODEL_BYTES = 10.5e6;

/** SHA-256 of the small model's copy beside the app (`openmirlab/beat-this-onnx`), which is what the default file must be. */
export const SMALL0_SHA256 = "74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d";
/** The catalog id the copy beside the app belongs to. */
const LOCAL_COPY_ID = "beats/beat-this-small0";
/** The setting words `small0` and `final0` (the first versions of the setting) name these analyzers. */
const LEGACY_WORD: Record<string, string> = { small0: "beats/beat-this-small0", final0: "beats/beat-this-final0" };

/** Download size of a catalog analyzer, for the approval of a model that is not fetched from this origin. */
export const downloadBytes = (analyzer: string): number => beatsCatalog.find((info) => info.id === analyzer)?.downloadBytes ?? 0;

/**
 * What the beat model setting means. The setting is one string:
 * - `small0` or `final0`: the pinned Hugging Face download of that catalog analyzer (the entry verifies it);
 * - the default path `models/beat_this_small0.onnx`: a copy of the small model beside the app, checked against its SHA-256;
 * - any other URL: a model the person hosts, which must carry its SHA-256 as `#sha256=<64 hex digits>` (the check is made before a session is created);
 *   it runs as the chosen analyzer (`analyzer`, a `catalog("beats")` id).
 */
export type BeatModelSpec = { analyzer: string; modelUrl?: string; modelSha256?: string };

/**
 * The setting string to analyse with, from the chosen analyzer id and the model URL setting. The default path follows the analyzer: the copy beside the
 * app for the small model, the pinned download of any other (`small0` / `final0` typed by hand and custom URLs stay as written).
 */
export function effectiveModelSetting(analyzer: string, urlSetting: string): string {
  if (urlSetting.trim() !== DEFAULT_MODEL_URL || analyzer === LOCAL_COPY_ID) return urlSetting;
  return Object.entries(LEGACY_WORD).find(([, id]) => id === analyzer)?.[0] ?? urlSetting;
}

export function parseModelSetting(setting: string, analyzer: string = defaultAnalyzerId("beats")): BeatModelSpec {
  const value = setting.trim();
  if (value in LEGACY_WORD) return { analyzer: LEGACY_WORD[value]! };
  const hash = value.indexOf("#");
  const location = hash < 0 ? value : value.slice(0, hash);
  const fragment = hash < 0 ? "" : value.slice(hash + 1);
  const sha = /^sha256=([0-9a-f]{64})$/i.exec(fragment)?.[1]?.toLowerCase();
  if (hash >= 0 && !sha) throw new Error("The beat model URL's #sha256= must be followed by 64 hex digits.");
  if (sha) return { analyzer, modelUrl: absoluteModelUrl(location), modelSha256: sha };
  if (location === DEFAULT_MODEL_URL) return { analyzer: LOCAL_COPY_ID, modelUrl: absoluteModelUrl(location), modelSha256: SMALL0_SHA256 };
  throw new Error(
    `A beat model at "${location}" needs its SHA-256 so it can be verified: write the URL as "${location}#sha256=<64 hex digits>", or use small0 or final0 for the pinned downloads.`,
  );
}

const DB = "studio-beat-cache";
const STORE = "results";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((ok) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => ok(req.result);
      req.onerror = () => ok(null);
    } catch {
      ok(null); // storage blocked: analysis still works, it just is not remembered
    }
  });
}

export async function cacheGet(key: string): Promise<AnalysisResult | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise<AnalysisResult | undefined>((ok) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => ok(req.result as AnalysisResult | undefined);
    req.onerror = () => ok(undefined);
  }).finally(() => db.close());
}

export async function cachePut(key: string, value: AnalysisResult): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((ok) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => ok();
    tx.onerror = () => ok();
    tx.onabort = () => ok();
  }).finally(() => db.close());
}

/** SHA-256 of the samples (hex); a 53-bit hash where `crypto.subtle` is missing (a page served over plain http). */
export async function hashAudio(mono: Float32Array, sampleRate: number): Promise<string> {
  const head = new TextEncoder().encode(`${sampleRate}:${mono.length}:`);
  if (globalThis.crypto?.subtle) {
    const bytes = new Uint8Array(head.length + mono.byteLength);
    bytes.set(head);
    bytes.set(new Uint8Array(mono.buffer, mono.byteOffset, mono.byteLength), head.length);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  let h1 = 0xdeadbeef ^ mono.length;
  let h2 = 0x41c6ce57 ^ sampleRate;
  const ints = new Int32Array(mono.buffer, mono.byteOffset, mono.length);
  for (let i = 0; i < ints.length; i++) {
    h1 = Math.imul(h1 ^ ints[i]!, 2654435761);
    h2 = Math.imul(h2 ^ ints[i]!, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

export const absoluteModelUrl = (url: string): string => new URL(url, document.baseURI).href;
/** The model setting without its `#sha256=` part: the address to fetch. */
export const modelAddress = (setting: string): string => setting.split("#")[0]!;

export type ModelCheck = { ok: true; bytes: number } | { ok: false; reason: "missing" | "network" };

/** Is there a model at the URL? A dev server answers a missing file with its index page, so an HTML answer counts as missing. */
export async function checkModel(url: string): Promise<ModelCheck> {
  try {
    const res = await fetch(absoluteModelUrl(url), { method: "HEAD" });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || /html/i.test(type)) return { ok: false, reason: "missing" };
    return { ok: true, bytes: Number(res.headers.get("content-length")) || 0 };
  } catch {
    return { ok: false, reason: "network" };
  }
}

let worker: Worker | undefined;
let nextId = 0;

export interface AnalyzeRun {
  result: Promise<AnalysisResult>;
  cancel(): void;
}

/** Run Beat This! on mono audio in the Worker. `onProgress` gets the stage and its 0..1 fraction. */
export function runAnalysis(
  mono: Float32Array,
  sampleRate: number,
  spec: BeatModelSpec,
  onProgress: (stage: AnalysisStage, fraction: number) => void,
): AnalyzeRun {
  const id = ++nextId;
  const w = (worker ??= new Worker(new URL("./beat-worker.ts", import.meta.url), { type: "module" }));
  let settle: { ok(r: AnalysisResult): void; fail(e: unknown): void } | undefined;
  const result = new Promise<AnalysisResult>((ok, fail) => (settle = { ok, fail }));
  const onMessage = (event: MessageEvent<BeatMessage>) => {
    const m = event.data;
    if (m.id !== id) return;
    if (m.type === "progress") return onProgress(m.stage, m.fraction);
    w.removeEventListener("message", onMessage);
    if (m.type === "done") settle!.ok({ beats: m.beats, downbeats: m.downbeats, bpm: m.bpm, tempoCandidates: m.tempoCandidates });
    else settle!.fail(new Error(m.message));
  };
  w.addEventListener("message", onMessage);
  w.addEventListener("error", (e) => settle!.fail(new Error(e.message || "worker failed")), { once: true });
  const request: BeatRequest = { id, ...spec, channels: [mono], sampleRate };
  w.postMessage(request, [mono.buffer]);
  return {
    result,
    cancel() {
      w.removeEventListener("message", onMessage);
      if (worker === w) {
        w.terminate();
        worker = undefined;
      }
      settle!.fail(new DOMException("cancelled", "AbortError"));
    },
  };
}
