import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import {
  AnalysisRequestError,
  AnalysisResultError,
  catalog,
  defaultAnalyzerId,
  defineAnalyzer,
  defineModelAnalyzer,
  registerAnalyzer,
} from "../src/index";
import { dspKeyAnalyzer } from "../src/key";
import { beatsCatalog } from "../src/beats";
import { keyCatalog } from "../src/key";
import { loudnessCatalog } from "../src/loudness";
import { onsetsCatalog } from "../src/onsets";
import { fetchVerified, lazy, preparePCM, serialQueue } from "../src/dsp";

const pcm = (rate: number, seconds: number, channels = 1): PCMData => ({
  sampleRate: rate,
  channels: Array.from({ length: channels }, (_, c) =>
    Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => (c === 0 ? 1 : 0) * Math.sin(i / 10)),
  ),
});
let counter = 0;
const id = (kind: string) => `${kind}/test-${++counter}`;

describe("defineAnalyzer", () => {
  test("hands the function mono audio at the declared rate, resampled once per source and rate", async () => {
    const seen: { rate: number; length: number; duration: number; mono: Float32Array }[] = [];
    const analyzer = defineAnalyzer("onsets", { id: id("onsets"), name: "t", license: "MIT", sampleRate: 22050 }, (audio) => {
      seen.push({ rate: audio.sampleRate, length: audio.mono.length, duration: audio.duration, mono: audio.mono });
      return { times: [0.5] };
    });
    const source = pcm(44100, 2, 2);
    expect(await analyzer(source)).toEqual({ times: [0.5] });
    await analyzer(source);
    expect(seen[0]).toMatchObject({ rate: 22050, length: 44100, duration: 2 });
    expect(seen[1].mono).toBe(seen[0].mono);
    expect(analyzer.info).toMatchObject({ kind: "onsets", sampleRate: 22050, commercialUse: true, downloadBytes: 0 });
  });

  test('"native" keeps the audio rate', async () => {
    let rate = 0;
    const analyzer = defineAnalyzer("onsets", { id: id("onsets"), name: "t", license: "MIT", sampleRate: "native" }, (audio) => {
      rate = audio.sampleRate;
      return { times: [] };
    });
    await analyzer(pcm(48000, 1));
    expect(rate).toBe(48000);
  });

  test("a time past the end is rejected by default and dropped with pastEnd clip", async () => {
    const late = () => ({ times: [0.5, 1.2] });
    const reject = defineAnalyzer("onsets", { id: id("onsets"), name: "t", license: "MIT", sampleRate: "native" }, late);
    const clip = defineAnalyzer("onsets", { id: id("onsets"), name: "t", license: "MIT", sampleRate: "native", pastEnd: "clip" }, late);
    await expect(reject(pcm(8000, 1))).rejects.toBeInstanceOf(AnalysisResultError);
    expect(await clip(pcm(8000, 1))).toEqual({ times: [0.5] });
  });

  test("registerAnalyzer lists it after the built-ins; a repeated id replaces it; a built-in id throws", () => {
    const listed = id("onsets");
    const info = { id: listed, kind: "onsets", name: "mine", license: "MIT", sampleRate: "native" } as const;
    registerAnalyzer(info, () => defineAnalyzer("onsets", info, () => ({ times: [] })));
    expect(catalog("onsets").map((i) => i.id)).toContain(listed);
    registerAnalyzer({ ...info, name: "renamed" }, () => defineAnalyzer("onsets", info, () => ({ times: [] })));
    expect(
      catalog("onsets")
        .filter((i) => i.id === listed)
        .map((i) => i.name),
    ).toEqual(["renamed"]);
    expect(() => registerAnalyzer({ ...info, id: "key/dsp", kind: "key" }, () => dspKeyAnalyzer())).toThrow(TypeError);
    expect(
      catalog("beats")
        .slice(0, 2)
        .map((info) => info.id),
    ).toEqual(["beats/beat-this-small0", "beats/beat-this-final0"]);
  });

  test("abort: before the call, and while the function runs", async () => {
    let ran = 0;
    const analyzer = defineAnalyzer("onsets", { id: id("onsets"), name: "t", license: "MIT", sampleRate: "native" }, async () => {
      ran++;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { times: [] };
    });
    const early = new AbortController();
    early.abort(new Error("early"));
    await expect(analyzer(pcm(8000, 1), { signal: early.signal })).rejects.toThrow("early");
    expect(ran).toBe(0);
    const late = new AbortController();
    const pending = analyzer(pcm(8000, 1), { signal: late.signal });
    setTimeout(() => late.abort(new Error("late")), 5);
    await expect(pending).rejects.toThrow("late");
  });

  test("calls run one at a time and a bad sample rate throws", async () => {
    let active = 0;
    let overlapped = false;
    const analyzer = defineAnalyzer("onsets", { id: id("onsets"), name: "t", license: "MIT", sampleRate: "native" }, async () => {
      if (++active > 1) overlapped = true;
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return { times: [] };
    });
    await Promise.all([analyzer(pcm(8000, 1)), analyzer(pcm(8000, 1)), analyzer(pcm(8000, 1))]);
    expect(overlapped).toBe(false);
    expect(() => defineAnalyzer("onsets", { id: id("onsets"), name: "t", license: "MIT", sampleRate: 0 }, () => ({ times: [] }))).toThrow(RangeError);
  });

  test("minSeconds rejects shorter audio with RangeError", async () => {
    const analyzer = defineAnalyzer("onsets", { id: id("onsets"), name: "t", license: "MIT", sampleRate: "native", minSeconds: 6 }, () => ({
      times: [],
    }));
    await expect(analyzer(pcm(8000, 1))).rejects.toBeInstanceOf(RangeError);
  });
});

/** A model whose "session" counts loads and releases and can be told to fail to load. */
function fakeModel() {
  const log = { loads: 0, releases: 0, runs: 0, failNext: 0, active: 0, overlapped: false, events: [] as string[] };
  const analyzer = defineModelAnalyzer<"onsets", { id: number }, { frames: number[] }>(
    "onsets",
    { id: id("onsets"), name: "fake", license: "MIT", sampleRate: 8000 },
    {
      async load() {
        log.events.push("load");
        if (log.failNext > 0) {
          log.failNext--;
          throw new Error("no network");
        }
        return { id: ++log.loads };
      },
      async run(model, audio) {
        if (++log.active > 1) log.overlapped = true;
        log.runs++;
        await new Promise((resolve) => setTimeout(resolve, 3));
        log.active--;
        return { frames: [0.25, audio.duration + 1, model.id] };
      },
      toResult: (native, audio) => ({ times: native.frames.filter((t) => t <= audio.duration) }),
      async release() {
        log.releases++;
        log.events.push("release");
      },
    },
  );
  return { analyzer, log };
}

describe("defineModelAnalyzer", () => {
  test("loads once, gives the socket result and the native output from one run", async () => {
    const { analyzer, log } = fakeModel();
    const audio = pcm(16000, 2);
    const both = await analyzer.analyzeWithNative(audio);
    expect(both.result).toEqual({ times: [0.25, 1] });
    expect(both.native.frames).toEqual([0.25, 3, 1]);
    expect(log.runs).toBe(1);
    expect(await analyzer.native(audio)).toEqual({ frames: [0.25, 3, 1] });
    expect(await analyzer(audio)).toEqual({ times: [0.25, 1] });
    expect(log.loads).toBe(1);
  });

  test("a failed load is not kept: the call rejects with AnalysisRequestError and the next one loads", async () => {
    const { analyzer, log } = fakeModel();
    log.failNext = 1;
    await expect(analyzer(pcm(8000, 2))).rejects.toBeInstanceOf(AnalysisRequestError);
    expect(await analyzer(pcm(8000, 2))).toEqual({ times: [0.25, 1] });
    expect(log.events).toEqual(["load", "load"]);
  });

  test("dispose releases the model and a later call loads it again; dispose with nothing loaded releases nothing", async () => {
    const { analyzer, log } = fakeModel();
    await analyzer.dispose();
    expect(log.releases).toBe(0);
    await analyzer(pcm(8000, 2));
    await analyzer.dispose();
    expect(log.releases).toBe(1);
    await analyzer(pcm(8000, 2));
    expect(log.loads).toBe(2);
  });

  test("calls and dispose are serial: a dispose queued behind a run waits for it", async () => {
    const { analyzer, log } = fakeModel();
    const calls = [analyzer(pcm(8000, 2)), analyzer(pcm(8000, 2)), analyzer.dispose(), analyzer(pcm(8000, 2))];
    await Promise.all(calls);
    expect(log.overlapped).toBe(false);
    expect(log.events).toEqual(["load", "release", "load"]);
    expect(log.runs).toBe(3);
  });

  test("a native-shaped result with no toResult goes through the gate", async () => {
    const analyzer = defineModelAnalyzer<"onsets", null, { times: number[] }>(
      "onsets",
      { id: id("onsets"), name: "plain", license: "MIT", sampleRate: "native" },
      { load: () => null, run: () => ({ times: [3, 1, 1] }) },
    );
    await expect(analyzer(pcm(8000, 2))).rejects.toBeInstanceOf(AnalysisResultError);
    expect(await analyzer.native(pcm(8000, 2))).toEqual({ times: [3, 1, 1] });
  });
});

describe("catalogs and parts", () => {
  test("every category exports its catalog and the root lists the same built-ins, default first", () => {
    expect(catalog("onsets").slice(0, onsetsCatalog.length)).toEqual(onsetsCatalog);
    expect(catalog("beats").slice(0, beatsCatalog.length)).toEqual(beatsCatalog);
    expect(catalog("key").slice(0, keyCatalog.length)).toEqual(keyCatalog);
    expect(catalog("loudness").slice(0, loudnessCatalog.length)).toEqual(loudnessCatalog);
    expect([defaultAnalyzerId("onsets"), defaultAnalyzerId("beats"), defaultAnalyzerId("key"), defaultAnalyzerId("loudness")]).toEqual([
      "onsets/ddc",
      "beats/beat-this-small0",
      "key/s-key",
      "loudness/bs1770",
    ]);
    expect(onsetsCatalog.map((info) => info.id)).toEqual(["onsets/ddc", "onsets/madmom"]);
    expect(() => defaultAnalyzerId("nope" as never)).toThrow(TypeError);
  });

  test("preparePCM downmixes, resamples and caches per source and rate", () => {
    const source = pcm(44100, 1, 2);
    const a = preparePCM(source, { sampleRate: 22050 });
    expect(a.sampleRate).toBe(22050);
    expect(a.mono.length).toBe(22050);
    expect(preparePCM(source, { sampleRate: 22050 }).mono).toBe(a.mono);
    expect(preparePCM(source, { sampleRate: "native" })).toMatchObject({ sampleRate: 44100 });
    expect(() => preparePCM(source, { sampleRate: -1 })).toThrow(RangeError);
  });

  test("fetchVerified returns verified bytes, refuses a wrong checksum and retries after a failure", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
    let status = 200;
    const fake = (async () => new Response(status === 200 ? bytes : "no", { status })) as unknown as typeof fetch;
    expect(await fetchVerified("beats", "http://x/m", sha, { fetch: fake })).toEqual(bytes);
    await expect(fetchVerified("beats", "http://x/m", "0".repeat(64), { fetch: fake })).rejects.toBeInstanceOf(AnalysisRequestError);
    status = 503;
    await expect(fetchVerified("beats", "http://x/m", sha, { fetch: fake })).rejects.toMatchObject({ status: 503 });
    status = 200;
    expect(await fetchVerified("beats", "http://x/m", sha, { fetch: fake })).toEqual(bytes);
  });

  test("lazy loads once, retries after a failure and releases on reset; serialQueue keeps order past a rejection", async () => {
    let loads = 0;
    let released = 0;
    let fail = true;
    const holder = lazy(
      async () => {
        loads++;
        if (fail) throw new Error("x");
        return loads;
      },
      () => void released++,
    );
    await expect(holder.get()).rejects.toThrow("x");
    fail = false;
    expect(await Promise.all([holder.get(), holder.get()])).toEqual([2, 2]);
    await holder.reset();
    expect(released).toBe(1);
    expect(await holder.get()).toBe(3);
    const enqueue = serialQueue();
    const order: number[] = [];
    const first = enqueue(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(1);
      throw new Error("first fails");
    });
    const second = enqueue(async () => void order.push(2));
    await expect(first).rejects.toThrow("first fails");
    await second;
    expect(order).toEqual([1, 2]);
  });
});
