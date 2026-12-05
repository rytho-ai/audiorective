import { expect, test } from "vitest";
import { AnalysisResultError, normalizeAnalysis } from "../src/index";

const rejects = (kind: "onsets" | "beats", raw: unknown, field: string, duration = 10) => {
  let caught: unknown;
  try {
    normalizeAnalysis(kind, raw, duration);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(AnalysisResultError);
  const error = caught as AnalysisResultError;
  expect(error.name).toBe("AnalysisResultError");
  expect(error.kind).toBe(kind);
  expect(error.field).toBe(field);
  expect(error.message).toContain(kind);
  expect(error.message).toContain(field);
};

test("onsets: sorts and removes duplicates", () => {
  expect(normalizeAnalysis("onsets", { times: [2, 0.5, 2, 0, 10] }, 10)).toEqual({ times: [0, 0.5, 2, 10] });
});

test("onsets: an empty list is a valid result", () => {
  expect(normalizeAnalysis("onsets", { times: [] }, 0)).toEqual({ times: [] });
});

test("onsets: drops unknown fields and does not mutate the input", () => {
  const raw = { times: [3, 1], extra: true };
  expect(normalizeAnalysis("onsets", raw, 5)).toEqual({ times: [1, 3] });
  expect(raw.times).toEqual([3, 1]);
});

test.each([
  ["a non-object", 5, "result"],
  ["null", null, "result"],
  ["missing times", {}, "times"],
  ["times that is not an array", { times: "1,2" }, "times"],
])("onsets rejects %s", (_name, raw, field) => rejects("onsets", raw, field));

test.each([
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["a string", "1"],
])("onsets rejects a time that is %s", (_name, value) => rejects("onsets", { times: [0, value] }, "times[1]"));

test("onsets rejects a negative time and a time past the duration", () => {
  rejects("onsets", { times: [-0.001] }, "times[0]");
  rejects("onsets", { times: [1, 10.001] }, "times[1]");
});

test("beats: sorts, dedupes and keeps bpm", () => {
  expect(normalizeAnalysis("beats", { beats: [1, 0.5, 1, 1.5], bpm: 120 }, 4)).toEqual({ beats: [0.5, 1, 1.5], bpm: 120 });
});

test("beats: downbeats that are a subset of beats are accepted, sorted and deduped", () => {
  expect(normalizeAnalysis("beats", { beats: [0, 0.5, 1, 1.5], downbeats: [1, 0, 1] }, 4)).toEqual({ beats: [0, 0.5, 1, 1.5], downbeats: [0, 1] });
});

test("beats: downbeats and bpm are optional and absent keys stay absent", () => {
  const result = normalizeAnalysis("beats", { beats: [0.5] }, 4);
  expect(result).toEqual({ beats: [0.5] });
  expect("downbeats" in result).toBe(false);
  expect("bpm" in result).toBe(false);
});

test("beats rejects bad beats, downbeats and bpm", () => {
  rejects("beats", { beats: "x" }, "beats");
  rejects("beats", { beats: [0, Number.NaN] }, "beats[1]");
  rejects("beats", { beats: [11] }, "beats[0]");
  rejects("beats", { beats: [0, 1], downbeats: [0.25] }, "downbeats[0]");
  rejects("beats", { beats: [0, 1], downbeats: 3 }, "downbeats");
  rejects("beats", { beats: [0, 1], downbeats: [Number.POSITIVE_INFINITY] }, "downbeats[0]");
  for (const bpm of [0, -120, Number.NaN, Number.POSITIVE_INFINITY, "120"]) rejects("beats", { beats: [0], bpm }, "bpm");
});

test("an unknown kind is a TypeError and a bad duration a RangeError", () => {
  expect(() => normalizeAnalysis("no-such-kind" as never, {}, 1)).toThrowError(expect.objectContaining({ name: "TypeError" }));
  expect(() => normalizeAnalysis("onsets", { times: [] }, Number.NaN)).toThrowError(expect.objectContaining({ name: "RangeError" }));
  expect(() => normalizeAnalysis("onsets", { times: [] }, -1)).toThrowError(expect.objectContaining({ name: "RangeError" }));
});

test("beats: tempoCandidates pass as fresh { bpm, weight } objects", () => {
  const raw = {
    beats: [0, 0.5],
    bpm: 120,
    tempoCandidates: [
      { bpm: 120, weight: 1, extra: 1 },
      { bpm: 240, weight: 0.5 },
      { bpm: 60, weight: 0.5 },
    ],
  };
  const result = normalizeAnalysis("beats", raw, 10);
  expect(result.tempoCandidates).toEqual([
    { bpm: 120, weight: 1 },
    { bpm: 240, weight: 0.5 },
    { bpm: 60, weight: 0.5 },
  ]);
  expect(result.tempoCandidates?.[0]).not.toBe(raw.tempoCandidates[0]);
  expect(normalizeAnalysis("beats", { beats: [], tempoCandidates: [] }, 1).tempoCandidates).toEqual([]);
  expect(normalizeAnalysis("beats", { beats: [] }, 1)).not.toHaveProperty("tempoCandidates");
});

test("beats: invalid tempoCandidates name the candidate and field", () => {
  rejects("beats", { beats: [], tempoCandidates: "120" }, "tempoCandidates");
  rejects("beats", { beats: [], tempoCandidates: [120] }, "tempoCandidates[0]");
  rejects("beats", { beats: [], tempoCandidates: [{ bpm: 0, weight: 1 }] }, "tempoCandidates[0].bpm");
  rejects("beats", { beats: [], tempoCandidates: [{ bpm: -90, weight: 1 }] }, "tempoCandidates[0].bpm");
  rejects("beats", { beats: [], tempoCandidates: [{ bpm: Infinity, weight: 1 }] }, "tempoCandidates[0].bpm");
  rejects("beats", { beats: [], tempoCandidates: [{ bpm: "120", weight: 1 }] }, "tempoCandidates[0].bpm");
  rejects("beats", { beats: [], tempoCandidates: [{ bpm: 120 }] }, "tempoCandidates[0].weight");
  rejects("beats", { beats: [], tempoCandidates: [{ bpm: 120, weight: 1.5 }] }, "tempoCandidates[0].weight");
  rejects("beats", { beats: [], tempoCandidates: [{ bpm: 120, weight: -0.1 }] }, "tempoCandidates[0].weight");
  rejects("beats", { beats: [], tempoCandidates: [{ bpm: 120, weight: Number.NaN }] }, "tempoCandidates[0].weight");
});

test("beats: tempoCandidates must be sorted by weight, most likely first", () => {
  rejects(
    "beats",
    {
      beats: [],
      tempoCandidates: [
        { bpm: 60, weight: 0.4 },
        { bpm: 120, weight: 0.9 },
      ],
    },
    "tempoCandidates[1].weight",
  );
});
