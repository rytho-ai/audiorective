import type { PCMData } from "@audiorective/core";
import type { OrtModule, OrtSession } from "../src/index";
import type { MadmomAssets } from "../src/index";

/**
 * Stand-ins for what madmom's four tasks download. The real files are madmom's own weights and tables (CC BY-NC-SA 4.0), which this repository does not hold, not even as
 * test fixtures: each task here gets a tiny front-end table of the right shape, placeholder network bytes and (for the chords) a hand-made CRF, all served from
 * `https://models.example/madmom/` with their real SHA-256, and an `onnxruntime-web` stand-in whose "network" answers a curve the test chooses. The vendored entry, its front ends
 * and its decoders are the real ones.
 */
export type Task = "key" | "onsets" | "chords" | "downbeats";

const enc = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const bytes = (task: Task) => new Uint8Array(500).fill({ key: 1, onsets: 2, chords: 3, downbeats: 4 }[task]);
const ones = (n: number) => Array.from({ length: n }, () => [[0, 1]]);

/** The real `dbn-config.json` values (a tempo grid, not weights). */
const DBN = {
  intervals: [
    28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 58, 59, 60, 61, 63, 64, 65,
    67, 68, 70, 71, 73, 74, 76, 78, 79, 81, 83, 84, 86, 88, 90, 92, 94, 96, 98, 100, 102, 105, 107, 109,
  ],
  fps: 100,
  beats_per_bar: [3, 4],
};

/** The CRF layout of the real file; its weights here only prefer C major where the chroma holds C, E, G and A minor where it holds A, C, E. */
const LAYOUT = {
  A: { offset: 0, shape: [25, 25], count: 625 },
  tau: { offset: 625, shape: [25], count: 25 },
  c: { offset: 650, shape: [25], count: 25 },
  pi: { offset: 675, shape: [25], count: 25 },
  W: { offset: 700, shape: [12, 25], count: 300 },
};
function weights(): Uint8Array {
  const data = new Float32Array(1000);
  for (const chroma of [3, 7, 10]) data[700 + chroma * 25 + 3] = 1; // C major: C, E, G
  for (const chroma of [0, 3, 7]) data[700 + chroma * 25 + 12] = 1; // A minor: A, C, E
  return new Uint8Array(data.buffer);
}

const FILES: Record<Task, Record<string, Uint8Array>> = {
  key: {
    "key.onnx": bytes("key"),
    "cnn-frontend.json": enc({ key: { n_fft: 2, fps: 5, window: [1, 1], filters: ones(1), log: "log10", add: 1 } }),
  },
  onsets: {
    "onset.onnx": bytes("onsets"),
    "cnn-frontend.json": enc({ onset: [0, 1, 2].map(() => ({ n_fft: 2, fps: 100, window: [1, 1], filters: ones(80), log: "ln", add: 1 })) }),
  },
  chords: {
    "deep-chroma.onnx": bytes("chords"),
    "chords-frontend.json": enc({ hop: 4410, frame_size: 2, bins: 105, window: [1, 1], filterbank: ones(105) }),
    "crf-layout.json": enc(LAYOUT),
    "crf-weights.f32": weights(),
  },
  downbeats: {
    "downbeats.onnx": bytes("downbeats"),
    "downbeats-frontend.json": enc([52, 52, 53].map((bands) => ({ n: 2, window: [1, 1], filters: ones(bands), diff_frames: 2 }))),
    "dbn-config.json": enc(DBN),
  },
};

export const sha256 = async (data: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (b) => b.toString(16).padStart(2, "0")).join("");

const URL_OF = (task: Task, name: string) => `https://models.example/madmom/${task}/${name}`;

/** The asset record of a task for the `assets` option, pointing at `https://models.example/madmom/<task>/<file>`. */
export async function assetsOf(task: Task): Promise<MadmomAssets> {
  return Object.fromEntries(
    await Promise.all(
      Object.entries(FILES[task]).map(async ([name, data]) => [name, { url: URL_OF(task, name), sha256: await sha256(data) }] as const),
    ),
  );
}

/** The name of the network file of a task. */
export const NETWORK: Record<Task, string> = { key: "key.onnx", onsets: "onset.onnx", chords: "deep-chroma.onnx", downbeats: "downbeats.onnx" };

/** A `fetch` that serves the stand-in files of every task, counts the requests and lets a test replace a response. */
export function server(overrides: Partial<Record<string, () => Response>> = {}) {
  const requests: string[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    init?.signal?.throwIfAborted();
    const replaced = Object.entries(overrides).find(([name]) => url.endsWith(name));
    if (replaced) return replaced[1]!();
    for (const task of Object.keys(FILES) as Task[])
      for (const [name, data] of Object.entries(FILES[task])) if (url === URL_OF(task, name)) return new Response(data);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetcher, requests };
}

/** What a fake network answers for a task; each gets the number of frames of the features it was given. */
export interface Answers {
  /** key: the 24 probabilities. */
  key?: () => Float32Array;
  /** onsets: the activation per frame. */
  onsets?: (frames: number) => Float32Array;
  /** chords: 12 chroma values per frame. */
  chords?: (frames: number) => Float32Array;
  /** downbeats: beat and downbeat probability per frame, interleaved. */
  downbeats?: (frames: number) => Float32Array;
}

const OUTPUT = { key: "probs", onsets: "activations", chords: "chroma", downbeats: "activations" } as const;

/** An `onnxruntime-web` stand-in with the tensor contract of the madmom models (`features` in, one named output); it records what it was asked. */
export function fakeOrt(task: Task, answers: Answers = {}) {
  const log = { created: 0, released: 0, runs: [] as { dims: number[] }[], active: 0, overlapped: false, events: [] as string[] };
  class FakeTensor {
    constructor(
      readonly type: string,
      readonly data: Float32Array,
      readonly dims: number[],
    ) {}
    dispose() {}
  }
  const ort = {
    Tensor: FakeTensor,
    InferenceSession: {
      async create() {
        log.created++;
        log.events.push("create");
        return {
          inputNames: ["features"],
          outputNames: [OUTPUT[task]],
          async run(feeds) {
            const input = feeds.features as unknown as { dims: number[] };
            if (++log.active > 1) log.overlapped = true;
            await new Promise((resolve) => setTimeout(resolve, 1));
            log.runs.push({ dims: input.dims });
            log.active--;
            const frames = input.dims[0];
            const output =
              task === "key"
                ? new FakeTensor("float32", answers.key?.() ?? oneHot(0), [1, 24])
                : task === "onsets"
                  ? new FakeTensor("float32", answers.onsets?.(frames) ?? new Float32Array(frames), [frames])
                  : task === "chords"
                    ? new FakeTensor("float32", answers.chords?.(frames) ?? new Float32Array(frames * 12), [frames, 12])
                    : new FakeTensor("float32", answers.downbeats?.(frames) ?? new Float32Array(frames * 2), [frames, 2]);
            return { [OUTPUT[task]]: output };
          },
          async release() {
            log.released++;
            log.events.push("release");
          },
        } as unknown as OrtSession;
      },
    },
  } as unknown as OrtModule;
  return { ort, log };
}

/** 24 probabilities with `0.9` at `index` and the rest sharing the remainder. */
export function oneHot(index: number): Float32Array {
  const out = new Float32Array(24).fill(0.1 / 23);
  out[index] = 0.9;
  return out;
}

/** Silence of `seconds` at `rate`, mono. */
export const silence = (seconds: number, rate = 44100): PCMData => ({ sampleRate: rate, channels: [new Float32Array(Math.round(seconds * rate))] });
