import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import {
  AnalysisResultError,
  catalog,
  defaultAnalyzerId,
  defineAnalysisKind,
  httpAnalyzer,
  normalizeAnalysis,
  staticAnalyzer,
  type ChordsResult,
} from "../src/index";
import { chordsCatalog } from "../src/chords";

const pcm = (seconds: number, rate = 8000): PCMData => ({ sampleRate: rate, channels: [new Float32Array(Math.round(seconds * rate))] });
const seg = (start: number, end: number, label: string) => ({ start, end, label });
const gate = (raw: unknown, duration = 10) => normalizeAnalysis("chords", raw, duration);

function failure(run: () => unknown): AnalysisResultError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AnalysisResultError);
    return error as AnalysisResultError;
  }
  throw new Error("expected AnalysisResultError");
}

describe("the chords kind", () => {
  test("keeps Harte labels as they are: extensions, inversions, no-chord and unknown are never flattened", () => {
    const labels = ["N", "C:maj", "A:min7", "D:maj/3", "G:sus4(b7)", "X", "B:hdim7/b5", "N"];
    const segments = labels.map((label, i) => seg(i, i + 1, label));
    expect(gate({ segments, vocabulary: "lv-301" })).toEqual({ segments, vocabulary: "lv-301" });
  });

  test("returns fresh values, drops unknown fields and sorts by start", () => {
    const raw = { segments: [seg(2, 3, "G:maj"), { ...seg(0, 2, "C:maj"), confidence: 0.9 }], vocabulary: "v", extra: 1 };
    const out = gate(raw);
    expect(out).toEqual({ segments: [seg(0, 2, "C:maj"), seg(2, 3, "G:maj")], vocabulary: "v" });
    expect(out.segments[0]).not.toBe(raw.segments[1]);
    expect(raw.segments[0].label).toBe("G:maj"); // the input is not reordered
  });

  test("accepts no segments, touching segments, gaps and spans that end exactly at the duration", () => {
    expect(gate({ segments: [], vocabulary: "v" }, 0)).toEqual({ segments: [], vocabulary: "v" });
    expect(gate({ segments: [seg(0, 4, "C:maj"), seg(4, 10, "N")], vocabulary: "v" }).segments).toHaveLength(2);
    expect(gate({ segments: [seg(1, 2, "C:maj"), seg(5, 6, "F:maj")], vocabulary: "v" }).segments).toHaveLength(2);
  });

  test.each([
    ["a result that is not an object", 5, "result"],
    ["no segments", { vocabulary: "v" }, "segments"],
    ["segments that is not an array", { segments: "x", vocabulary: "v" }, "segments"],
    ["a segment that is not an object", { segments: [1], vocabulary: "v" }, "segments[0]"],
    ["an empty label", { segments: [seg(0, 1, "")], vocabulary: "v" }, "segments[0].label"],
    ["a blank label", { segments: [seg(0, 1, "  ")], vocabulary: "v" }, "segments[0].label"],
    ["a label that is not a string", { segments: [{ start: 0, end: 1, label: 3 }], vocabulary: "v" }, "segments[0].label"],
    ["a negative start", { segments: [seg(-0.5, 1, "C:maj")], vocabulary: "v" }, "segments[0].start"],
    ["a start after the duration", { segments: [seg(11, 12, "C:maj")], vocabulary: "v" }, "segments[0].start"],
    ["an end after the duration", { segments: [seg(9, 10.5, "C:maj")], vocabulary: "v" }, "segments[0].end"],
    ["an end that is not after the start", { segments: [seg(2, 2, "C:maj")], vocabulary: "v" }, "segments[0].end"],
    ["an end before the start", { segments: [seg(3, 2, "C:maj")], vocabulary: "v" }, "segments[0].end"],
    ["a NaN time", { segments: [seg(NaN, 2, "C:maj")], vocabulary: "v" }, "segments[0].start"],
    ["a string time", { segments: [{ start: "0", end: 2, label: "C:maj" }], vocabulary: "v" }, "segments[0].start"],
    ["overlapping segments", { segments: [seg(0, 3, "C:maj"), seg(2, 5, "F:maj")], vocabulary: "v" }, "segments[1].start"],
    ["overlapping segments given out of order", { segments: [seg(2, 5, "F:maj"), seg(0, 3, "C:maj")], vocabulary: "v" }, "segments[0].start"],
    ["a segment inside another", { segments: [seg(0, 8, "C:maj"), seg(2, 3, "F:maj")], vocabulary: "v" }, "segments[1].start"],
    ["no vocabulary", { segments: [] }, "vocabulary"],
    ["an empty vocabulary", { segments: [], vocabulary: "" }, "vocabulary"],
    ["a vocabulary that is not a string", { segments: [], vocabulary: 3 }, "vocabulary"],
  ])("rejects %s with an AnalysisResultError naming the field", (_name, raw, field) => {
    const error = failure(() => gate(raw));
    expect(error).toMatchObject({ kind: "chords", field });
    expect(error.message).toContain(field);
  });

  test("httpAnalyzer and staticAnalyzer work for chords", async () => {
    const result: ChordsResult = { segments: [seg(0, 0.5, "C:maj"), seg(0.5, 1, "A:min7")], vocabulary: "lv-301" };
    expect(await staticAnalyzer("chords", result)(pcm(1))).toEqual(result);
    await expect(staticAnalyzer("chords", { segments: [seg(0, 2, "C:maj")], vocabulary: "v" })(pcm(1))).rejects.toBeInstanceOf(AnalysisResultError);
    let body: Blob | undefined;
    const served = httpAnalyzer("chords", {
      url: "https://analysis.example/chords",
      fetch: (async (_url: unknown, init: RequestInit) => {
        body = init.body as unknown as Blob;
        return new Response(JSON.stringify({ version: 1, kind: "chords", result }));
      }) as typeof fetch,
    });
    expect(await served(pcm(1))).toEqual(result);
    expect(body).toBeDefined();
    expect(served.info).toMatchObject({ id: "chords/http", kind: "chords" });
    const wrongKind = httpAnalyzer("chords", {
      url: "https://analysis.example/chords",
      fetch: (async () => new Response(JSON.stringify({ version: 1, kind: "tags", result }))) as typeof fetch,
    });
    await expect(wrongKind(pcm(1))).rejects.toThrow(/kind "tags"/);
  });

  test("chords is built in: catalog, default id and a defineAnalysisKind collision", () => {
    expect(catalog("chords").map((info) => info.id)).toEqual(["chords/lv-chordia", "chords/madmom"]);
    expect(chordsCatalog.map((info) => info.id)).toEqual(["chords/lv-chordia", "chords/madmom"]);
    expect(defaultAnalyzerId("chords")).toBe("chords/lv-chordia");
    expect(() => defineAnalysisKind("chords", () => ({ segments: [], vocabulary: "v" }))).toThrow(/built-in/);
  });
});
