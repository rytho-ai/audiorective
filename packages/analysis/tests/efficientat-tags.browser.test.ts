import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { AnalysisRequestError, catalog, createAnalyzer, defaultAnalyzerId, type OrtModule, type OrtSession } from "../src/index";
import { efficientAtAnalyzer, tagsCatalog } from "../src/tags";
import { ARTIFACTS, createEfficientAT } from "../src/vendor/openmirlab/efficientat/index.js";
import frontendUrl from "./fixtures/efficientat-frontend.json?url";
import labelsUrl from "./fixtures/efficientat-labels.json?url";
import midsUrl from "./fixtures/efficientat-mids.json?url";

const bytesOf = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer());
/** The three pinned tables (tests/fixtures/efficientat-*.json, the bytes the vendored entry's SHA-256 pins): what the entry downloads next to the model. */
const TABLES = { frontend: await bytesOf(frontendUrl), labels: await bytesOf(labelsUrl), mids: await bytesOf(midsUrl) };

const RATE = 32000;

/**
 * An `onnxruntime-web` stand-in: its "network" reads the log-mel features the real front end computed (`mel` of shape [1, 128, frames]) and answers
 * 527 scores (a sigmoid of the mean level of one mel band per class, so different audio ranks the labels differently) and a 384-value embedding.
 */
function fakeOrt() {
  const log = { created: 0, runs: [] as { dims: number[] }[], released: 0, active: 0, overlapped: false, events: [] as string[] };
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
          inputNames: ["mel"],
          outputNames: ["scores", "embedding"],
          async run(feeds) {
            const input = feeds.mel as unknown as { dims: number[]; data: Float32Array };
            if (++log.active > 1) log.overlapped = true;
            await new Promise((resolve) => setTimeout(resolve, 1));
            log.runs.push({ dims: input.dims });
            log.active--;
            const frames = input.dims[2];
            const band = new Float32Array(128);
            for (let m = 0; m < 128; m++) {
              let sum = 0;
              for (let t = 0; t < frames; t++) sum += input.data[m * frames + t];
              band[m] = sum / frames;
            }
            const scores = Float32Array.from({ length: 527 }, (_, c) => 1 / (1 + Math.exp(-(band[(c * 7) % 128] / 4 + ((c * 31) % 17) / 17 - 1))));
            const embedding = Float32Array.from({ length: 384 }, (_, i) => band[i % 128] * 0.01 + i / 1000);
            return { scores: new FakeTensor("float32", scores, [1, 527]), embedding: new FakeTensor("float32", embedding, [1, 384]) };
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

const MODEL_BYTES = new Uint8Array(1000).fill(7);
const sha256 = async (bytes: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
const MODEL_SHA = await sha256(MODEL_BYTES);
const served = { modelUrl: "https://models.example/efficientat.onnx", modelSha256: MODEL_SHA };

/** A `fetch` that serves the model bytes at the custom URL and the pinned tables at their pinned URLs, and counts what it was asked for. */
function server(overrides: { model?: () => Response; frontend?: () => Response } = {}) {
  const requests: string[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith("frontend.json")) return overrides.frontend?.() ?? new Response(TABLES.frontend);
    if (url.endsWith("labels.json")) return new Response(TABLES.labels);
    if (url.endsWith("mids.json")) return new Response(TABLES.mids);
    return overrides.model?.() ?? new Response(MODEL_BYTES);
  }) as typeof fetch;
  return { fetcher, requests };
}

/** A few seconds of two sines with a slow tremolo at `rate`, `channels` copies. A different `hz` ranks the fake labels differently. */
function tone(seconds: number, hz = 440, rate = RATE, channels = 1): PCMData {
  const samples = Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => {
    const t = i / rate;
    return 0.3 * Math.sin(2 * Math.PI * hz * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t)) + 0.1 * Math.sin(2 * Math.PI * hz * 2.01 * t);
  });
  return { sampleRate: rate, channels: Array.from({ length: channels }, () => samples) };
}
const silence = (seconds: number, rate = RATE): PCMData => ({ sampleRate: rate, channels: [new Float32Array(Math.round(seconds * rate))] });

describe("parity with the vendored entry on the same 32 000 Hz PCM", () => {
  const direct = async (ort: OrtModule, audio: PCMData, padToSeconds?: number) => {
    const tagger = createEfficientAT({
      ort: ort as never,
      fetch: server().fetcher,
      artifacts: { ...ARTIFACTS, model: { url: served.modelUrl, sha256: MODEL_SHA } },
    });
    const result = await tagger.analyze(audio.channels[0], padToSeconds === undefined ? {} : { padToSeconds });
    await tagger.dispose();
    return result;
  };

  test.each([
    ["a 10 s tone", tone(10), undefined],
    ["a 3 s tone padded to 10 s", tone(3, 330), 10],
    ["a 60 s tone", tone(60, 523), undefined],
  ])("%s: same scores, embedding, labels, MIDs and ranking", async (_name, audio, padToSeconds) => {
    const analyzer = efficientAtAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher, ...(padToSeconds ? { padToSeconds } : {}) });
    const { result, native } = await analyzer.analyzeWithNative(audio);
    const reference = await direct(fakeOrt().ort, audio, padToSeconds);
    expect(native.scores).toMatchObject({ frames: 1, classes: 527 });
    expect(native.embedding).toMatchObject({ frames: 1, classes: 384 });
    expect(native.labels).toEqual(reference.labels);
    expect(native.mids).toEqual(reference.mids);
    let worst = 0;
    for (let i = 0; i < 527; i++) worst = Math.max(worst, Math.abs(native.scores.data[i] - reference.scores[i]));
    for (let i = 0; i < 384; i++) worst = Math.max(worst, Math.abs(native.embedding.data[i] - reference.embedding[i]));
    expect(worst).toBeLessThanOrEqual(1e-6);
    const top = (n: number) => result.tags.slice(0, n).map((tag) => tag.id);
    expect(top(1)).toEqual(reference.rankedTags.slice(0, 1).map((tag) => tag.mid));
    expect(top(5)).toEqual(reference.rankedTags.slice(0, 5).map((tag) => tag.mid));
    expect(result.tags.map((tag) => tag.id)).toEqual(reference.rankedTags.map((tag) => tag.mid));
    expect(result.tags.map((tag) => tag.label)).toEqual(reference.rankedTags.map((tag) => tag.label));
    expect(native.audio).toMatchObject({ inputSamples: audio.channels[0].length, padToSeconds: padToSeconds ?? null });
    expect(native.audio.modelSamples - native.audio.inputSamples).toBe(native.audio.paddingSamples);
    expect(native.artifactSha256).toEqual({
      model: MODEL_SHA,
      frontend: ARTIFACTS.frontend.sha256,
      labels: ARTIFACTS.labels.sha256,
      mids: ARTIFACTS.mids.sha256,
    });
  });

  test("the socket view is { tags (all 527, best first), vocabulary }; native() is the same run untouched", async () => {
    const analyzer = efficientAtAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    const result = await analyzer(tone(4));
    expect(result.vocabulary).toBe("audioset-527");
    expect(result.tags).toHaveLength(527);
    expect(new Set(result.tags.map((tag) => tag.id)).size).toBe(527);
    for (let i = 1; i < 527; i++) expect(result.tags[i].score).toBeLessThanOrEqual(result.tags[i - 1].score);
    expect(result.tags.every((tag) => tag.score >= 0 && tag.score <= 1 && tag.label !== "")).toBe(true);
    const native = await analyzer.native(tone(4));
    const index = native.mids.indexOf(result.tags[0].id);
    expect(native.labels[index]).toBe(result.tags[0].label);
    expect(native.scores.data[index]).toBe(result.tags[0].score);
    expect(native.mids[0]).toBe("/m/09x0r");
    expect(native.labels[0]).toBe("Speech");
  });
});

describe("audio preparation", () => {
  test("feeds mono at 32 000 Hz: stereo at 48 000 Hz reads like the mono signal resampled", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = efficientAtAnalyzer({ ...served, ort, fetch: server().fetcher });
    const mono = await analyzer.native(tone(4, 440, 48000, 1));
    const stereo = await analyzer.native(tone(4, 440, 48000, 2));
    expect(stereo.scores.data).toEqual(mono.scores.data);
    await analyzer(tone(4, 440, 22050));
    for (const run of log.runs) {
      expect(run.dims.slice(0, 2)).toEqual([1, 128]);
      // 4 s at 32 000 Hz is 128 000 samples: 10 ms frames of the Kaldi front end
      expect(Math.abs(run.dims[2] - 400)).toBeLessThanOrEqual(2);
    }
    expect(mono.audio.inputSamples).toBe(128000);
  });

  test("never pads on its own; padToSeconds pads shorter audio explicitly and a shorter target rejects", async () => {
    const { ort, log } = fakeOrt();
    const plain = efficientAtAnalyzer({ ...served, ort, fetch: server().fetcher });
    const native = await plain.native(tone(2));
    expect(native.audio).toMatchObject({ inputSamples: 64000, modelSamples: 64000, paddingSamples: 0, padToSeconds: null });
    const padded = efficientAtAnalyzer({ ...served, ort, fetch: server().fetcher, padToSeconds: 10 });
    const withPadding = await padded.native(tone(2));
    expect(withPadding.audio).toMatchObject({ inputSamples: 64000, modelSamples: 320000, paddingSamples: 256000, padToSeconds: 10 });
    expect(log.runs.map((run) => run.dims[2])[1]).toBeGreaterThan(log.runs.map((run) => run.dims[2])[0] * 4);
    // audio longer than the target is not cut: that is a mistake to report
    await expect(padded(tone(12))).rejects.toBeInstanceOf(RangeError);
    for (const bad of [0, -1, NaN, Infinity]) expect(() => efficientAtAnalyzer({ ...served, ort, padToSeconds: bad })).toThrow(RangeError);
  });

  test("audio with no samples, too short for the front end, or not finite is refused before anything is downloaded", async () => {
    const { ort, log } = fakeOrt();
    const { fetcher, requests } = server();
    const analyzer = efficientAtAnalyzer({ ...served, ort, fetch: fetcher });
    await expect(analyzer({ sampleRate: RATE, channels: [new Float32Array(0)] })).rejects.toBeInstanceOf(RangeError);
    await expect(analyzer(silence(513 / RATE))).rejects.toBeInstanceOf(RangeError); // 513 samples: the front end needs more
    await expect(analyzer({ sampleRate: RATE, channels: [Float32Array.from([0.1, NaN, ...new Float32Array(2000)])] })).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(requests).toEqual([]);
    expect(log.created).toBe(0);
    // 514 samples is enough; padding makes a short clip long enough
    await expect(analyzer(silence(514 / RATE))).resolves.toHaveProperty("vocabulary", "audioset-527");
    const padded = efficientAtAnalyzer({ ...served, ort, fetch: fetcher, padToSeconds: 1 });
    await expect(padded(silence(0.01))).resolves.toHaveProperty("tags.length", 527);
  });
});

describe("model lifecycle", () => {
  const count = (requests: string[], suffix: string) => requests.filter((url) => url.endsWith(suffix)).length;

  test("is lazy, loads once and reuses the session, and loads again after dispose", async () => {
    const { ort, log } = fakeOrt();
    const { fetcher, requests } = server();
    const analyzer = efficientAtAnalyzer({ ...served, ort, fetch: fetcher });
    expect(requests).toEqual([]); // creating downloads nothing
    await Promise.all([analyzer(silence(2)), analyzer(silence(2))]);
    expect(count(requests, "efficientat.onnx")).toBe(1);
    for (const file of ["frontend.json", "labels.json", "mids.json"]) expect(count(requests, file)).toBe(1);
    expect(log.created).toBe(1);
    await analyzer.dispose();
    expect(log.released).toBe(1);
    await analyzer(silence(2));
    expect(count(requests, "efficientat.onnx")).toBe(2);
    expect(log.created).toBe(2);
    await analyzer.dispose();
  });

  test("calls and dispose run strictly one after the other", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = efficientAtAnalyzer({ ...served, ort, fetch: server().fetcher });
    await Promise.all([analyzer(silence(2)), analyzer(silence(2)), analyzer.dispose(), analyzer(silence(2))]);
    expect(log.overlapped).toBe(false);
    expect(log.events).toEqual(["create", "release", "create"]);
    expect(log.runs).toHaveLength(3);
  });

  test("a failed download rejects with AnalysisRequestError and the next call tries again", async () => {
    const { ort, log } = fakeOrt();
    let attempt = 0;
    const { fetcher } = server({ model: () => (attempt++ === 0 ? new Response("no", { status: 404 }) : new Response(MODEL_BYTES)) });
    const analyzer = efficientAtAnalyzer({ ...served, ort, fetch: fetcher });
    const error = await analyzer(silence(2)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AnalysisRequestError);
    expect(error).toMatchObject({ kind: "tags", status: 404, message: "EfficientAT model server answered HTTP 404." });
    expect(log.created).toBe(0);
    await expect(analyzer(silence(2))).resolves.toHaveProperty("vocabulary", "audioset-527");
    const offline = efficientAtAnalyzer({ ...served, ort, fetch: (async () => Promise.reject(new TypeError("offline"))) as typeof fetch });
    await expect(offline(silence(2))).rejects.toThrow("EfficientAT model request failed: offline");
    await expect(offline(silence(2))).rejects.toBeInstanceOf(AnalysisRequestError);
  });

  test("corrupted bytes are refused before a session is created, for the model and for a table", async () => {
    const { ort, log } = fakeOrt();
    const wrongModel = efficientAtAnalyzer({ ...served, modelSha256: "f".repeat(64), ort, fetch: server().fetcher });
    const error = await wrongModel(silence(2)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AnalysisRequestError);
    expect(error).toMatchObject({ kind: "tags" });
    expect((error as Error).message).toMatch(/SHA-256 mismatch/);
    const flipped = TABLES.frontend.slice();
    flipped[100] ^= 1;
    const wrongTable = efficientAtAnalyzer({ ...served, ort, fetch: server({ frontend: () => new Response(flipped) }).fetcher });
    await expect(wrongTable(silence(2))).rejects.toThrow(/SHA-256 mismatch/);
    expect(log.created).toBe(0);
  });

  test("an abort before the call or during the download rejects with the reason and creates no session", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = efficientAtAnalyzer({ ...served, ort, fetch: server().fetcher });
    const before = new AbortController();
    before.abort(new DOMException("stop", "AbortError"));
    await expect(analyzer(silence(2), { signal: before.signal })).rejects.toMatchObject({ name: "AbortError" });
    const during = new AbortController();
    const slow = efficientAtAnalyzer({
      ...served,
      ort,
      fetch: ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }),
        )) as typeof fetch,
    });
    const pending = slow(silence(2), { signal: during.signal });
    during.abort(new Error("gave up"));
    await expect(pending).rejects.toThrow("gave up");
    expect(log.created).toBe(0);
    expect(log.runs).toHaveLength(0);
  });

  test("onProgress reports the download once as stage model, then the front end and the inference, each rising to 1", async () => {
    const analyzer = efficientAtAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    const first: { stage?: string; fraction: number }[] = [];
    await analyzer(silence(2), { onProgress: (fraction, stage) => first.push({ stage, fraction }) });
    expect(new Set(first.map((p) => p.stage))).toEqual(new Set(["model", "frontend", "inference"]));
    for (const stage of ["model", "frontend", "inference"]) {
      const fractions = first.filter((p) => p.stage === stage).map((p) => p.fraction);
      expect(fractions.at(-1)).toBe(1);
      expect([...fractions].sort((a, b) => a - b)).toEqual(fractions);
    }
    const own: { stage?: string; fraction: number }[] = [];
    await analyzer(silence(2), { onProgress: (fraction, stage) => own.push({ stage, fraction }) });
    expect(own.map((p) => p.stage)).not.toContain("model");
    expect(own.at(-1)).toEqual({ stage: "inference", fraction: 1 });
  });

  test("a custom modelUrl needs modelSha256; the default is the pinned Hugging Face model and tables", async () => {
    const { ort } = fakeOrt();
    expect(() => efficientAtAnalyzer({ modelUrl: "https://models.example/efficientat.onnx", ort })).toThrow(/modelSha256/);
    const { fetcher, requests } = server();
    await efficientAtAnalyzer({ ort, fetch: fetcher })(silence(2)).catch(() => undefined); // the fake's bytes do not match the pinned checksum: refused at the first file
    expect(requests).toEqual([ARTIFACTS.model.url]);
    expect(ARTIFACTS.model.url).toBe(
      "https://huggingface.co/openmirlab/efficientat-onnx/resolve/d6ba82db26b1edb479db7281f40ff839cf29d877/efficientat-mn04.onnx",
    );
    expect(ARTIFACTS.model.sha256).toMatch(/^9e0ae96a/);
  });
});

describe("catalog and createAnalyzer", () => {
  test("tags/efficientat is the default of /tags and createAnalyzer builds it", async () => {
    expect(defaultAnalyzerId("tags")).toBe("tags/efficientat");
    const [info] = catalog("tags");
    expect(info).toMatchObject({
      id: "tags/efficientat",
      kind: "tags",
      license: "MIT",
      commercialUse: true,
      sampleRate: 32000,
      downloadBytes: 3_971_465 + 39_584 + 8_974 + 7_900,
    });
    expect(tagsCatalog).toEqual([info]);
    expect(info.notes).toMatch(/clarification/);
    const built = await createAnalyzer("tags/efficientat", { ...served, ort: fakeOrt().ort, fetch: server().fetcher, padToSeconds: 4 });
    expect(built.info).toEqual(info);
    expect((await built.native(silence(1))).audio.padToSeconds).toBe(4);
    await expect(createAnalyzer(defaultAnalyzerId("tags"), { ort: fakeOrt().ort, padToSeconds: -1 })).rejects.toBeInstanceOf(RangeError);
  });
});
