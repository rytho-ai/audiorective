/**
 * Transient (onset) analysis for the Waveform tab: the Worker client, the result cache and the session store.
 * - The Worker runs DDC (onnxruntime-web, wasm); cancelling terminates it, so Cancel is instant (the model reloads next time).
 * - Results are cached in IndexedDB per audio content hash and threshold, so the same audio is never analysed twice, in any project.
 * - The times found for a source are kept for the session, so a clip cut from the same recording shows the markers without a new run.
 */
import type { AudioClip } from "@audiorective/daw/project";
import type { OnsetMessage, OnsetRequest, OnsetStage } from "./onset-worker";

export type { OnsetStage };

/** The salience a peak needs to count as a transient: the upstream music setting. */
export const DEFAULT_ONSET_THRESHOLD = 0.2;

const DB = "studio-onset-cache";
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

/** The cache key of an audio hash and a threshold. */
export const onsetKey = (hash: string, threshold: number): string => `${hash}|ddc|${threshold}`;

export async function onsetCacheGet(key: string): Promise<number[] | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise<number[] | undefined>((ok) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => ok(req.result as number[] | undefined);
    req.onerror = () => ok(undefined);
  }).finally(() => db.close());
}

export async function onsetCachePut(key: string, times: number[]): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((ok) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(times, key);
    tx.oncomplete = () => ok();
    tx.onerror = () => ok();
    tx.onabort = () => ok();
  }).finally(() => db.close());
}

let worker: Worker | undefined;
let nextId = 0;

export interface OnsetRun {
  result: Promise<number[]>;
  cancel(): void;
}

/** Run DDC on mono audio in the Worker; the times are seconds from the start of `mono`. `onProgress` gets the stage and its 0..1 fraction. */
export function runOnsets(
  mono: Float32Array,
  sampleRate: number,
  threshold: number,
  onProgress: (stage: OnsetStage, fraction: number) => void,
): OnsetRun {
  const id = ++nextId;
  const w = (worker ??= new Worker(new URL("./onset-worker.ts", import.meta.url), { type: "module" }));
  let settle: { ok(r: number[]): void; fail(e: unknown): void } | undefined;
  const result = new Promise<number[]>((ok, fail) => (settle = { ok, fail }));
  const onMessage = (event: MessageEvent<OnsetMessage>) => {
    const m = event.data;
    if (m.id !== id) return;
    if (m.type === "progress") return onProgress(m.stage, m.fraction);
    w.removeEventListener("message", onMessage);
    if (m.type === "done") settle!.ok(m.times);
    else settle!.fail(new Error(m.message));
  };
  w.addEventListener("message", onMessage);
  w.addEventListener("error", (e) => settle!.fail(new Error(e.message || "worker failed")), { once: true });
  const request: OnsetRequest = { id, threshold, channels: [mono], sampleRate };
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

// ---------------------------------------------------------------- the session store

interface Found {
  /** seconds of the source recording the analysis covered */
  from: number;
  to: number;
  threshold: number;
  /** seconds from the start of the source recording, whole span */
  times: number[];
}
const byRecording = new WeakMap<object, Found>();

/** The source a clip is cut from, as the analysis reads it: the recording object, and where the clip's source starts in it, in seconds. */
function sourceOf(clip: AudioClip): { recording: object; offset: number; seconds: number } {
  const src = clip.stretch?.source ?? clip;
  const sr = clip.sampleRate;
  if (src.media) return { recording: src.media, offset: src.startFrame / sr, seconds: src.frameCount / sr };
  return { recording: src.channels!, offset: 0, seconds: src.channels![0]!.length / sr };
}

/** Remember the transients found for `clip` (seconds from the start of the clip's source). */
export function rememberOnsets(clip: AudioClip, threshold: number, times: readonly number[]): void {
  const { recording, offset, seconds } = sourceOf(clip);
  const earlier = byRecording.get(recording);
  const keep = earlier && earlier.threshold === threshold ? earlier : undefined;
  const from = Math.min(offset, keep?.from ?? offset);
  const to = Math.max(offset + seconds, keep?.to ?? offset + seconds);
  const merged = new Map<number, true>();
  for (const t of keep?.times ?? []) if (t < offset || t > offset + seconds) merged.set(t, true);
  for (const t of times) merged.set(offset + t, true);
  byRecording.set(recording, { from, to, threshold, times: [...merged.keys()].sort((a, b) => a - b) });
}

/** The transients remembered for `clip` (seconds from the start of its source), or undefined when its span was not analysed at this threshold. */
export function recalledOnsets(clip: AudioClip, threshold: number): number[] | undefined {
  const { recording, offset, seconds } = sourceOf(clip);
  const found = byRecording.get(recording);
  if (!found || found.threshold !== threshold || found.from > offset + 1e-6 || found.to < offset + seconds - 1e-6) return undefined;
  return found.times.filter((t) => t >= offset && t <= offset + seconds).map((t) => t - offset);
}

/** Where the clip's source window starts in its recording, in seconds: the base `carryOnsets` measures the pieces of a split against. */
export function sourceStart(clip: AudioClip): number {
  return (clip.stretch?.source ?? clip).sourceOffset;
}

/**
 * After a clip is split, give each piece the markers that fall inside it. A piece cut from a saved file shares the recording, so it already recalls them;
 * a piece of in-memory audio owns new sample arrays and would start empty, so its share is stored here. `from` is `sourceStart` of the clip before the
 * split, `times` its markers in seconds from the start of its source. A marker exactly at the cut belongs to the piece that starts there.
 */
export function carryOnsets(pieces: readonly AudioClip[], from: number, threshold: number, times: readonly number[]): void {
  for (const piece of pieces) {
    if (recalledOnsets(piece, threshold)) continue;
    const start = sourceStart(piece) - from;
    const { seconds } = sourceOf(piece);
    const own = times.filter((s) => s >= start - 1e-6 && s < start + seconds - 1e-6).map((s) => Math.max(0, s - start));
    rememberOnsets(piece, threshold, own);
  }
}
