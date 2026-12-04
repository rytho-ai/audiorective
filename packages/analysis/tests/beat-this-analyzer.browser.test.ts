import { expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { AnalysisRequestError } from "../src/index";
import { chunkStarts } from "../src/beat-this/frames";
import { melFrameCount } from "../src/beat-this/mel";
import { beatThisAnalyzer, type BeatThisOrt, type BeatThisProgress, type BeatThisSession } from "../src/beat-this";

/** An `onnxruntime-web` stand-in whose "model" answers a beat every 25 frames (0.5 s, 120 BPM) and a downbeat every 100 frames, whatever the audio. */
function fakeOrt() {
  const log = { created: 0, runs: [] as number[][], released: 0, bytes: 0, frames: 0 };
  const ort: BeatThisOrt = {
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
        const session: BeatThisSession = {
          inputNames: ["spect"],
          outputNames: ["beat", "downbeat"],
          async run(feeds) {
            const input = feeds.spect as unknown as { dims: number[] };
            const rows = input.dims[1];
            const index = log.runs.length;
            log.runs.push(input.dims);
            const start = chunkStarts(log.frames)[index];
            const beat = new Float32Array(rows).map((_, j) => ((start + j) % 25 === 0 && start + j >= 0 ? 4 : -4));
            const downbeat = new Float32Array(rows).map((_, j) => ((start + j) % 100 === 0 && start + j >= 0 ? 4 : -4));
            return { beat: { data: beat }, downbeat: { data: downbeat } };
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
/** Tells the fake how many frames the audio will have at 22 050 Hz, so it can place its beats on the global frame grid. */
const expectFrames = (log: { frames: number }, pcm: PCMData) => {
  log.frames = melFrameCount(Math.round((pcm.channels[0].length / pcm.sampleRate) * 22050));
};

test("runs the model over chunks and returns beats, downbeats, bpm and candidates", async () => {
  const { ort, log } = fakeOrt();
  const audio = silence(65, 22050, 2);
  expectFrames(log, audio);
  const progress: BeatThisProgress[] = [];
  const analyze = beatThisAnalyzer({ modelUrl: "http://x/model.onnx", ort, fetch: async () => model(), onProgress: (p) => progress.push(p) });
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
  const analyze = beatThisAnalyzer({ modelUrl: "http://x/model.onnx", ort, fetch: async () => (fetches++, model()) });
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
    modelUrl: "http://x/model.onnx",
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
  const broken = beatThisAnalyzer({ modelUrl: "http://x/model.onnx", ort, fetch: async () => Promise.reject(new TypeError("offline")) });
  await expect(broken(audio)).rejects.toBeInstanceOf(AnalysisRequestError);
});

test("an aborted signal rejects with its reason before and between chunks", async () => {
  const { ort, log } = fakeOrt();
  const analyze = beatThisAnalyzer({ modelUrl: "http://x/model.onnx", ort, fetch: async () => model() });
  const audio = silence(100, 22050);
  expectFrames(log, audio);
  const early = new AbortController();
  early.abort(new Error("stop"));
  await expect(analyze(audio, { signal: early.signal })).rejects.toThrow("stop");
  expect(log.runs.length).toBe(0);
  const later = new AbortController();
  const midway = beatThisAnalyzer({
    modelUrl: "http://x/model.onnx",
    ort,
    fetch: async () => model(),
    onProgress: (event) => event.stage === "inference" && later.abort(new Error("mid")),
  });
  await expect(midway(audio, { signal: later.signal })).rejects.toThrow("mid");
  expect(log.runs.length).toBe(1); // 100 s need 4 chunks; the first one ran, then the call stopped
});

test("silence and very short audio give an empty beat list without candidates", async () => {
  const { ort, log } = fakeOrt();
  const analyze = beatThisAnalyzer({ modelUrl: "http://x/model.onnx", ort, fetch: async () => model() });
  const empty: PCMData = { sampleRate: 44100, channels: [new Float32Array(0)] };
  expectFrames(log, empty);
  expect(await analyze(empty)).toEqual({ beats: [], downbeats: [] });
});

test("a call's own onProgress replaces the creation-time one, so queued calls report to their own callbacks", async () => {
  const { ort, log } = fakeOrt();
  const audio = silence(40, 22050);
  expectFrames(log, audio);
  const creation: BeatThisProgress[] = [];
  const analyze = beatThisAnalyzer({ modelUrl: "http://x/model.onnx", ort, fetch: async () => model(), onProgress: (p) => creation.push(p) });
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
  const analyze = beatThisAnalyzer({ modelUrl: "http://x/model.onnx", ort, fetch: async () => model() });
  const peaks = await analyze(audio);
  log.runs.length = 0;
  const dbn = await analyze(audio, { postprocessing: "dbn" });
  expect(log.runs.length).toBe(3); // the same model run, only the last step differs
  expect(dbn.beats.length).toBe(peaks.beats.length);
  dbn.beats.forEach((t, i) => expect(Math.abs(t - peaks.beats[i])).toBeLessThanOrEqual(0.02 + 1e-9));
  expect(dbn.bpm).toBeCloseTo(120, 0);
  expect(dbn.downbeats?.length).toBeGreaterThan(30);
  const preset = beatThisAnalyzer({ modelUrl: "http://x/model.onnx", ort, fetch: async () => model(), postprocessing: "dbn" });
  log.runs.length = 0; // the fake answers by the index of the run
  expect(await preset(audio)).toEqual(dbn);
  log.runs.length = 0;
  expect(await preset(audio, { postprocessing: "peaks" })).toEqual(peaks);
});
