/// <reference lib="webworker" />
// A dedicated module Worker that runs the madmom analyzers for `madmom-worker-e2e.browser.test.ts`. It answers `{ id, op, ... }` messages with `{ id, ok, ... }`.
import type { PCMData } from "@audiorective/core";
import type { OrtModule } from "../src/index";
import { madmomBeatsAnalyzer } from "../src/beats";
import { madmomChordsAnalyzer } from "../src/chords";
import { madmomKeyAnalyzer } from "../src/key";
import { madmomOnsetsAnalyzer } from "../src/onsets";
import { MODELS } from "../src/vendor/openmirlab/madmom/index.js";

type Task = "key" | "onsets" | "chords" | "beats";
const VENDOR_TASK = { key: "key", onsets: "onsets", chords: "chords", beats: "downbeats" } as const;
const FACTORY = { key: madmomKeyAnalyzer, onsets: madmomOnsetsAnalyzer, chords: madmomChordsAnalyzer, beats: madmomBeatsAnalyzer } as const;

interface Setup {
  /** Where the model files are served from, without a trailing slash. */
  readonly base: string;
  /** onnxruntime-web's wasm loader and binary, as the Worker can fetch them. */
  readonly wasmPaths: { readonly mjs: string; readonly wasm: string };
}

let ortModule: (OrtModule & { env: { wasm: { numThreads: number; wasmPaths: unknown } } }) | undefined;
let setup: Setup;
const analyzers = new Map<Task, ReturnType<(typeof FACTORY)[Task]>>();

async function ort() {
  if (!ortModule) {
    ortModule = (await import("onnxruntime-web/wasm")) as never;
    ortModule!.env.wasm.numThreads = 1;
    ortModule!.env.wasm.wasmPaths = setup.wasmPaths;
  }
  return ortModule!;
}

async function analyzer(task: Task) {
  let built = analyzers.get(task);
  if (!built) {
    const assets = Object.fromEntries(
      Object.entries(MODELS[VENDOR_TASK[task]]).map(([file, asset]) => [file, { url: `${setup.base}/${file}`, sha256: asset.sha256 }]),
    );
    built = (FACTORY[task] as (options: unknown) => never)({ acceptNoncommercialLicense: true, ort: await ort(), assets });
    analyzers.set(task, built!);
  }
  return built! as unknown as {
    analyzeWithNative(
      audio: PCMData,
      options?: { signal?: AbortSignal; onProgress?: (fraction: number, stage?: string) => void },
    ): Promise<{ result: unknown; native: unknown }>;
    dispose(): Promise<void>;
  };
}

self.onmessage = async ({ data }: MessageEvent) => {
  const { id, op } = data as { id: number; op: string };
  try {
    if (op === "setup") {
      setup = data.setup;
      self.postMessage({ id, ok: true, scope: self.constructor.name, isolated: typeof document === "undefined" && typeof window === "undefined" });
    } else if (op === "analyze") {
      const started = performance.now();
      const run = await (await analyzer(data.task)).analyzeWithNative({ channels: data.channels, sampleRate: data.sampleRate });
      self.postMessage({ id, ok: true, ...run, seconds: (performance.now() - started) / 1000 });
    } else if (op === "dispose") {
      await (await analyzer(data.task)).dispose();
      self.postMessage({ id, ok: true });
    } else if (op === "abort") {
      // Abort as soon as the run reports a stage after the model download; the abort takes effect between the stages.
      const controller = new AbortController();
      let stage = "";
      const pending = (await analyzer(data.task)).analyzeWithNative(
        { channels: data.channels, sampleRate: data.sampleRate },
        {
          signal: controller.signal,
          onProgress: (_fraction, name) => {
            if (name && name !== "model" && !controller.signal.aborted) {
              stage = name;
              controller.abort();
            }
          },
        },
      );
      const outcome = await pending.then(
        () => ({ aborted: false, name: "" }),
        (error: Error) => ({ aborted: true, name: error.name }),
      );
      self.postMessage({ id, ok: true, ...outcome, stage });
    }
  } catch (error) {
    self.postMessage({ id, ok: false, error: `${(error as Error).name}: ${(error as Error).message}` });
  }
};
