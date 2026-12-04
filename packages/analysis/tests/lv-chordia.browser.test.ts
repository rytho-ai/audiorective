import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { AnalysisRequestError, catalog, createAnalyzer, defaultAnalyzerId, type OrtModule, type OrtSession } from "../src/index";
import { chordsCatalog, lvChordiaAnalyzer } from "../src/chords";
import { ARTIFACTS, createLVChordia } from "../src/vendor/openmirlab/lv-chordia/index.js";
import { TRIADS, progression } from "./chord-audio";
import chordsUrl from "./fixtures/lv-chordia-chords.json?url";
import manifestUrl from "./fixtures/lv-chordia-dsp-manifest.json?url";

/** The tuning plans committed under fixtures/lv-chordia-dsp (the ones the rendered chords below select), by file name. */
const PLAN_URLS = import.meta.glob("./fixtures/lv-chordia-dsp/*", { query: "?url", import: "default", eager: true }) as Record<string, string>;

const bytesOf = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer());
/** The pinned tables (tests/fixtures/lv-chordia-*): the bytes the vendored entry's SHA-256 pins. */
const TABLES = { chords: await bytesOf(chordsUrl), manifest: await bytesOf(manifestUrl) };
const PLANS = Object.fromEntries(
  await Promise.all(Object.entries(PLAN_URLS).map(async ([path, url]) => [path.split("/").pop()!, await bytesOf(url)] as const)),
);

const RATE = 22050;
const HEADS = [
  ["triad", 73],
  ["bass", 13],
  ["seventh", 4],
  ["ninth", 4],
  ["eleventh", 3],
  ["thirteenth", 3],
] as const;

/**
 * An `onnxruntime-web` stand-in: its "network" reads the constant-Q features the real front end computed (`cqt`, one row per frame) and answers the six heads with
 * a sharp peak whose class follows the strongest bin of the row, so different audio decodes to different chords.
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
          inputNames: ["cqt"],
          outputNames: HEADS.map(([name]) => name),
          async run(feeds) {
            const input = feeds.cqt as unknown as { dims: number[]; data: Float32Array };
            if (++log.active > 1) log.overlapped = true;
            await new Promise((resolve) => setTimeout(resolve, 1));
            log.runs.push({ dims: input.dims });
            log.active--;
            const rows = input.dims[0];
            const width = input.data.length / rows;
            const strongest = Array.from({ length: rows }, (_, r) => {
              let best = 0;
              for (let b = 1; b < width; b++) if (input.data[r * width + b] > input.data[r * width + best]) best = b;
              return best;
            });
            const out: Record<string, FakeTensor> = {};
            for (const [name, classes] of HEADS) {
              const data = new Float32Array(rows * classes).fill(0.02);
              strongest.forEach((bin, r) => (data[r * classes + (bin % classes)] = 0.9));
              out[name] = new FakeTensor("float32", data, [rows, classes]);
            }
            return out;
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
const served = { modelUrl: "https://models.example/lv_chordia.onnx", modelSha256: MODEL_SHA };

/** A `fetch` that serves the model bytes at the custom URL, the pinned tables and the plan at their pinned URLs and the shipped Soxr wasm from the dev server, and counts what it was asked for. */
function server(overrides: { model?: () => Response; chords?: () => Response; soxr?: () => Response } = {}) {
  const requests: string[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    if (url === ARTIFACTS.chords.url) return overrides.chords?.() ?? new Response(TABLES.chords);
    if (url === ARTIFACTS.dspIndex.url) return new Response(TABLES.manifest);
    const plan = /\/dsp\/(plan-\d+\.(?:json|bin))$/.exec(url)?.[1];
    if (plan) return PLANS[plan] ? new Response(PLANS[plan]) : new Response("no such plan in the fixtures", { status: 404 });
    if (url.endsWith("/soxr.wasm")) return overrides.soxr?.() ?? fetch(url, init);
    return overrides.model?.() ?? new Response(MODEL_BYTES);
  }) as typeof fetch;
  return { fetcher, requests };
}

const CHORDS = ["C:maj", "A:min", "F:maj", "G:maj"] as const;
const voicings = (count: number) => Array.from({ length: count }, (_, i) => TRIADS[CHORDS[i % 4]]);
/** 12 s of C - Am - F - G, and one minute of it, rendered once. */
const FOUR = await progression(voicings(4), 3);
const LONG = await progression(voicings(20), 3);
/** Two short chords: enough for the lifecycle tests, which only need a run. */
const SHORT = await progression(voicings(2), 1.5);

describe("parity with the vendored entry on the same 22 050 Hz PCM", () => {
  const direct = async (ort: OrtModule, audio: PCMData) => {
    const chordia = createLVChordia({
      ort: ort as never,
      fetch: server().fetcher,
      artifacts: { ...ARTIFACTS, model: { url: served.modelUrl, sha256: MODEL_SHA } },
      soxrFactory: (await import("../src/vendor/openmirlab/lv-chordia/assets/soxr-factory.mjs")).default as never,
      soxrWasmUrl: new URL("../src/vendor/openmirlab/lv-chordia/assets/soxr.wasm", import.meta.url).href,
    });
    const result = await chordia.analyze(audio.channels[0]);
    await chordia.dispose();
    return result;
  };

  test.each([
    ["a rendered C - Am - F - G progression", FOUR],
    ["a rendered minute of it", LONG],
  ])("%s: same raw intervals, argmax of every head and values", async (_name, audio) => {
    const analyzer = lvChordiaAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    const { native } = await analyzer.analyzeWithNative(audio);
    const reference = await direct(fakeOrt().ort, audio);
    expect(native.rawChords).toEqual(reference.rawChords);
    expect(native.rawChords.length).toBeGreaterThan(1);
    expect(native.chords).toEqual(reference.chords);
    for (const [name, classes] of HEADS) {
      const ours = native.probabilities[name];
      const theirs = reference.probabilities[name];
      expect(ours).toMatchObject({ frames: reference.frames, classes });
      expect(ours.data).toHaveLength(theirs.length);
      let worst = 0;
      for (let i = 0; i < theirs.length; i++) worst = Math.max(worst, Math.abs(ours.data[i] - theirs[i]));
      expect(worst, name).toBeLessThanOrEqual(1e-6);
      for (let r = 0; r < reference.frames; r++) {
        const argmax = (data: Float32Array) =>
          data.subarray(r * classes, (r + 1) * classes).indexOf(Math.max(...data.subarray(r * classes, (r + 1) * classes)));
        expect(argmax(ours.data), `${name} row ${r}`).toBe(argmax(theirs));
      }
    }
    expect(native).toMatchObject({
      frames: reference.frames,
      frameDurationSeconds: 512 / RATE,
      durationSeconds: reference.durationSeconds,
      analyzedDurationSeconds: reference.analyzedDurationSeconds,
      sampleRate: 22050,
      tuning: reference.tuning,
      dictionary: "submission",
    });
  });
});

describe("the socket view", () => {
  test("is { segments, vocabulary: lv-301 } from rawChords at native timing, with the final padded endpoint cut at the source duration", async () => {
    const analyzer = lvChordiaAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    const { result, native } = await analyzer.analyzeWithNative(FOUR);
    const duration = FOUR.channels[0].length / FOUR.sampleRate;
    expect(result.vocabulary).toBe("lv-301");
    // the network pads its input: the last raw interval ends past the audio, and only that endpoint differs
    expect(native.analyzedDurationSeconds).toBeGreaterThan(duration);
    expect(native.rawChords.at(-1)![1]).toBe(native.analyzedDurationSeconds);
    expect(result.segments).toHaveLength(native.rawChords.length);
    result.segments.forEach((segment, i) => {
      const [start, end, label] = native.rawChords[i];
      expect(segment.start).toBe(start); // precise, not the two-decimal public form
      expect(segment.label).toBe(label);
      expect(segment.end).toBe(i === result.segments.length - 1 ? duration : end);
    });
    expect(native.chords.map((c) => c.start_time)).toEqual(native.rawChords.map(([start]) => Number(start.toFixed(2))));
    expect(result.segments.some((s) => s.start !== Number(s.start.toFixed(2)))).toBe(true);
    // no gap, no overlap
    for (let i = 1; i < result.segments.length; i++) expect(result.segments[i].start).toBe(result.segments[i - 1].end);
  });

  test("every label stays as the network decoded it: names with a colon, the no-chord label included, never flattened", async () => {
    const analyzer = lvChordiaAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    const { result, native } = await analyzer.analyzeWithNative(LONG);
    expect(result.segments.map((s) => s.label)).toEqual(native.rawChords.map(([, , label]) => label));
    for (const { label } of result.segments) expect(label === "N" || /^[A-G][#b]?:[\w()]+(\/[#b]?\d+)?$/.test(label), label).toBe(true);
  });

  test("a clip shorter than the padded window still ends at its own duration", async () => {
    const analyzer = lvChordiaAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    const result = await analyzer(SHORT);
    expect(result.segments.at(-1)!.end).toBe(SHORT.channels[0].length / SHORT.sampleRate);
    expect(result.segments[0].start).toBe(0);
  });
});

describe("audio preparation", () => {
  test("feeds mono at 22 050 Hz: the same signal as stereo at 44 100 Hz is resampled for you", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = lvChordiaAnalyzer({ ...served, ort, fetch: server().fetcher });
    const native = await analyzer.native(SHORT);
    const stereo: PCMData = { sampleRate: RATE, channels: [SHORT.channels[0], SHORT.channels[0]] };
    expect((await analyzer.native(stereo)).rawChords).toEqual(native.rawChords);
    expect(native.durationSeconds).toBeCloseTo(3, 3);
    expect(native.frames).toBe(log.runs[0].dims[0]);
    expect(Math.abs(native.frames * (512 / RATE) - 3)).toBeLessThan(0.1);
  });

  test("audio with fewer than 2 samples or a non-finite sample is refused before anything is downloaded", async () => {
    const { ort, log } = fakeOrt();
    const { fetcher, requests } = server();
    const analyzer = lvChordiaAnalyzer({ ...served, ort, fetch: fetcher });
    await expect(analyzer({ sampleRate: RATE, channels: [new Float32Array(0)] })).rejects.toBeInstanceOf(RangeError);
    await expect(analyzer({ sampleRate: RATE, channels: [new Float32Array(1)] })).rejects.toBeInstanceOf(RangeError);
    await expect(analyzer({ sampleRate: RATE, channels: [Float32Array.from([0.1, NaN, ...new Float32Array(3000)])] })).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(requests).toEqual([]);
    expect(log.created).toBe(0);
  });
});

describe("model lifecycle", () => {
  const count = (requests: string[], pattern: string | RegExp) =>
    requests.filter((url) => (typeof pattern === "string" ? url.endsWith(pattern) : pattern.test(url))).length;

  test("is lazy, loads once and reuses the session and the plan, and loads again after dispose", async () => {
    const { ort, log } = fakeOrt();
    const { fetcher, requests } = server();
    const analyzer = lvChordiaAnalyzer({ ...served, ort, fetch: fetcher });
    expect(requests).toEqual([]); // creating downloads nothing
    await Promise.all([analyzer(SHORT), analyzer(SHORT)]);
    for (const file of ["lv_chordia.onnx", "/chords.json", "/dsp/manifest.json", "/soxr.wasm", /\/dsp\/plan-\d+\.json$/, /\/dsp\/plan-\d+\.bin$/])
      expect(count(requests, file), String(file)).toBe(1);
    expect(log.created).toBe(1);
    await analyzer.dispose();
    expect(log.released).toBe(1);
    await analyzer(SHORT);
    expect(count(requests, "lv_chordia.onnx")).toBe(2);
    expect(log.created).toBe(2);
    await analyzer.dispose();
  });

  test("calls and dispose run strictly one after the other", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = lvChordiaAnalyzer({ ...served, ort, fetch: server().fetcher });
    await Promise.all([analyzer(SHORT), analyzer(SHORT), analyzer.dispose(), analyzer(SHORT)]);
    expect(log.overlapped).toBe(false);
    expect(log.events).toEqual(["create", "release", "create"]);
    expect(log.runs).toHaveLength(3);
  });

  test("a failed download rejects with AnalysisRequestError and the next call tries again", async () => {
    const { ort, log } = fakeOrt();
    let attempt = 0;
    const { fetcher } = server({ model: () => (attempt++ === 0 ? new Response("no", { status: 404 }) : new Response(MODEL_BYTES)) });
    const analyzer = lvChordiaAnalyzer({ ...served, ort, fetch: fetcher });
    const error = await analyzer(SHORT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AnalysisRequestError);
    expect(error).toMatchObject({ kind: "chords", status: 404, message: "LV-Chordia model server answered HTTP 404." });
    expect(log.created).toBe(0);
    await expect(analyzer(SHORT)).resolves.toHaveProperty("vocabulary", "lv-301");
    const offline = lvChordiaAnalyzer({ ...served, ort, fetch: (async () => Promise.reject(new TypeError("offline"))) as typeof fetch });
    await expect(offline(SHORT)).rejects.toThrow("LV-Chordia model request failed: offline");
    await expect(offline(SHORT)).rejects.toBeInstanceOf(AnalysisRequestError);
  });

  test("corrupted bytes are refused before a session is created: the model, a table and the resampler", async () => {
    const { ort, log } = fakeOrt();
    const wrongModel = lvChordiaAnalyzer({ ...served, modelSha256: "f".repeat(64), ort, fetch: server().fetcher });
    const error = await wrongModel(SHORT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AnalysisRequestError);
    expect(error).toMatchObject({ kind: "chords" });
    expect((error as Error).message).toMatch(/SHA256 mismatch/);
    const flipped = TABLES.chords.slice();
    flipped[50] ^= 1;
    const wrongTable = lvChordiaAnalyzer({ ...served, ort, fetch: server({ chords: () => new Response(flipped) }).fetcher });
    await expect(wrongTable(SHORT)).rejects.toThrow(/SHA256 mismatch/);
    const wasm = new Uint8Array(await (await fetch(new URL("../src/vendor/openmirlab/lv-chordia/assets/soxr.wasm", import.meta.url))).arrayBuffer());
    wasm[100] ^= 1;
    const wrongWasm = lvChordiaAnalyzer({ ...served, ort, fetch: server({ soxr: () => new Response(wasm) }).fetcher });
    await expect(wrongWasm(SHORT)).rejects.toThrow(/SHA256 mismatch/);
    expect(log.created).toBe(0);
  });

  test("an abort before the call or during the download rejects with the reason and creates no session", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = lvChordiaAnalyzer({ ...served, ort, fetch: server().fetcher });
    const before = new AbortController();
    before.abort(new DOMException("stop", "AbortError"));
    await expect(analyzer(SHORT, { signal: before.signal })).rejects.toMatchObject({ name: "AbortError" });
    const during = new AbortController();
    const slow = lvChordiaAnalyzer({
      ...served,
      ort,
      fetch: ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }),
        )) as typeof fetch,
    });
    const pending = slow(SHORT, { signal: during.signal });
    during.abort(new Error("gave up"));
    await expect(pending).rejects.toThrow("gave up");
    expect(log.created).toBe(0);
    expect(log.runs).toHaveLength(0);
  });

  test("onProgress reports the load once as stage model, then tuning, cqt, inference and decoding, each from 0 to 1 and never going down", async () => {
    const analyzer = lvChordiaAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    const first: { stage?: string; fraction: number }[] = [];
    await analyzer(SHORT, { onProgress: (fraction, stage) => first.push({ stage, fraction }) });
    expect([...new Set(first.map((p) => p.stage))]).toEqual(["model", "tuning", "cqt", "inference", "decoding"]);
    for (const stage of ["model", "tuning", "cqt", "inference", "decoding"]) {
      const fractions = first.filter((p) => p.stage === stage).map((p) => p.fraction);
      expect(fractions[0]).toBe(0);
      expect([...fractions].sort((a, b) => a - b)).toEqual(fractions);
    }
    expect(first.filter((p) => p.stage === "model").at(-1)!.fraction).toBe(1);
    const own: { stage?: string; fraction: number }[] = [];
    await analyzer(SHORT, { onProgress: (fraction, stage) => own.push({ stage, fraction }) });
    expect(own.map((p) => p.stage)).not.toContain("model");
    expect(own.at(-1)!.stage).toBe("decoding");
  });
});

describe("options and the Soxr resampler", () => {
  test("a custom modelUrl needs modelSha256; the default is the pinned Hugging Face model and tables", async () => {
    const { ort } = fakeOrt();
    expect(() => lvChordiaAnalyzer({ modelUrl: "https://models.example/lv.onnx", ort })).toThrow(/modelSha256/);
    expect(() => lvChordiaAnalyzer({ ort, soxr: { factory: 5 as never } })).toThrow(/soxr.factory/);
    expect(ARTIFACTS.model.url).toBe(
      "https://huggingface.co/openmirlab/lv-chordia-onnx/resolve/30ca3b290eeed981539a6c8a757da18613972b21/lv_chordia.onnx",
    );
    expect(ARTIFACTS.model.sha256).toMatch(/^3ab5f4ca/);
    const { fetcher, requests } = server();
    await lvChordiaAnalyzer({ ort, fetch: fetcher })(SHORT).catch(() => undefined); // the fake's bytes do not match the pinned checksum
    expect(requests).toContain(ARTIFACTS.model.url);
  });

  test("the resampler is the copy the package ships, next to the entry; soxr.wasmUrl and soxr.factory replace it", async () => {
    const { ort } = fakeOrt();
    const { fetcher, requests } = server();
    await lvChordiaAnalyzer({ ...served, ort, fetch: fetcher })(SHORT);
    const shipped = requests.filter((url) => url.endsWith("/soxr.wasm"));
    expect(shipped).toHaveLength(1);
    expect(shipped[0]).toMatch(/\/vendor\/openmirlab\/lv-chordia\/assets\/soxr\.wasm$/);
    // another URL for the same pinned binary needs no checksum
    const mirror = server();
    await lvChordiaAnalyzer({ ...served, ort, fetch: mirror.fetcher, soxr: { wasmUrl: new URL("https://cdn.example/soxr.wasm") } })(SHORT).catch(
      () => undefined,
    );
    expect(mirror.requests).toContain("https://cdn.example/soxr.wasm");
    // a factory of your own is called with the verified bytes
    let seen = 0;
    const factory = async (options: { wasmBinary: Uint8Array }) => {
      seen = options.wasmBinary.byteLength;
      return (await import("../src/vendor/openmirlab/lv-chordia/assets/soxr-factory.mjs")).default(options);
    };
    await lvChordiaAnalyzer({ ...served, ort, fetch: server().fetcher, soxr: { factory } })(SHORT);
    expect(seen).toBe(99_386);
  });
});

describe("catalog and createAnalyzer", () => {
  test("chords/lv-chordia is the default of /chords and createAnalyzer builds it", async () => {
    expect(defaultAnalyzerId("chords")).toBe("chords/lv-chordia");
    const [info] = catalog("chords");
    expect(info).toMatchObject({
      id: "chords/lv-chordia",
      kind: "chords",
      license: "MIT",
      commercialUse: true,
      sampleRate: 22050,
      // model + tuning index + chord table + Soxr wasm + the largest tuning plan (json and kernels)
      downloadBytes: 9_595_856 + 38_851 + 12_441 + 99_386 + 40_110,
    });
    expect(chordsCatalog.slice(0, 1)).toEqual([info]); // the madmom entry follows the default
    expect(info.notes).toMatch(/LGPL-2\.1-or-later/);
    const built = await createAnalyzer("chords/lv-chordia", { ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    expect(built.info).toEqual(info);
    expect((await built.native(SHORT)).dictionary).toBe("submission");
    await built.dispose();
  });

  test("the pinned file sizes in the catalog are the sizes of the files", () => {
    expect(TABLES.chords.byteLength).toBe(12_441);
    expect(TABLES.manifest.byteLength).toBe(38_851);
    const entry = (JSON.parse(new TextDecoder().decode(TABLES.manifest)) as { entries: { dataBytes: number; metadataBytes: number }[] }).entries;
    expect(Math.max(...entry.map((e) => e.dataBytes + e.metadataBytes))).toBe(40_110);
  });
});
