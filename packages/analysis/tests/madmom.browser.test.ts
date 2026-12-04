import { describe, expect, test, vi } from "vitest";
import type { PCMData } from "@audiorective/core";
import {
  AnalysisRequestError,
  catalog,
  createAnalyzer,
  defaultAnalyzerId,
  registerAnalyzer,
  defineAnalyzer,
  type AnalysisKind,
  type DescribedAnalyzer,
} from "../src/index";
import { madmomBeatsAnalyzer } from "../src/beats";
import { chordLabel, madmomChordsAnalyzer } from "../src/chords";
import { madmomKeyAnalyzer } from "../src/key";
import { madmomOnsetsAnalyzer } from "../src/onsets";
import type { MadmomOptions } from "../src/madmom";
import { createMadmom, getTaskMetadata, KEY_LABELS, MODELS } from "../src/vendor/openmirlab/madmom/index.js";
import { assetsOf, fakeOrt, NETWORK, oneHot, server, silence, type Answers, type Task } from "./madmom-fixtures";

const RATE = 44100;
const ACK = { acceptNoncommercialLicense: true } as const;

/** Each task's factory, its category and its catalog id. */
const TASKS = {
  key: { make: madmomKeyAnalyzer, kind: "key", id: "key/madmom" },
  onsets: { make: madmomOnsetsAnalyzer, kind: "onsets", id: "onsets/madmom" },
  chords: { make: madmomChordsAnalyzer, kind: "chords", id: "chords/madmom" },
  downbeats: { make: madmomBeatsAnalyzer, kind: "beats", id: "beats/madmom" },
} as const satisfies Record<Task, { make: (options: MadmomOptions) => DescribedAnalyzer<AnalysisKind, unknown>; kind: AnalysisKind; id: string }>;
const ALL = Object.keys(TASKS) as Task[];

/** A madmom analyzer of `task` served by the stand-in files: the fake network, the stand-in `assets` and a counting `fetch`. */
async function setup(task: Task, answers: Answers = {}, overrides: Parameters<typeof server>[0] = {}) {
  const { ort, log } = fakeOrt(task, answers);
  const { fetcher, requests } = server(overrides);
  const analyzer = TASKS[task].make({ ...ACK, ort, fetch: fetcher, assets: await assetsOf(task) });
  return { analyzer, ort, log, requests, fetcher };
}

/** A pulse train of clicks: noise bursts every `step` seconds, enough that the front ends see real, non-silent input. */
function pulses(seconds: number, step = 0.5, rate = RATE, channels = 1): PCMData {
  const samples = new Float32Array(Math.round(seconds * rate));
  let state = 5;
  for (let at = 0.25; at < seconds - 0.1; at += step)
    for (let i = 0, start = Math.round(at * rate); i < Math.round(0.004 * rate); i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      samples[start + i] = (state / 2147483648 - 1) * Math.exp(-i / (0.001 * rate));
    }
  return { sampleRate: rate, channels: Array.from({ length: channels }, () => samples) };
}

describe("the noncommercial acknowledgement", () => {
  test.each(ALL)("%s: the factory throws TypeError without acceptNoncommercialLicense: true, and nothing is created or fetched", async (task) => {
    const { ort, log } = fakeOrt(task);
    const { fetcher, requests } = server();
    const make = TASKS[task].make as unknown as (options: object) => unknown;
    for (const options of [
      { ort, fetch: fetcher },
      { ort, fetch: fetcher, acceptNoncommercialLicense: false },
      { ort, fetch: fetcher, acceptNoncommercialLicense: "true" },
    ]) {
      expect(() => make(options)).toThrow(TypeError);
      expect(() => make(options)).toThrow(/acceptNoncommercialLicense: true/);
      expect(() => make(options)).toThrow(/CC BY-NC-SA 4\.0/);
    }
    expect(requests).toEqual([]);
    expect(log.created).toBe(0);
  });

  test.each(ALL)("%s: createAnalyzer needs it too, and with it builds the analyzer", async (task) => {
    const { ort } = fakeOrt(task);
    const { fetcher, requests } = server();
    const { id } = TASKS[task];
    // @ts-expect-error the type asks for the acknowledgement on a madmom id
    const missing = createAnalyzer(id, { ort, fetch: fetcher });
    await expect(missing).rejects.toBeInstanceOf(TypeError);
    await expect(missing).rejects.toThrow(/non-commercial use only.*acceptNoncommercialLicense: true/);
    // the generic overload accepts any string; the runtime check still holds
    await expect(createAnalyzer(id as string, { ort, fetch: fetcher, acceptNoncommercialLicense: undefined })).rejects.toBeInstanceOf(TypeError);
    expect(requests).toEqual([]);
    const built = await createAnalyzer(id, { ...ACK, ort, fetch: fetcher });
    expect(built.info).toEqual(catalog(TASKS[task].kind).find((info) => info.id === id));
    expect(requests).toEqual([]); // building downloads nothing either
  });

  test("an analyzer you registered with commercialUse false needs it from createAnalyzer too", async () => {
    registerAnalyzer(
      { id: "onsets/madmom-test-nc", kind: "onsets", name: "NC", license: "CC-BY-NC-4.0", commercialUse: false, sampleRate: "native" },
      () =>
        defineAnalyzer(
          "onsets",
          { id: "onsets/madmom-test-nc", name: "NC", license: "CC-BY-NC-4.0", commercialUse: false, sampleRate: "native" },
          () => ({ times: [] }),
        ),
    );
    await expect(createAnalyzer("onsets/madmom-test-nc", { ort: fakeOrt("onsets").ort })).rejects.toThrow(/non-commercial use only/);
    const made = await createAnalyzer("onsets/madmom-test-nc", { ...ACK, ort: fakeOrt("onsets").ort });
    expect(await made(silence(1))).toEqual({ times: [] });
  });
});

describe("catalog entries", () => {
  test.each(ALL)("%s: licence, size, minimum length, and never the default", async (task) => {
    const { id, kind } = TASKS[task];
    const entries = catalog(kind);
    const info = entries.find((entry) => entry.id === id)!;
    const files = await assetsOf(task);
    expect(info).toMatchObject({ id, kind, license: "CC-BY-NC-SA-4.0", commercialUse: false, sampleRate: 44100, minSeconds: 6 });
    expect(info.notes).toMatch(/Opt-in, never a default/);
    expect(info.notes).toMatch(/non-commercial use only/);
    expect(Object.keys(files).sort()).toEqual(Object.keys(MODELS[task]).sort()); // the stand-ins have the file names of the pinned set
    expect(entries[0].id).not.toBe(id);
    expect(entries[0].commercialUse).toBe(true);
    expect(defaultAnalyzerId(kind)).not.toBe(id);
    expect(entries.filter((entry) => entry.commercialUse).map((entry) => entry.id)).not.toContain(id);
  });

  test("downloadBytes is the sum of the files each task fetches (model plus tables)", () => {
    const bytes = {
      key: 2_731_261 + 440_002,
      onsets: 1_165_499 + 440_002,
      chords: 2_153_033 + 174_045 + 225 + 4_000,
      downbeats: 3_208_503 + 267_906 + 232,
    };
    for (const task of ALL) expect(catalog(TASKS[task].kind).find((entry) => entry.id === TASKS[task].id)!.downloadBytes).toBe(bytes[task]);
  });

  test("listing the catalogs and building the defaults requests no madmom file; a madmom factory requests only its own task's files, and only when it analyzes", async () => {
    const spy = vi.fn(async () => new Response("no", { status: 404 }));
    const ort = fakeOrt("key").ort;
    for (const kind of ["onsets", "beats", "key", "chords", "tags", "loudness"] as const) {
      catalog(kind);
      const id = defaultAnalyzerId(kind);
      const built = await createAnalyzer(id, { ort, fetch: spy as unknown as typeof fetch });
      await built(pulses(8)).catch(() => undefined); // each default tries its own files (a 404 here); none is a madmom file
    }
    expect(spy.mock.calls.length).toBeGreaterThan(0);
    for (const [url] of spy.mock.calls as unknown as [string][]) expect(url).not.toMatch(/madmom/i);

    for (const task of ALL) {
      const madmom = vi.fn(async () => new Response("no", { status: 404 }));
      const analyzer = TASKS[task].make({ ...ACK, ort, fetch: madmom as unknown as typeof fetch });
      expect(madmom).not.toHaveBeenCalled(); // creating downloads nothing
      await analyzer(pulses(8)).catch(() => undefined);
      const urls = (madmom.mock.calls as unknown as [string][]).map(([url]) => url);
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) expect(Object.values(MODELS[task]).map((asset) => asset.url)).toContain(url);
    }
  });
});

describe("the four mappings", () => {
  test("key: madmom's label map, not S-KEY's: index 12 is A minor, flats become sharp tonics, all 24 keys are scored", async () => {
    // madmom's order: 12 major keys from A, then 12 minor keys from A (its own spellings, flats for Bb Db Eb Ab).
    const expected = [
      ...["A", "A#", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#"].map((tonic) => [tonic, "major"]),
      ...["A", "A#", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#"].map((tonic) => [tonic, "minor"]),
    ];
    for (let i = 0; i < 24; i++) {
      const { analyzer } = await setup("key", { key: () => oneHot(i) });
      const { result, native } = await analyzer.analyzeWithNative(pulses(7));
      expect([result.tonic, result.mode], `index ${i} (${KEY_LABELS[i]})`).toEqual(expected[i]);
      expect(native.key).toBe(KEY_LABELS[i]);
      expect(native.keyIndex).toBe(i);
      expect(result.confidence).toBeCloseTo(0.9, 5);
      expect(result.scores).toHaveLength(24);
      expect(new Set(result.scores!.map((s) => `${s.tonic} ${s.mode}`)).size).toBe(24);
      expect(result.scores![0]).toMatchObject({ tonic: result.tonic, mode: result.mode });
      expect(native.probabilities).toMatchObject({ frames: 1, classes: 24 });
      expect(native.labels).toEqual(KEY_LABELS);
    }
    const { analyzer } = await setup("key", { key: () => oneHot(12) });
    expect(await analyzer(pulses(7))).toMatchObject({ tonic: "A", mode: "minor" }); // S-KEY's index 12 would be B minor
    expect(KEY_LABELS[1]).toBe("Bb major");
    expect(KEY_LABELS[4]).toBe("Db major");
    expect(KEY_LABELS[6]).toBe("Eb major");
    expect(KEY_LABELS[11]).toBe("Ab major");
  });

  test("key: the scores are ordered by probability, and a tie keeps madmom's order", async () => {
    const probabilities = new Float32Array(24).fill(1 / 24);
    const { analyzer } = await setup("key", { key: () => probabilities });
    const result = await analyzer(pulses(7));
    expect(result).toMatchObject({ tonic: "A", mode: "major" });
    expect(result.confidence).toBeCloseTo(1 / 24, 6);
    expect(result.scores!.slice(0, 3).map((s) => `${s.tonic} ${s.mode}`)).toEqual(["A major", "A# major", "B major"]);
  });

  test("onsets: the picked times are the result; the activation is native", async () => {
    const hits = [100, 250, 400, 699];
    const { analyzer } = await setup("onsets", { onsets: (n) => Float32Array.from({ length: n }, (_, i) => (hits.includes(i) ? 1 : 0)) });
    const { result, native } = await analyzer.analyzeWithNative(pulses(7));
    expect(result).toEqual({ times: [1, 2.5, 4, 6.99] });
    expect(native.onsets).toEqual([1, 2.5, 4, 6.99]);
    expect(native.activations).toMatchObject({ frames: 700, classes: 1 });
    expect(native.frameRate).toBe(100);
    expect(native.activations.data[250]).toBe(1);
  });

  test("onsets: the last frame of the padded signal is an onset time within the source", async () => {
    // A 6.2 s source at 22 050 Hz is 136 710 samples, resampled to 273 420 at 44 100 Hz: 620 frames, the last at 6.19 s. The fake network puts an onset on the last frame and
    // the socket view keeps it (6.19 <= 6.2); native() reports the same two. A source whose rate rounds shorter than the frames could drop one, which `pastEnd: "clip"` allows.
    const source: PCMData = { sampleRate: 22050, channels: [new Float32Array(Math.round(6.2 * 22050))] };
    const { analyzer } = await setup("onsets", { onsets: (n) => Float32Array.from({ length: n }, (_, i) => (i === n - 1 || i === 100 ? 1 : 0)) });
    const { result, native } = await analyzer.analyzeWithNative(source);
    expect(native.onsets).toEqual([1, 6.19]);
    expect(result.times).toEqual([1, 6.19]);
  });

  test("chords: madmom's {start, end, label} on its 100 ms grid become segments in the majmin-25 vocabulary; the padded endpoint is cut in the socket view only", async () => {
    // 7.05 s: 310 905 samples, 71 frames of 0.1 s, so the network's last stretch ends at 7.1 s, past the audio.
    const source: PCMData = { sampleRate: RATE, channels: [pulses(7.05).channels[0]] };
    const chroma = (frames: number) => {
      const out = new Float32Array(frames * 12);
      for (let t = 0; t < frames; t++) for (const i of t < 35 ? [3, 7, 10] : [0, 3, 7]) out[t * 12 + i] = 1; // C, E, G then A, C, E
      return out;
    };
    const { analyzer } = await setup("chords", { chords: chroma });
    const { result, native } = await analyzer.analyzeWithNative(source);
    expect(native.chords.map((c) => c.label)).toEqual(["C:maj", "A:min"]);
    expect(native.chords[0]).toMatchObject({ start: 0 });
    expect(native.chords[1].start).toBeCloseTo(3.5, 9);
    expect(native.chords[1].end).toBeCloseTo(7.1, 9);
    expect(native.chroma).toMatchObject({ frames: 71, classes: 12 });
    expect(native.frameRate).toBe(10);
    expect(result.vocabulary).toBe("majmin-25");
    expect(result.segments.map((s) => s.label)).toEqual(["C:maj", "A:min"]);
    expect(result.segments[1].end).toBeCloseTo(7.05, 9);
    expect(result.segments[0].end).toBe(result.segments[1].start);
    expect(result.segments.map((s) => chordLabel(s.label))).toEqual(["C", "Am"]);
  });

  test("chordLabel reads every label of madmom's 25-state vocabulary", () => {
    const vocabulary = getTaskMetadata("chords").vocabulary as string[];
    expect(vocabulary).toHaveLength(25);
    const shown = vocabulary.map(chordLabel);
    expect(shown.slice(0, 12)).toEqual(["A", "A#", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#"]);
    expect(shown.slice(12, 24)).toEqual(["Am", "A#m", "Bm", "Cm", "C#m", "Dm", "D#m", "Em", "Fm", "F#m", "Gm", "G#m"]);
    expect(shown[24]).toBe("N.C.");
    expect(new Set(shown).size).toBe(25);
  });

  test("beats: beats and downbeats of the DBN, with a tempo from the gaps; the activations are native two-column probabilities", async () => {
    const act = (frames: number) => {
      const out = new Float32Array(frames * 2).fill(0.02);
      for (let t = 25, k = 0; t < frames; t += 50, k++) {
        out[t * 2] = 0.95;
        if (k % 4 === 0) out[t * 2 + 1] = 0.95;
      }
      return out;
    };
    const { analyzer } = await setup("downbeats", { downbeats: act });
    const { result, native } = await analyzer.analyzeWithNative(pulses(30));
    expect(native.activations).toMatchObject({ frames: 3000, classes: 2 });
    expect(native.frameRate).toBe(100);
    expect(native.activations.data[2 * 25]).toBeCloseTo(0.95, 5); // column 0 is the beat, column 1 the downbeat
    expect(result.beats.length).toBeGreaterThan(50);
    expect(result.bpm).toBeGreaterThan(115);
    expect(result.bpm).toBeLessThan(125);
    expect(result.tempoCandidates![0].bpm).toBe(result.bpm);
    expect(result.downbeats!.length).toBeGreaterThan(10);
    for (const t of result.downbeats!) expect(result.beats).toContain(t);
    expect(result.beats.every((t) => t <= 30)).toBe(true);
    expect(native.beats).toEqual(expect.arrayContaining(result.beats));
    const gaps = result.downbeats!.slice(1).map((t, i) => t - result.downbeats![i]);
    expect(Math.min(...gaps)).toBeGreaterThan(1.9);
    expect(Math.max(...gaps)).toBeLessThan(2.1);
  });
});

describe("parity with the vendored entry on the same 44 100 Hz PCM", () => {
  const curves: Record<Task, Answers> = {
    key: { key: () => oneHot(12) },
    onsets: { onsets: (n) => Float32Array.from({ length: n }, (_, i) => (i % 97 === 0 ? 1 : 0.1)) },
    chords: {
      chords: (n) =>
        Float32Array.from({ length: n * 12 }, (_, i) =>
          Math.floor(i / 12 / 30) % 2 ? ([0, 3, 7].includes(i % 12) ? 1 : 0) : [3, 7, 10].includes(i % 12) ? 1 : 0,
        ),
    },
    downbeats: {
      downbeats: (n) =>
        Float32Array.from({ length: n * 2 }, (_, i) =>
          Math.floor(i / 2) % 50 === 0 ? (i % 2 === 0 || Math.floor(i / 100) % 4 === 0 ? 0.95 : 0.02) : 0.02,
        ),
    },
  };

  test.each(
    ALL.flatMap(
      (task) =>
        [
          [task, 8],
          [task, 61],
        ] as const,
    ),
  )("%s, %s s: identical discrete outputs and activations", async (task, seconds) => {
    const audio = pulses(seconds, 0.37);
    const { analyzer } = await setup(task, curves[task]);
    const { ort } = fakeOrt(task, curves[task]);
    const reference = createMadmom({ ort: ort as never, task, assets: (await assetsOf(task)) as never, fetch: server().fetcher });
    const expected = await reference.analyze(audio.channels[0]);
    const native = (await analyzer.native(audio)) as Record<string, unknown>;
    await reference.dispose();
    const same = (a: Float32Array, b: Float32Array) => {
      expect(a.length).toBe(b.length);
      let worst = 0;
      for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
      expect(worst).toBeLessThanOrEqual(1e-6);
    };
    if (expected.task === "key") {
      expect(native.key).toBe(expected.key);
      expect(native.keyIndex).toBe(expected.keyIndex);
      same((native.probabilities as { data: Float32Array }).data, expected.probabilities);
    } else if (expected.task === "onsets") {
      expect(native.onsets).toEqual(expected.onsets);
      same((native.activations as { data: Float32Array }).data, expected.activations);
    } else if (expected.task === "chords") {
      expect(native.chords).toEqual(expected.chords);
      same((native.chroma as { data: Float32Array }).data, expected.chroma);
    } else {
      expect(native.beats).toEqual(expected.beats);
      expect(native.downbeats).toEqual(expected.downbeats);
      same((native.activations as { data: Float32Array }).data, expected.activations);
    }
  });
});

describe("audio preparation", () => {
  test.each(ALL)("%s: mono at 44 100 Hz, from stereo at 48 000 Hz and from 22 050 Hz, and exactly 6 s is enough", async (task) => {
    const { analyzer, log } = await setup(task);
    const stereo = await analyzer.native(pulses(6, 0.5, 48000, 2));
    const low = await analyzer.native(pulses(6, 0.5, 22050, 1));
    expect(log.runs).toHaveLength(2);
    // 6 s at 44 100 Hz is 264 600 samples
    const frames = { key: 30, onsets: 600, chords: 60, downbeats: 600 }[task];
    for (const run of log.runs) expect(run.dims[0]).toBe(frames);
    expect(stereo).toBeTruthy();
    expect(low).toBeTruthy();
  });

  test.each(ALL)("%s: audio shorter than 6 s rejects with RangeError before anything is downloaded", async (task) => {
    const { analyzer, requests, log } = await setup(task);
    await expect(analyzer(pulses(5.9))).rejects.toBeInstanceOf(RangeError);
    await expect(analyzer(pulses(5.9))).rejects.toThrow(/at least 6 s of audio, got 5\.9 s/);
    await expect(analyzer.native(silence(0))).rejects.toBeInstanceOf(RangeError);
    expect(requests).toEqual([]);
    expect(log.created).toBe(0);
  });

  test.each(ALL)("%s: a non-finite sample rejects with TypeError before anything is downloaded", async (task) => {
    const { analyzer, requests } = await setup(task);
    const audio = pulses(7);
    audio.channels[0][1000] = NaN;
    await expect(analyzer(audio)).rejects.toBeInstanceOf(TypeError);
    expect(requests).toEqual([]);
  });
});

describe("model lifecycle", () => {
  test.each(ALL)("%s: lazy, loads once and reuses the session, loads again after dispose, and fetches only its own files", async (task) => {
    const { analyzer, log, requests } = await setup(task);
    expect(requests).toEqual([]);
    await Promise.all([analyzer(pulses(7)), analyzer(pulses(7))]);
    const files = Object.keys(MODELS[task]).length;
    expect(requests).toHaveLength(files);
    expect(log.created).toBe(1);
    await analyzer(pulses(7));
    expect(requests).toHaveLength(files);
    await analyzer.dispose();
    expect(log.released).toBe(1);
    await analyzer(pulses(7));
    expect(requests).toHaveLength(files * 2);
    expect(log.created).toBe(2);
    await analyzer.dispose();
    for (const url of requests) expect(url).toContain(`/madmom/${task}/`);
  });

  test.each(ALL)("%s: calls and dispose run strictly one after the other", async (task) => {
    const { analyzer, log } = await setup(task);
    await Promise.all([analyzer(pulses(7)), analyzer(pulses(7)), analyzer.dispose(), analyzer(pulses(7))]);
    expect(log.overlapped).toBe(false);
    expect(log.events).toEqual(["create", "release", "create"]);
    expect(log.runs).toHaveLength(3);
  });

  test.each(ALL)("%s: a failed download rejects with AnalysisRequestError and the next call tries again", async (task) => {
    const kind = TASKS[task].kind;
    let attempt = 0;
    const network = NETWORK[task];
    const { analyzer, log } = await setup(
      task,
      {},
      {
        [network]: () =>
          attempt++ === 0
            ? new Response("no", { status: 503 })
            : new Response(new Uint8Array(500).fill({ key: 1, onsets: 2, chords: 3, downbeats: 4 }[task])),
      },
    );
    const error = await analyzer(pulses(7)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AnalysisRequestError);
    expect(error).toMatchObject({ kind, status: 503, message: "madmom model server answered HTTP 503." });
    expect(log.created).toBe(0);
    await expect(analyzer(pulses(7))).resolves.toBeTruthy();
    const offline = TASKS[task].make({
      ...ACK,
      ort: fakeOrt(task).ort,
      assets: await assetsOf(task),
      fetch: (async () => Promise.reject(new TypeError("offline"))) as typeof fetch,
    });
    await expect(offline(pulses(7))).rejects.toThrow("madmom model request failed: offline");
  });

  test.each(ALL)("%s: corrupted bytes are refused before a session is created, for the network and for each table", async (task) => {
    const assets = await assetsOf(task);
    const names = Object.keys(assets);
    for (const name of names) {
      const { ort, log } = fakeOrt(task);
      const flipped = new Uint8Array(500).fill(9);
      const { fetcher } = server({ [name]: () => new Response(flipped) });
      const analyzer = TASKS[task].make({ ...ACK, ort, fetch: fetcher, assets });
      const error = await analyzer(pulses(7)).catch((e: unknown) => e);
      expect(error, name).toBeInstanceOf(AnalysisRequestError);
      expect((error as Error).message).toMatch(/SHA256 mismatch/);
      expect(log.created).toBe(0);
    }
  });

  test.each(ALL)("%s: an abort before the call or during the download rejects with the reason and creates no session", async (task) => {
    const { analyzer, log } = await setup(task);
    const before = new AbortController();
    before.abort(new DOMException("stop", "AbortError"));
    await expect(analyzer(pulses(7), { signal: before.signal })).rejects.toMatchObject({ name: "AbortError" });
    const during = new AbortController();
    const slow = TASKS[task].make({
      ...ACK,
      ort: fakeOrt(task).ort,
      assets: await assetsOf(task),
      fetch: ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }),
        )) as typeof fetch,
    });
    const pending = slow(pulses(7), { signal: during.signal });
    during.abort(new Error("gave up"));
    await expect(pending).rejects.toThrow("gave up");
    expect(log.created).toBe(0);
    expect(log.runs).toHaveLength(0);
  });

  test.each(ALL)("%s: a queued call aborted while it waits rejects with the reason and never reaches the network", async (task) => {
    const { analyzer, log } = await setup(task);
    const first = analyzer(pulses(7));
    const controller = new AbortController();
    const queued = analyzer(pulses(7), { signal: controller.signal });
    controller.abort(new Error("changed my mind"));
    await first;
    await expect(queued).rejects.toThrow("changed my mind");
    expect(log.runs).toHaveLength(1);
  });

  test.each(ALL)("%s: onProgress reports the model download once, then the frontend, inference and decode", async (task) => {
    const { analyzer } = await setup(task);
    const first: string[] = [];
    await analyzer(pulses(7), { onProgress: (_fraction, stage) => first.push(String(stage)) });
    expect(new Set(first)).toEqual(new Set(["model", "frontend", "inference", "decode"]));
    const own: string[] = [];
    await analyzer(pulses(7), { onProgress: (_fraction, stage) => own.push(String(stage)) });
    expect(own).not.toContain("model");
    expect(own).not.toContain("complete");
  });

  test.each(ALL)(
    "%s: the default files are the pinned Hugging Face revision; modelUrl replaces only the network and needs modelSha256; assets and modelUrl together throw",
    async (task) => {
      const { ort } = fakeOrt(task);
      const make = TASKS[task].make;
      const pinned = Object.values(MODELS[task]).map((asset) => asset.url);
      expect(
        pinned.every((url) => url.startsWith("https://huggingface.co/openmirlab/madmom-onnx/resolve/2a4fa648509169294a8a024cc1f21a18c4ca62d5/")),
      ).toBe(true);
      const seen: string[] = [];
      const fetcher = (async (url: string) => (seen.push(url), new Response("x", { status: 404 }))) as unknown as typeof fetch;
      await make({ ...ACK, ort, fetch: fetcher })(pulses(7)).catch(() => undefined);
      expect(seen).toEqual([pinned[0]]); // the first file fails: nothing else is requested
      expect(() => make({ ...ACK, ort, modelUrl: "https://models.example/m.onnx" })).toThrow(/modelSha256/);
      expect(() => make({ ...ACK, ort, modelUrl: "https://models.example/m.onnx", modelSha256: "a".repeat(64), assets: MODELS[task] })).toThrow(
        /assets or modelUrl/,
      );
      const mirrored: string[] = [];
      const mirror = (async (url: string) => (mirrored.push(url), new Response("x", { status: 404 }))) as unknown as typeof fetch;
      await make({ ...ACK, ort, fetch: mirror, modelUrl: "https://models.example/m.onnx", modelSha256: "a".repeat(64) })(pulses(7)).catch(
        () => undefined,
      );
      expect(mirrored[0]).toBe("https://models.example/m.onnx"); // the first file of the task is the network
    },
  );
});

describe("dispose of an analyzer that never loaded", () => {
  test.each(ALL)("%s: resolves at once and downloads nothing", async (task) => {
    const { analyzer, requests, log } = await setup(task);
    await analyzer.dispose();
    expect(requests).toEqual([]);
    expect(log.released).toBe(0);
  });
});
