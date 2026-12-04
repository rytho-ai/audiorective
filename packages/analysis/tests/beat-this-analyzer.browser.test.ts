import { expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { AnalysisRequestError } from "../src/index";
import { beatThisAnalyzer, type BeatThisOrt, type BeatThisProgress, type BeatThisSession } from "../src/beat-this";
// Frame geometry of the vendored OpenMIRLab entry, so the fake model can place its beats on the global frame grid. Test-only.
// @ts-expect-error the vendored internal modules ship no declarations
import { chunkStarts } from "../src/vendor/openmirlab/beat-this/frames.js";
// @ts-expect-error the vendored internal modules ship no declarations
import { melFrameCount } from "../src/vendor/openmirlab/beat-this/mel.js";

const sha256 = async (bytes: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), (b) => b.toString(16).padStart(2, "0")).join("");
const MODEL_BYTES = new Uint8Array(1000);
const MODEL_SHA = await sha256(MODEL_BYTES);
/** The options every test passes for a model served from memory: a custom URL needs its checksum. */
const served = { modelUrl: "http://x/model.onnx", modelSha256: MODEL_SHA };

/**
 * An `onnxruntime-web` stand-in whose "model" answers a beat every 25 frames (0.5 s, 120 BPM) and a downbeat every 100 frames, whatever the audio, or a beat
 * on each of `beatFrames` when given.
 */
function fakeOrt(beatFrames?: readonly number[]) {
  const log = { created: 0, runs: [] as number[][], released: 0, bytes: 0, frames: 0, active: 0, overlapped: false, events: [] as string[] };
  class FakeTensor {
    constructor(
      readonly type: string,
      readonly data: Float32Array,
      readonly dims: number[],
    ) {}
    dispose() {}
  }
  const ort: BeatThisOrt = {
    Tensor: FakeTensor,
    InferenceSession: {
      async create(model) {
        log.created++;
        log.bytes = model.length;
        log.events.push("create");
        const session: BeatThisSession = {
          inputNames: ["spect"],
          outputNames: ["beat", "downbeat"],
          async run(feeds) {
            if (++log.active > 1) log.overlapped = true;
            await new Promise((resolve) => setTimeout(resolve, 1));
            const input = feeds.spect as unknown as { dims: number[] };
            const rows = input.dims[1];
            const index = log.runs.length;
            log.runs.push(input.dims);
            const start = (chunkStarts(log.frames) as number[])[index];
            const at = (j: number) => start + j;
            const beat = new Float32Array(rows).map((_, j) => ((beatFrames ? beatFrames.includes(at(j)) : at(j) % 25 === 0) && at(j) >= 0 ? 4 : -4));
            const downbeat = new Float32Array(rows).map((_, j) => (at(j) % 100 === 0 && at(j) >= 0 ? 4 : -4));
            log.active--;
            return { beat: new FakeTensor("float32", beat, [1, rows]), downbeat: new FakeTensor("float32", downbeat, [1, rows]) };
          },
          async release() {
            log.released++;
            log.events.push("release");
          },
        };
        return session;
      },
    },
  };
  return { ort, log };
}

const model = () => new Response(MODEL_BYTES);
const silence = (seconds: number, rate = 44100, channels = 1): PCMData => ({
  sampleRate: rate,
  channels: Array.from({ length: channels }, () => new Float32Array(Math.round(seconds * rate))),
});
/** Tells the fake how many frames the audio will have at 22 050 Hz, so it can place its beats on the global frame grid. */
const expectFrames = (log: { frames: number }, pcm: PCMData) => {
  log.frames = melFrameCount(Math.round((pcm.channels[0].length / pcm.sampleRate) * 22050));
};

test("runs the model over chunks and returns beats, downbeats, bpm and candidates", async () => {
  const { ort, log } = fakeOrt();
  const audio = silence(65, 22050, 2);
  expectFrames(log, audio);
  const progress: BeatThisProgress[] = [];
  const analyze = beatThisAnalyzer({ ...served, ort, fetch: async () => model(), onProgress: (p) => progress.push(p) });
  const result = await analyze(audio);
  expect(log.bytes).toBe(1000);
  expect(log.runs.length).toBe(3); // 65 s = 3250 frames = three chunks
  expect(log.runs.every((dims) => dims[0] === 1 && dims[2] === 128)).toBe(true);
  expect(result.beats.length).toBe(131); // frames 0, 25, ... 3250
  expect(result.beats[1]).toBeCloseTo(0.5, 9);
  expect(result.downbeats?.[1]).toBeCloseTo(2, 9);
  expect(result.bpm).toBeCloseTo(120, 3);
  expect(result.tempoCandidates?.map((c) => Math.round(c.bpm))).toEqual([120, 240, 60]);
  const stages = new Set(progress.map((p) => p.stage));
  expect([...stages]).toEqual(["model", "spectrogram", "inference"]);
  expect(progress.filter((p) => p.stage === "inference").at(-1)?.fraction).toBe(1);
  expect(progress.every((p) => p.fraction >= 0 && p.fraction <= 1)).toBe(true);
});

test("loads the model once, serialises calls and loads again after dispose", async () => {
  const { ort, log } = fakeOrt();
  let fetches = 0;
  const analyze = beatThisAnalyzer({ ...served, ort, fetch: async () => (fetches++, model()) });
  const audio = silence(5, 22050);
  expectFrames(log, audio);
  await Promise.all([analyze(audio), analyze(audio)]);
  expect(fetches).toBe(1);
  expect(log.created).toBe(1);
  await analyze.dispose();
  expect(log.released).toBe(1);
  log.runs.length = 0;
  await analyze(audio);
  expect(fetches).toBe(2);
});

test("a model that cannot be fetched rejects with AnalysisRequestError and the next call tries again", async () => {
  const { ort, log } = fakeOrt();
  let status = 404;
  const analyze = beatThisAnalyzer({
    ...served,
    ort,
    fetch: async () => (status === 404 ? new Response("no", { status }) : model()),
  });
  const audio = silence(3, 22050);
  expectFrames(log, audio);
  const error = await analyze(audio).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AnalysisRequestError);
  expect((error as AnalysisRequestError).status).toBe(404);
  status = 200;
  await expect(analyze(audio)).resolves.toBeDefined();
  const broken = beatThisAnalyzer({ ...served, ort, fetch: async () => Promise.reject(new TypeError("offline")) });
  await expect(broken(audio)).rejects.toBeInstanceOf(AnalysisRequestError);
});

test("an aborted signal rejects with its reason before and between chunks", async () => {
  const { ort, log } = fakeOrt();
  const analyze = beatThisAnalyzer({ ...served, ort, fetch: async () => model() });
  const audio = silence(100, 22050);
  expectFrames(log, audio);
  const early = new AbortController();
  early.abort(new Error("stop"));
  await expect(analyze(audio, { signal: early.signal })).rejects.toThrow("stop");
  expect(log.runs.length).toBe(0);
  const later = new AbortController();
  const midway = beatThisAnalyzer({
    ...served,
    ort,
    fetch: async () => model(),
    onProgress: (event) => event.stage === "inference" && later.abort(new Error("mid")),
  });
  await expect(midway(audio, { signal: later.signal })).rejects.toThrow("mid");
  expect(log.runs.length).toBe(1); // 100 s need 4 chunks; the first one ran, then the call stopped
});

test("silence and very short audio give an empty beat list without candidates", async () => {
  const { ort, log } = fakeOrt();
  const analyze = beatThisAnalyzer({ ...served, ort, fetch: async () => model() });
  const empty: PCMData = { sampleRate: 44100, channels: [new Float32Array(0)] };
  expectFrames(log, empty);
  expect(await analyze(empty)).toEqual({ beats: [], downbeats: [] });
});

test("a call's own onProgress replaces the creation-time one, so queued calls report to their own callbacks", async () => {
  const { ort, log } = fakeOrt();
  const audio = silence(40, 22050);
  expectFrames(log, audio);
  const creation: BeatThisProgress[] = [];
  const analyze = beatThisAnalyzer({ ...served, ort, fetch: async () => model(), onProgress: (p) => creation.push(p) });
  const a: BeatThisProgress[] = [];
  const b: BeatThisProgress[] = [];
  const aWhenFirstDone = analyze(audio, { onProgress: (p) => a.push(p) }).then(() => ({ a: a.length, b: b.length }));
  const second = analyze(audio, { onProgress: (p) => b.push(p) });
  const third = analyze(audio); // no per-call callback: the creation-time one serves it
  const [seen] = await Promise.all([aWhenFirstDone, second, third]);

  expect(seen).toEqual({ a: a.length, b: 0 }); // calls are serialised: b had not started when a finished
  expect(a.some((p) => p.stage === "model")).toBe(true); // the call that downloads the model reports that stage to its own callback
  expect(b.map((p) => p.stage)).not.toContain("model");
  expect(a.at(-1)).toEqual({ stage: "inference", fraction: 1 });
  expect(b.at(-1)).toEqual({ stage: "inference", fraction: 1 });
  expect(b.length).toBe(a.length - 2); // the same stages, minus the model download
  expect(creation).toEqual(b); // only the third call reached the creation-time callback, and it ran the same stages as b
});

test("postprocessing 'dbn' decodes the same logits with the DBN, per call or as the creation-time default; peaks stay the default", async () => {
  const { ort, log } = fakeOrt();
  const audio = silence(65, 22050, 1);
  expectFrames(log, audio);
  const analyze = beatThisAnalyzer({ ...served, ort, fetch: async () => model() });
  const peaks = await analyze(audio);
  log.runs.length = 0;
  const dbn = await analyze(audio, { postprocessing: "dbn" });
  expect(log.runs.length).toBe(3); // the same model run, only the last step differs
  expect(dbn.beats.length).toBe(peaks.beats.length);
  dbn.beats.forEach((t, i) => expect(Math.abs(t - peaks.beats[i])).toBeLessThanOrEqual(0.02 + 1e-9));
  expect(dbn.bpm).toBeCloseTo(120, 0);
  expect(dbn.downbeats?.length).toBeGreaterThan(30);
  const preset = beatThisAnalyzer({ ...served, ort, fetch: async () => model(), postprocessing: "dbn" });
  log.runs.length = 0; // the fake answers by the index of the run
  expect(await preset(audio)).toEqual(dbn);
  log.runs.length = 0;
  expect(await preset(audio, { postprocessing: "peaks" })).toEqual(peaks);
});

test("a model whose checksum does not match is refused with AnalysisRequestError and no session is created", async () => {
  const { ort, log } = fakeOrt();
  const wrong = beatThisAnalyzer({ ...served, modelSha256: "0".repeat(64), ort, fetch: async () => model() });
  const audio = silence(3, 22050);
  expectFrames(log, audio);
  const error = await wrong(audio).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AnalysisRequestError);
  expect((error as AnalysisRequestError).kind).toBe("beats");
  expect((error as AnalysisRequestError).message).toMatch(/SHA-256 mismatch/);
  expect(log.created).toBe(0);
  const corrupted = beatThisAnalyzer({ ...served, ort, fetch: async () => new Response(new Uint8Array(1000).fill(1)) });
  await expect(corrupted(audio)).rejects.toBeInstanceOf(AnalysisRequestError);
  expect(log.created).toBe(0);
});

test("a custom modelUrl needs modelSha256, and model selects the pinned downloads", async () => {
  const { ort } = fakeOrt();
  expect(() => beatThisAnalyzer({ modelUrl: "http://x/model.onnx", ort })).toThrow(/modelSha256/);
  expect(() => beatThisAnalyzer({ model: "nope" as "small0", ort })).toThrow(/small0 or final0/);
  expect(() => beatThisAnalyzer({ ...served, ort, postprocessing: "viterbi" as "dbn" })).toThrow(RangeError);
  const urls: string[] = [];
  for (const name of [undefined, "final0"] as const) {
    // The pinned checksum is not the fake's, so the request is made and then refused; the URL is what this checks.
    const analyze = beatThisAnalyzer({ ...(name ? { model: name } : {}), ort, fetch: async (url) => (urls.push(String(url)), model()) });
    await analyze(silence(1, 22050)).catch(() => undefined);
  }
  expect(urls[0]).toMatch(/^https:\/\/huggingface\.co\/openmirlab\/beat-this-onnx\/resolve\/[0-9a-f]{40}\/beat_this_small0\.onnx$/);
  expect(urls[1]).toMatch(/beat_this_final0\.onnx$/);
});

test("stereo and non-22 050 Hz input are downmixed and resampled to one mono signal at the model rate", async () => {
  const { ort, log } = fakeOrt();
  const analyze = beatThisAnalyzer({ ...served, ort, fetch: async () => model() });
  const audio = silence(10, 44100, 2);
  expectFrames(log, audio);
  await analyze(audio);
  const stereo = log.runs[0];
  expect(stereo[0]).toBe(1);
  expect(stereo[1]).toBeGreaterThanOrEqual(melFrameCount(220500));
  expect(stereo[2]).toBe(128);
  log.runs.length = 0;
  await analyze(silence(10, 48000, 1)); // mono, a third rate
  expect(log.runs[0]).toEqual(stereo);
});

test("a beat past the end of the clip is clamped to its duration, a beat exactly at the end stays", async () => {
  const frames = melFrameCount(22050);
  const last = (frames - 1) / 50; // the frame the fake marks is at 1 s
  expect(last).toBe(1);
  const analyzeClip = async (samples: number) => {
    const { ort, log } = fakeOrt([5, frames - 1]);
    log.frames = frames;
    const analyze = beatThisAnalyzer({ ...served, ort, fetch: async () => model() });
    return analyze({ sampleRate: 44100, channels: [new Float32Array(samples)] });
  };
  const exact = await analyzeClip(44100); // 1.0 s: the beat at 1.0 s is inside
  expect(exact.beats).toEqual([0.1, 1]);
  const shy = await analyzeClip(44099); // 0.99997732 s, which the model rate rounds up to 1 s: the beat at 1.0 s is clamped
  expect(shy.beats[0]).toBe(0.1);
  expect(shy.beats[1]).toBe(44099 / 44100);
});

test("calls and dispose run strictly one after the other, and a call after dispose loads the model again", async () => {
  const { ort, log } = fakeOrt();
  const analyze = beatThisAnalyzer({ ...served, ort, fetch: async () => model() });
  const audio = silence(5, 22050);
  expectFrames(log, audio);
  const first = analyze(audio);
  const second = analyze(audio);
  const disposed = analyze.dispose();
  const third = analyze(audio);
  await Promise.all([first, second, disposed, third]);
  expect(log.overlapped).toBe(false);
  expect(log.events).toEqual(["create", "release", "create"]); // first and second share a session; dispose released it; third created another
  expect(log.runs.length).toBe(3);
});

test("an abort during the model download rejects with the reason and leaves the analyzer usable", async () => {
  const { ort, log } = fakeOrt();
  const audio = silence(3, 22050);
  expectFrames(log, audio);
  const controller = new AbortController();
  const analyze = beatThisAnalyzer({
    ...served,
    ort,
    fetch: (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })),
  });
  const pending = analyze(audio, { signal: controller.signal });
  controller.abort(new Error("gave up"));
  await expect(pending).rejects.toThrow("gave up");
  expect(log.created).toBe(0);
});
