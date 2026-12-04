import { expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { AnalysisRequestError } from "../src/index";
import { skeyAnalyzer, type SkeyOrt, type SkeyProgress, type SkeySession } from "../src/skey";

/** An `onnxruntime-web` stand-in whose "model" puts its probability on output `winner`, the rest evenly, whatever the audio. */
function fakeOrt(winner: number, top = 0.5) {
  const log = { created: 0, runs: [] as { dims: number[]; length: number }[], released: 0, bytes: 0 };
  const ort: SkeyOrt = {
    Tensor: class {
      constructor(
        readonly type: string,
        readonly data: Float32Array,
        readonly dims: number[],
      ) {}
    },
    InferenceSession: {
      async create(model) {
        log.created++;
        log.bytes = model.length;
        const session: SkeySession = {
          inputNames: ["audio"],
          outputNames: ["probs"],
          async run(feeds) {
            const input = feeds.audio as unknown as { dims: number[]; data: Float32Array };
            log.runs.push({ dims: input.dims, length: input.data.length });
            const rest = (1 - top) / 23;
            return { probs: { data: Float32Array.from({ length: 24 }, (_, i) => (i === winner ? top : rest)) } };
          },
          async release() {
            log.released++;
          },
        };
        return session;
      },
    },
  };
  return { ort, log };
}

const model = () => new Response(new Uint8Array(1000));
const silence = (seconds: number, rate = 44100, channels = 1): PCMData => ({
  sampleRate: rate,
  channels: Array.from({ length: channels }, () => new Float32Array(Math.round(seconds * rate))),
});

test.each([
  [0, "A", "major"],
  [1, "A#", "major"],
  [3, "C", "major"],
  [11, "G#", "major"],
  [12, "B", "minor"],
  [15, "D", "minor"],
  [22, "A", "minor"],
  [23, "A#", "minor"],
])("model output %i is %s %s", async (winner, tonic, mode) => {
  const { ort } = fakeOrt(winner);
  const result = await skeyAnalyzer({ modelUrl: "https://models.example/skey.onnx", ort, fetch: (async () => model()) as typeof fetch })(silence(3));
  expect(result).toMatchObject({ tonic, mode, confidence: 0.5 });
  expect(result.scores).toHaveLength(24);
  expect(result.scores![0]).toMatchObject({ tonic, mode, score: 0.5 });
  expect(new Set(result.scores!.map((s) => `${s.tonic} ${s.mode}`)).size).toBe(24);
});

test("feeds the mono signal at 22 050 Hz as [1, samples]", async () => {
  const { ort, log } = fakeOrt(3);
  const analyze = skeyAnalyzer({ modelUrl: "x", ort, fetch: (async () => model()) as typeof fetch });
  await analyze(silence(10, 44100, 2));
  await analyze(silence(10, 22050, 1));
  expect(log.runs[0].dims).toEqual([1, log.runs[0].length]);
  expect(Math.abs(log.runs[0].length - 220500)).toBeLessThanOrEqual(2);
  expect(log.runs[1].length).toBe(220500);
});

test("loads the model once, serialises calls and loads again after dispose", async () => {
  const { ort, log } = fakeOrt(3);
  let fetches = 0;
  const analyze = skeyAnalyzer({ modelUrl: "x", ort, fetch: (async () => (fetches++, model())) as typeof fetch });
  await Promise.all([analyze(silence(2)), analyze(silence(2))]);
  expect(fetches).toBe(1);
  expect(log.created).toBe(1);
  expect(log.bytes).toBe(1000);
  await analyze.dispose();
  expect(log.released).toBe(1);
  await analyze(silence(2));
  expect(fetches).toBe(2);
});

test("a model that cannot be fetched rejects with AnalysisRequestError and the next call tries again", async () => {
  const { ort } = fakeOrt(3);
  let attempt = 0;
  const analyze = skeyAnalyzer({
    modelUrl: "x",
    ort,
    fetch: (async () => (attempt++ === 0 ? new Response("no", { status: 404 }) : model())) as typeof fetch,
  });
  const error = await analyze(silence(2)).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AnalysisRequestError);
  expect((error as AnalysisRequestError).status).toBe(404);
  expect((error as AnalysisRequestError).message).toBe("S-KEY model server answered HTTP 404.");
  expect((error as AnalysisRequestError).kind).toBe("key");
  expect((await analyze(silence(2))).tonic).toBe("C");
  const offline = skeyAnalyzer({ modelUrl: "x", ort, fetch: (async () => Promise.reject(new TypeError("offline"))) as typeof fetch });
  await expect(offline(silence(2))).rejects.toThrow("S-KEY model request failed: offline");
});

test("an aborted signal rejects with its reason", async () => {
  const { ort, log } = fakeOrt(3);
  const analyze = skeyAnalyzer({ modelUrl: "x", ort, fetch: (async () => model()) as typeof fetch });
  const controller = new AbortController();
  controller.abort(new DOMException("stop", "AbortError"));
  await expect(analyze(silence(2), { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  expect(log.runs).toHaveLength(0);
});

test("a call's own onProgress replaces the creation-time one", async () => {
  const { ort } = fakeOrt(3);
  const created: SkeyProgress[] = [];
  const own: SkeyProgress[] = [];
  const analyze = skeyAnalyzer({ modelUrl: "x", ort, fetch: (async () => model()) as typeof fetch, onProgress: (p) => created.push(p) });
  await analyze(silence(2), { onProgress: (p) => own.push(p) });
  expect(created).toEqual([]);
  expect(own.map((p) => p.stage)).toContain("model");
  expect(own.at(-1)).toEqual({ stage: "inference", fraction: 1 });
  await analyze(silence(2));
  expect(created.at(-1)).toEqual({ stage: "inference", fraction: 1 });
});
