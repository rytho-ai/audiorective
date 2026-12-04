/**
 * Chord analysis for the Waveform tab: the Worker client, the result cache and the session store.
 * - The Worker runs LV-Chordia (onnxruntime-web, wasm); cancelling terminates it, so Cancel is instant (the model reloads next time).
 * - Results are cached in IndexedDB per audio content hash, so the same audio is never analysed twice, in any project.
 * - The chords found for a source are kept for the session, so a clip cut from the same recording shows the lane without a new run.
 */
import type { AudioClip } from "@audiorective/daw/project";
import type { ChordMessage, ChordRequest, ChordSpan, ChordStage } from "./chord-worker";

export type { ChordSpan, ChordStage };

const DB = "studio-chord-cache";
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

/** The cache key of an audio hash. */
export const chordKey = (hash: string): string => `${hash}|lv-chordia`;

export async function chordCacheGet(key: string): Promise<ChordSpan[] | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise<ChordSpan[] | undefined>((ok) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => ok(req.result as ChordSpan[] | undefined);
    req.onerror = () => ok(undefined);
  }).finally(() => db.close());
}

export async function chordCachePut(key: string, segments: ChordSpan[]): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((ok) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(segments, key);
    tx.oncomplete = () => ok();
    tx.onerror = () => ok();
    tx.onabort = () => ok();
  }).finally(() => db.close());
}

let worker: Worker | undefined;
let nextId = 0;

export interface ChordRun {
  result: Promise<ChordSpan[]>;
  cancel(): void;
}

/** Run LV-Chordia on mono audio in the Worker; the times are seconds from the start of `mono`. `onProgress` gets the stage and its 0..1 fraction. */
export function runChords(mono: Float32Array, sampleRate: number, onProgress: (stage: ChordStage, fraction: number) => void): ChordRun {
  const id = ++nextId;
  const w = (worker ??= new Worker(new URL("./chord-worker.ts", import.meta.url), { type: "module" }));
  let settle: { ok(r: ChordSpan[]): void; fail(e: unknown): void } | undefined;
  const result = new Promise<ChordSpan[]>((ok, fail) => (settle = { ok, fail }));
  const onMessage = (event: MessageEvent<ChordMessage>) => {
    const m = event.data;
    if (m.id !== id) return;
    if (m.type === "progress") return onProgress(m.stage, m.fraction);
    w.removeEventListener("message", onMessage);
    if (m.type === "done") settle!.ok(m.segments);
    else settle!.fail(new Error(m.message));
  };
  w.addEventListener("message", onMessage);
  w.addEventListener("error", (e) => settle!.fail(new Error(e.message || "worker failed")), { once: true });
  const request: ChordRequest = { id, channels: [mono], sampleRate };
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
  /** stretches in seconds from the start of the source recording */
  segments: ChordSpan[];
}
const byRecording = new WeakMap<object, Found>();

/** The source a clip is cut from, as the analysis reads it: the recording object, and where the clip's source starts in it, in seconds. */
function sourceOf(clip: AudioClip): { recording: object; offset: number; seconds: number } {
  const src = clip.stretch?.source ?? clip;
  const sr = clip.sampleRate;
  if (src.media) return { recording: src.media, offset: src.startFrame / sr, seconds: src.frameCount / sr };
  return { recording: src.channels!, offset: 0, seconds: src.channels![0]!.length / sr };
}

/** Remember the chords found for `clip` (seconds from the start of the clip's source). The latest analysis of a recording replaces the earlier one. */
export function rememberChords(clip: AudioClip, segments: readonly ChordSpan[]): void {
  const { recording, offset, seconds } = sourceOf(clip);
  byRecording.set(recording, { from: offset, to: offset + seconds, segments: segments.map(([s, e, l]) => [offset + s, offset + e, l]) });
}

/** The chords remembered for `clip` (seconds from the start of its source, cut to the clip's span), or undefined when its span was not analysed. */
export function recalledChords(clip: AudioClip): ChordSpan[] | undefined {
  const { recording, offset, seconds } = sourceOf(clip);
  const found = byRecording.get(recording);
  if (!found || found.from > offset + 1e-6 || found.to < offset + seconds - 1e-6) return undefined;
  const end = offset + seconds;
  return found.segments
    .filter(([s, e]) => e > offset && s < end)
    .map(([s, e, l]): ChordSpan => [Math.max(s, offset) - offset, Math.min(e, end) - offset, l]);
}
