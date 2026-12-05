import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import type { OrtModule } from "../src/index";
import { madmomBeatsAnalyzer } from "../src/beats";
import { madmomChordsAnalyzer } from "../src/chords";
import { madmomKeyAnalyzer } from "../src/key";
import { madmomOnsetsAnalyzer } from "../src/onsets";
import { MODELS } from "../src/vendor/openmirlab/madmom/index.js";
import wasmLoader from "../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url";
import wasmBinary from "../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url";
import { TRIADS, progression } from "./chord-audio";
import { drumLoop } from "./drum-audio";

declare const __MADMOM_MODELS__: string;

// The same gate as madmom-e2e.browser.test.ts: MADMOM_MODELS is a directory holding the ten files of the pinned openmirlab/madmom-onnx revision. Run with
//   MADMOM_MODELS=/abs/dir pnpm --filter @audiorective/analysis test -- madmom-worker-e2e
// The analyzers run in a dedicated module Worker (madmom-e2e.worker.ts) and on the main thread on the same PCM; the Worker gets `assets` URLs and onnxruntime-web wasm paths it can fetch.
const dir = __MADMOM_MODELS__;
if (!dir) console.warn("madmom worker e2e: MADMOM_MODELS is not set, the Worker tests are skipped.");

const RATE = 44100;
const base = `${location.origin}/@fs${dir}`;
const fileOf = (task: "key" | "onsets" | "chords" | "downbeats") =>
  Object.fromEntries(Object.entries(MODELS[task]).map(([file, asset]) => [file, { url: `${base}/${file}`, sha256: asset.sha256 }]));

const mainOrt = async () => {
  const module = (await import("onnxruntime-web/wasm")) as unknown as OrtModule & { env: { wasm: { numThreads: number } } };
  module.env.wasm.numThreads = 1;
  return module;
};
const ACK = { acceptNoncommercialLicense: true } as const;

type Task = "key" | "onsets" | "chords" | "beats";
interface Reply {
  ok: boolean;
  error?: string;
  result?: unknown;
  native?: unknown;
  seconds?: number;
  [field: string]: unknown;
}

/** A Worker as a request/reply function. */
function startWorker() {
  const worker = new Worker(new URL("./madmom-e2e.worker.ts", import.meta.url), { type: "module" });
  let next = 0;
  const waiting = new Map<number, (reply: Reply) => void>();
  worker.onmessage = ({ data }) => waiting.get(data.id)?.(data);
  worker.onerror = (event) => {
    throw new Error(`Worker error: ${event.message}`);
  };
  const call = (message: Record<string, unknown>, transfer: Transferable[] = []) =>
    new Promise<Reply>((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      worker.postMessage({ id, ...message }, transfer);
    });
  return { worker, call };
}

/** The copy of `audio` a Worker call may take (the original stays usable for the main-thread run). */
const copy = (audio: PCMData) => ({ channels: audio.channels.map((c) => c.slice()), sampleRate: audio.sampleRate });
const transferOf = (payload: { channels: Float32Array[] }) => payload.channels.map((c) => c.buffer);

/** Largest absolute difference found anywhere in two values; typed arrays compare by element, everything else by deep equality (`Infinity` for a mismatch). */
function maxDiff(a: unknown, b: unknown): number {
  if (a instanceof Float32Array && b instanceof Float32Array) {
    if (a.length !== b.length) return Infinity;
    let max = 0;
    for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
    return max;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    let max = 0;
    for (const key of keys) max = Math.max(max, maxDiff((a as never)[key], (b as never)[key]));
    return max;
  }
  return a === b || (Number.isNaN(a) && Number.isNaN(b)) ? 0 : Infinity;
}

describe.skipIf(!dir)("madmom in a dedicated Worker (MADMOM_MODELS)", () => {
  test("key, onsets, chords and beats run in a module Worker and match the main thread; dispose, re-analyse and abort work there", async () => {
    const { worker, call } = startWorker();
    const hello = await call({
      op: "setup",
      setup: { base, wasmPaths: { mjs: new URL(wasmLoader, location.href).href, wasm: new URL(wasmBinary, location.href).href } },
    });
    expect(hello).toMatchObject({ ok: true, scope: "DedicatedWorkerGlobalScope", isolated: true });

    const runtime = await mainOrt();
    const main = {
      key: madmomKeyAnalyzer({ ...ACK, ort: runtime, assets: fileOf("key") }),
      onsets: madmomOnsetsAnalyzer({ ...ACK, ort: runtime, assets: fileOf("onsets") }),
      chords: madmomChordsAnalyzer({ ...ACK, ort: runtime, assets: fileOf("chords") }),
      beats: madmomBeatsAnalyzer({ ...ACK, ort: runtime, assets: fileOf("downbeats") }),
    };
    const drums = (await drumLoop(30)).audio;
    const names = ["C:maj", "A:min", "F:maj", "G:maj"] as const;
    const harmony = await progression(
      Array.from({ length: 8 }, (_, i) => TRIADS[names[i % 4]]),
      3,
      RATE,
    );
    const input: Record<Task, PCMData> = { key: harmony, onsets: drums, chords: harmony, beats: drums };

    for (const task of ["key", "onsets", "chords", "beats"] as const) {
      const payload = copy(input[task]);
      const inWorker = await call({ op: "analyze", task, ...payload }, transferOf(payload));
      expect(inWorker.error).toBeUndefined();
      expect(inWorker.ok).toBe(true);
      const started = performance.now();
      const onMain = await main[task].analyzeWithNative(input[task]);
      const mainSeconds = (performance.now() - started) / 1000;

      expect(inWorker.result).toEqual(onMain.result); // times, beats, key and scores, chord segments: identical
      const diff = maxDiff(inWorker.native, onMain.native);
      expect(diff).toBeLessThanOrEqual(1e-6);
      const summary = summarize(task, onMain.result);
      console.info(
        `madmom worker e2e: ${task} ${summary}, max native diff ${diff}, Worker ${inWorker.seconds!.toFixed(1)} s (first call, loads the model), main ${mainSeconds.toFixed(1)} s`,
      );

      // dispose, then analyse again in the Worker: the instance reloads its files and answers the same.
      expect((await call({ op: "dispose", task })).ok).toBe(true);
      const again = copy(input[task]);
      const second = await call({ op: "analyze", task, ...again }, transferOf(again));
      expect(second.error).toBeUndefined();
      expect(second.result).toEqual(onMain.result);
      expect(maxDiff(second.native, onMain.native)).toBeLessThanOrEqual(1e-6);

      // an abort in the middle of a run rejects with AbortError, and the next run still works.
      const aborted = copy(input[task]);
      const abort = await call({ op: "abort", task, ...aborted }, transferOf(aborted));
      expect(abort).toMatchObject({ ok: true, aborted: true, name: "AbortError" });
      const last = copy(input[task]);
      const third = await call({ op: "analyze", task, ...last }, transferOf(last));
      expect(third.result).toEqual(onMain.result);
    }

    worker.terminate();
    await Promise.all(Object.values(main).map((a) => a.dispose()));
  }, 900_000);
});

function summarize(task: Task, result: unknown): string {
  const r = result as Record<string, any>;
  if (task === "key") return `${r.tonic} ${r.mode} (${r.scores.length} scores)`;
  if (task === "onsets") return `${r.times.length} onsets`;
  if (task === "chords")
    return `${r.segments.length} segments, first ${r.segments
      .slice(0, 4)
      .map((s: any) => `${s.label} ${s.start.toFixed(1)}-${s.end.toFixed(1)}`)
      .join(", ")}`;
  return `${r.beats.length} beats, ${r.downbeats.length} downbeats, bpm ${r.bpm?.toFixed(1)}`;
}
