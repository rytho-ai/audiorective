import { expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { AnalysisRequestError, type OrtModule, type OrtSession } from "../src/index";
import { skeyAnalyzer } from "../src/key";

/** An `onnxruntime-web` stand-in whose "model" puts its probability on output `winner`, the rest evenly, whatever the audio. */
function fakeOrt(winner: number, top = 0.5) {
  const log = {
    created: 0,
    runs: [] as { dims: number[]; length: number }[],
    released: 0,
    bytes: 0,
    active: 0,
    overlapped: false,
    events: [] as string[],
  };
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
      async create(model) {
        log.created++;
        log.bytes = model.length;
        log.events.push("create");
        const session = {
          inputNames: ["audio"],
          outputNames: ["probs"],
          async run(feeds) {
            const input = feeds.audio as unknown as { dims: number[]; data: Float32Array };
            if (++log.active > 1) log.overlapped = true;
            await new Promise((resolve) => setTimeout(resolve, 1));
            log.runs.push({ dims: input.dims, length: input.data.length });
            const rest = (1 - top) / 23;
            log.active--;
            return {
              probs: new FakeTensor(
                "float32",
                Float32Array.from({ length: 24 }, (_, i) => (i === winner ? top : rest)),
                [1, 24],
              ),
            };
          },
          async release() {
            log.released++;
            log.events.push("release");
          },
        };
        return session as unknown as OrtSession;
      },
    },
  } as unknown as OrtModule;
  return { ort, log };
}

const MODEL_BYTES = new Uint8Array(1000);
const MODEL_SHA = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", MODEL_BYTES)), (b) => b.toString(16).padStart(2, "0")).join("");
/** The options every test passes for a model served from memory: a custom URL needs its checksum. */
const served = { modelUrl: "https://models.example/skey.onnx", modelSha256: MODEL_SHA };
const model = () => new Response(MODEL_BYTES);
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
  const result = await skeyAnalyzer({ ...served, ort, fetch: (async () => model()) as typeof fetch })(silence(3));
  expect(result).toMatchObject({ tonic, mode, confidence: 0.5 });
  expect(result.scores).toHaveLength(24);
  expect(result.scores![0]).toMatchObject({ tonic, mode, score: 0.5 });
  expect(new Set(result.scores!.map((s) => `${s.tonic} ${s.mode}`)).size).toBe(24);
});

test("feeds the mono signal at 22 050 Hz as [1, samples]", async () => {
  const { ort, log } = fakeOrt(3);
  const analyze = skeyAnalyzer({ ...served, ort, fetch: (async () => model()) as typeof fetch });
  await analyze(silence(10, 44100, 2));
  await analyze(silence(10, 22050, 1));
  expect(log.runs[0].dims).toEqual([1, log.runs[0].length]);
  expect(Math.abs(log.runs[0].length - 220500)).toBeLessThanOrEqual(2);
  expect(log.runs[1].length).toBe(220500);
});

test("loads the model once, serialises calls and loads again after dispose", async () => {
  const { ort, log } = fakeOrt(3);
  let fetches = 0;
  const analyze = skeyAnalyzer({ ...served, ort, fetch: (async () => (fetches++, model())) as typeof fetch });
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
    ...served,
    ort,
    fetch: (async () => (attempt++ === 0 ? new Response("no", { status: 404 }) : model())) as typeof fetch,
  });
  const error = await analyze(silence(2)).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AnalysisRequestError);
  expect((error as AnalysisRequestError).status).toBe(404);
  expect((error as AnalysisRequestError).message).toBe("S-KEY model server answered HTTP 404.");
  expect((error as AnalysisRequestError).kind).toBe("key");
  expect((await analyze(silence(2))).tonic).toBe("C");
  const offline = skeyAnalyzer({ ...served, ort, fetch: (async () => Promise.reject(new TypeError("offline"))) as typeof fetch });
  await expect(offline(silence(2))).rejects.toThrow("S-KEY model request failed: offline");
});

test("an aborted signal rejects with its reason", async () => {
  const { ort, log } = fakeOrt(3);
  const analyze = skeyAnalyzer({ ...served, ort, fetch: (async () => model()) as typeof fetch });
  const controller = new AbortController();
  controller.abort(new DOMException("stop", "AbortError"));
  await expect(analyze(silence(2), { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  expect(log.runs).toHaveLength(0);
});

test("a call's onProgress gets the model download and the inference as stages", async () => {
  const { ort } = fakeOrt(3);
  const own: { stage?: string; fraction: number }[] = [];
  const analyze = skeyAnalyzer({ ...served, ort, fetch: (async () => model()) as typeof fetch });
  await analyze(silence(2), { onProgress: (fraction, stage) => own.push({ stage, fraction }) });
  expect(own.map((p) => p.stage)).toContain("model");
  expect(own.at(-1)).toEqual({ stage: "inference", fraction: 1 });
  const again: string[] = [];
  await analyze(silence(2), { onProgress: (_fraction, stage) => again.push(String(stage)) });
  expect(again).not.toContain("model"); // the model is loaded already
});

test("a model whose checksum does not match is refused with AnalysisRequestError and no session is created", async () => {
  const { ort, log } = fakeOrt(3);
  const wrong = skeyAnalyzer({ ...served, modelSha256: "f".repeat(64), ort, fetch: (async () => model()) as typeof fetch });
  const error = await wrong(silence(2)).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AnalysisRequestError);
  expect((error as AnalysisRequestError).kind).toBe("key");
  expect((error as AnalysisRequestError).message).toMatch(/SHA256 mismatch/);
  expect(log.created).toBe(0);
});

test("a custom modelUrl needs modelSha256, and the default is the pinned Hugging Face download", async () => {
  const { ort } = fakeOrt(3);
  expect(() => skeyAnalyzer({ modelUrl: "https://models.example/skey.onnx", ort })).toThrow(/modelSha256/);
  let url = "";
  const analyze = skeyAnalyzer({ ort, fetch: (async (input: RequestInfo | URL) => ((url = String(input)), model())) as typeof fetch });
  await analyze(silence(2)).catch(() => undefined); // the pinned checksum is not the fake's: refused after the request, which is what this checks
  expect(url).toMatch(/^https:\/\/huggingface\.co\/openmirlab\/skey-onnx\/resolve\/[0-9a-f]{40}\/skey\.onnx$/);
});

test("calls and dispose run strictly one after the other, and a call after dispose loads the model again", async () => {
  const { ort, log } = fakeOrt(3);
  const analyze = skeyAnalyzer({ ...served, ort, fetch: (async () => model()) as typeof fetch });
  const calls = [analyze(silence(2)), analyze(silence(2)), analyze.dispose(), analyze(silence(2))];
  await Promise.all(calls);
  expect(log.overlapped).toBe(false);
  expect(log.events).toEqual(["create", "release", "create"]);
  expect(log.runs).toHaveLength(3);
});

test("an abort during the network run rejects with the reason once the run has ended; one during the download never creates a session", async () => {
  const { ort, log } = fakeOrt(3);
  const analyze = skeyAnalyzer({ ...served, ort, fetch: (async () => model()) as typeof fetch });
  const during = new AbortController();
  const pending = analyze(silence(2), {
    signal: during.signal,
    onProgress: (fraction, stage) => stage === "inference" && fraction === 0 && during.abort(new Error("mid")),
  });
  await expect(pending).rejects.toThrow("mid");
  const download = new AbortController();
  const slow = skeyAnalyzer({
    ...served,
    ort: fakeOrt(3).ort,
    fetch: ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }))) as typeof fetch,
  });
  const stopped = slow(silence(2), { signal: download.signal });
  download.abort(new Error("gave up"));
  await expect(stopped).rejects.toThrow("gave up");
  expect(log.created).toBe(1);
});

test("audio with no samples rejects with a RangeError, not a model error", async () => {
  const { ort } = fakeOrt(3);
  const analyze = skeyAnalyzer({ ...served, ort, fetch: (async () => model()) as typeof fetch });
  await expect(analyze({ sampleRate: 44100, channels: [new Float32Array(0)] })).rejects.toBeInstanceOf(RangeError);
});
