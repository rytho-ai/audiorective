import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import {
  AnalysisResultError,
  catalog,
  createAnalyzer,
  defaultAnalyzerId,
  defineAnalysisKind,
  defineAnalyzer,
  defineModelAnalyzer,
  GENERIC_TAG_LABELS,
  httpAnalyzer,
  isGenericTag,
  normalizeAnalysis,
  registerAnalyzer,
  staticAnalyzer,
  type GateContext,
  type OrtModule,
} from "../src/index";
import { tagsCatalog } from "../src/tags";

declare module "../src/index" {
  interface AnalysisResults {
    sections: { readonly sections: readonly { start: number; end: number; label: string }[] };
    scalars: { readonly level: number; readonly name: string; readonly marks: readonly number[] };
  }
}

const gateOf = (raw: unknown, ctx: GateContext) => {
  const record = raw as { sections?: unknown };
  return { sections: ctx.spans("sections", record.sections) };
};
const sections = defineAnalysisKind("sections", gateOf);
const scalarsGate = (raw: unknown, ctx: GateContext) => {
  const record = (raw ?? {}) as Record<string, unknown>;
  const level = ctx.number("level", record.level, { min: 0, max: 1 });
  if (level === 0.5) ctx.fail("level", "must not be exactly half");
  return { level, name: ctx.string("name", record.name), marks: ctx.times("marks", record.marks) };
};
const scalars = defineAnalysisKind("scalars", scalarsGate);

const pcm = (seconds: number, rate = 8000): PCMData => ({ sampleRate: rate, channels: [new Float32Array(Math.round(seconds * rate))] });

function failure(run: () => unknown): AnalysisResultError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AnalysisResultError);
    return error as AnalysisResultError;
  }
  throw new Error("expected AnalysisResultError");
}

describe("built-in catalogs from the root alone", () => {
  test.each([
    ["onsets", ["onsets/ddc", "onsets/madmom"]],
    ["beats", ["beats/beat-this-small0", "beats/beat-this-final0", "beats/madmom"]],
    ["key", ["key/s-key", "key/dsp", "key/madmom"]],
    ["loudness", ["loudness/bs1770"]],
    ["tags", ["tags/efficientat"]],
  ] as const)("catalog(%s) lists its built-ins and defaultAnalyzerId is the first", (kind, ids) => {
    expect(catalog(kind).map((info) => info.id)).toEqual(ids);
    expect(defaultAnalyzerId(kind)).toBe(ids[0]);
  });
});

describe("generic tags", () => {
  test("GENERIC_TAG_LABELS and isGenericTag skip broad labels", () => {
    expect(isGenericTag({ label: "Music" })).toBe(true);
    expect(isGenericTag({ label: "Musical instrument" })).toBe(true);
    expect(isGenericTag({ label: "Guitar" })).toBe(false);
    expect(GENERIC_TAG_LABELS.has("Silence")).toBe(true);
  });
});

describe("the tags kind", () => {
  const tag = (label: string, id: string, score: number) => ({ label, id, score });
  const gate = (raw: unknown, duration = 10) => normalizeAnalysis("tags", raw, duration);

  test("keeps every label and sorts by score, ties in the order given; fields the kind does not define are dropped", () => {
    const raw = {
      tags: [tag("Guitar", "/m/g", 0.2), tag("Music", "/m/m", 0.9), { ...tag("Drum", "/m/d", 0.2), extra: 1 }, tag("Piano", "/m/p", 0)],
      vocabulary: "audioset-527",
      extra: true,
    };
    expect(gate(raw)).toEqual({
      tags: [tag("Music", "/m/m", 0.9), tag("Guitar", "/m/g", 0.2), tag("Drum", "/m/d", 0.2), tag("Piano", "/m/p", 0)],
      vocabulary: "audioset-527",
    });
    expect(raw.tags[0].label).toBe("Guitar"); // the input is not reordered
  });

  test("an empty list and the bounds 0 and 1 are valid; the duration does not matter", () => {
    expect(gate({ tags: [], vocabulary: "v" }, 0)).toEqual({ tags: [], vocabulary: "v" });
    expect(gate({ tags: [tag("A", "a", 1), tag("B", "b", 0)], vocabulary: "v" }).tags.map((t) => t.score)).toEqual([1, 0]);
  });

  test.each([
    ["a non-object", 3, "result"],
    ["no tags", { vocabulary: "v" }, "tags"],
    ["tags that is not an array", { tags: "x", vocabulary: "v" }, "tags"],
    ["an item that is not an object", { tags: [1], vocabulary: "v" }, "tags[0]"],
    ["an empty label", { tags: [tag("", "a", 0.5)], vocabulary: "v" }, "tags[0].label"],
    ["a label that is not a string", { tags: [{ label: 3, id: "a", score: 0.5 }], vocabulary: "v" }, "tags[0].label"],
    ["a missing id", { tags: [{ label: "A", score: 0.5 }], vocabulary: "v" }, "tags[0].id"],
    ["a repeated id", { tags: [tag("A", "a", 0.5), tag("B", "a", 0.4)], vocabulary: "v" }, "tags[1].id"],
    ["a score above 1", { tags: [tag("A", "a", 1.01)], vocabulary: "v" }, "tags[0].score"],
    ["a negative score", { tags: [tag("A", "a", -0.01)], vocabulary: "v" }, "tags[0].score"],
    ["a NaN score", { tags: [tag("A", "a", NaN)], vocabulary: "v" }, "tags[0].score"],
    ["a string score", { tags: [{ label: "A", id: "a", score: "0.5" }], vocabulary: "v" }, "tags[0].score"],
    ["no vocabulary", { tags: [] }, "vocabulary"],
    ["an empty vocabulary", { tags: [], vocabulary: "" }, "vocabulary"],
  ])("rejects %s", (_name, raw, field) => {
    const error = failure(() => gate(raw));
    expect(error).toMatchObject({ kind: "tags", field });
    expect(error.message).toContain(field);
  });

  test("httpAnalyzer and staticAnalyzer work for tags", async () => {
    const result = { tags: [tag("Music", "/m/m", 0.9)], vocabulary: "audioset-527" };
    expect(await staticAnalyzer("tags", result)(pcm(1))).toEqual(result);
    await expect(staticAnalyzer("tags", { tags: [tag("A", "a", 2)], vocabulary: "v" })(pcm(1))).rejects.toBeInstanceOf(AnalysisResultError);
    let body: Blob | undefined;
    const served = httpAnalyzer("tags", {
      url: "https://analysis.example/tags",
      fetch: (async (_url: unknown, init: RequestInit) => {
        body = init.body as unknown as Blob;
        return new Response(JSON.stringify({ version: 1, kind: "tags", result }));
      }) as typeof fetch,
    });
    expect(await served(pcm(1))).toEqual(result);
    expect(body).toBeDefined();
    expect(served.info).toMatchObject({ id: "tags/http", kind: "tags" });
  });

  test("tags is built in: catalog, default id and a defineAnalysisKind collision", () => {
    expect(catalog("tags")[0].id).toBe("tags/efficientat");
    expect(tagsCatalog.map((info) => info.id)).toEqual(["tags/efficientat"]);
    expect(defaultAnalyzerId("tags")).toBe("tags/efficientat");
    expect(() => defineAnalysisKind("tags", () => ({ tags: [], vocabulary: "v" }))).toThrow(TypeError);
    expect(() => defineAnalysisKind("onsets", () => ({ times: [] }))).toThrow(/built-in/);
    expect(gateOf).toBeTypeOf("function");
  });
});

describe("defineAnalysisKind", () => {
  test("a registered kind has a handle that works where a kind goes, and its name keeps working", async () => {
    expect(sections.kind).toBe("sections");
    const raw = {
      sections: [
        { start: 5, end: 8, label: "chorus" },
        { start: 0, end: 5, label: "verse" },
      ],
    };
    const expected = {
      sections: [
        { start: 0, end: 5, label: "verse" },
        { start: 5, end: 8, label: "chorus" },
      ],
    };
    expect(normalizeAnalysis(sections, raw, 10)).toEqual(expected);
    expect(normalizeAnalysis("sections", raw, 10)).toEqual(expected);
    expect(await staticAnalyzer(sections, raw)(pcm(10))).toEqual(expected);
    expect(await staticAnalyzer("sections", raw)(pcm(10))).toEqual(expected);
    expect(httpAnalyzer(sections, { url: "https://x.example" }).info).toMatchObject({ id: "sections/http", kind: "sections" });
    const own = defineAnalyzer(sections, { id: "sections/halves", name: "Halves", license: "MIT", sampleRate: "native" }, (audio) => ({
      sections: [
        { start: 0, end: audio.duration / 2, label: "first" },
        { start: audio.duration / 2, end: audio.duration, label: "second" },
      ],
    }));
    expect(own.info).toMatchObject({ id: "sections/halves", kind: "sections" });
    expect(await own(pcm(4))).toEqual({
      sections: [
        { start: 0, end: 2, label: "first" },
        { start: 2, end: 4, label: "second" },
      ],
    });
    expect(await own.native(pcm(4))).toEqual(await own(pcm(4)));
  });

  test("registerAnalyzer, catalog and createAnalyzer with the handle and with the name; ids stay <kind>/<name>", async () => {
    expect(catalog(sections)).toEqual([]);
    const info = { id: "sections/listed", kind: sections, name: "Listed", license: "MIT", sampleRate: "native" } as const;
    const make = () => defineAnalyzer(sections, { id: info.id, name: "Listed", license: "MIT", sampleRate: "native" }, () => ({ sections: [] }));
    registerAnalyzer(info, make);
    registerAnalyzer({ id: "sections/by-name", kind: "sections", name: "By name", license: "MIT", sampleRate: "native" }, () =>
      defineAnalyzer("sections", { id: "sections/by-name", name: "By name", license: "MIT", sampleRate: "native" }, () => ({ sections: [] })),
    );
    expect(catalog(sections).map((entry) => entry.id)).toEqual(["sections/listed", "sections/by-name"]);
    expect(catalog("sections")).toEqual(catalog(sections));
    expect(catalog(sections)[0].kind).toBe("sections");
    const built = await createAnalyzer("sections/listed", {} as { ort: OrtModule });
    expect(await built(pcm(1))).toEqual({ sections: [] });
    expect(() => defaultAnalyzerId(sections)).toThrow(RangeError);
    expect(() => registerAnalyzer({ ...info, id: "scalars/x" as never }, make)).toThrow(TypeError);
  });

  test("defineModelAnalyzer takes the handle", async () => {
    const analyzer = defineModelAnalyzer(
      sections,
      { id: "sections/model", name: "M", license: "MIT", sampleRate: 8000 },
      { load: () => 4, run: (model, audio) => ({ sections: [{ start: 0, end: audio.duration, label: `x${model}` }] }) },
    );
    expect(await analyzer(pcm(2))).toEqual({ sections: [{ start: 0, end: 2, label: "x4" }] });
  });

  test("an unregistered kind cannot be used: every function that takes a kind throws TypeError naming it", () => {
    const unknown = "never-registered" as never;
    const message = /Unknown analysis kind "never-registered"/;
    expect(() => normalizeAnalysis(unknown, {}, 1)).toThrow(message);
    expect(() => normalizeAnalysis(unknown, {}, 1)).toThrow(TypeError);
    expect(() => httpAnalyzer(unknown, { url: "https://x.example" })).toThrow(message);
    expect(() => staticAnalyzer(unknown, {} as never)).toThrow(message);
    expect(() => defineAnalyzer(unknown, { id: "never-registered/a", name: "a", license: "MIT", sampleRate: "native" }, () => ({}) as never)).toThrow(
      message,
    );
    expect(() =>
      defineModelAnalyzer(
        unknown,
        { id: "never-registered/a", name: "a", license: "MIT", sampleRate: "native" },
        { load: () => 0, run: () => ({}) as never },
      ),
    ).toThrow(message);
    expect(() =>
      registerAnalyzer({ id: "never-registered/a", kind: unknown, name: "a", license: "MIT", sampleRate: "native" }, (() => undefined) as never),
    ).toThrow(message);
    expect(() => catalog(unknown)).toThrow(message);
    expect(() => defaultAnalyzerId(unknown)).toThrow(message);
    // a look-alike object is not a handle
    expect(() => normalizeAnalysis({ kind: "never-registered" } as never, {}, 1)).toThrow(/neither a kind name nor a handle/);
  });

  test("registering a kind again replaces its gate for the old handle, the new one and the name; the catalog keeps its analyzers", async () => {
    const first = defineAnalysisKind("scalars", () => ({ level: 1, name: "first", marks: [] }));
    expect(normalizeAnalysis(first, {}, 1).name).toBe("first");
    const second = defineAnalysisKind("scalars", () => ({ level: 1, name: "second", marks: [] }));
    for (const ref of [first, second, "scalars" as const]) expect(normalizeAnalysis(ref, {}, 1).name).toBe("second");
    defineAnalysisKind("scalars", scalarsGate); // put the full gate back for the next tests
    expect(() => normalizeAnalysis(scalars, { level: 2, name: "n", marks: [] }, 1)).toThrow(AnalysisResultError);
  });

  test("a built-in kind cannot be replaced, and a bad name is refused", () => {
    for (const kind of ["onsets", "beats", "key", "loudness", "tags", "chords"] as const)
      expect(() => defineAnalysisKind(kind, (() => ({})) as never)).toThrow(`"${kind}" is a built-in analysis kind`);
    expect(() => defineAnalysisKind("" as never, (() => ({})) as never)).toThrow(TypeError);
    expect(() => defineAnalysisKind("a/b" as never, (() => ({})) as never)).toThrow(/without "\/"/);
    expect(() => defineAnalysisKind("x" as never, undefined as never)).toThrow(/gate must be a function/);
    // the built-in gate still works after the refusals
    expect(normalizeAnalysis("onsets", { times: [1] }, 2)).toEqual({ times: [1] });
  });
});

describe("GateContext", () => {
  const check = (raw: unknown, duration = 10) => normalizeAnalysis(scalars, raw, duration);
  const good = { level: 0.25, name: "n", marks: [2, 1, 1] };

  test("duration, number, string and times return the checked values", () => {
    expect(check(good)).toEqual({ level: 0.25, name: "n", marks: [1, 2] });
    const seen: number[] = [];
    defineAnalysisKind("sections", (raw, ctx) => {
      seen.push(ctx.duration);
      return gateOf(raw, ctx);
    });
    normalizeAnalysis(sections, { sections: [] }, 7.5);
    expect(seen).toEqual([7.5]);
    defineAnalysisKind("sections", gateOf);
  });

  test.each([
    ["number: not a number", { ...good, level: "1" }, "level", "must be a finite number"],
    ["number: NaN", { ...good, level: NaN }, "level", "must be a finite number"],
    ["number: below the range", { ...good, level: -0.1 }, "level", "must be at least 0"],
    ["number: above the range", { ...good, level: 1.1 }, "level", "must be at most 1"],
    ["fail: the gate's own rule", { ...good, level: 0.5 }, "level", "must not be exactly half"],
    ["string: not a string", { ...good, name: 4 }, "name", "must be a string"],
    ["times: not an array", { ...good, marks: 3 }, "marks", "must be an array of times in seconds"],
    ["times: past the end", { ...good, marks: [1, 11] }, "marks[1]", "must be within 0 and the audio duration (10 s)"],
    ["times: negative", { ...good, marks: [-1] }, "marks[0]", "must be within 0 and the audio duration (10 s)"],
    ["times: not finite", { ...good, marks: [Infinity] }, "marks[0]", "must be a finite number"],
  ])("%s", (_name, raw, field, problem) => {
    const error = failure(() => check(raw));
    expect(error).toMatchObject({ kind: "scalars", field });
    expect(error.message).toBe(`Analysis result for "scalars" is invalid: ${field} ${problem}.`);
  });

  test("an open range bound accepts anything on that side; number without a range checks only finiteness", () => {
    const open = defineAnalysisKind("scalars", (raw, ctx) => ({
      level: ctx.number("level", (raw as { level: unknown }).level, { min: 5 }),
      name: "",
      marks: [],
    }));
    expect(normalizeAnalysis(open, { level: 1e9 }, 1).level).toBe(1e9);
    expect(() => normalizeAnalysis(open, { level: 4 }, 1)).toThrow(/at least 5/);
    const free = defineAnalysisKind("scalars", (raw, ctx) => ({
      level: ctx.number("level", (raw as { level: unknown }).level),
      name: "",
      marks: [],
    }));
    expect(normalizeAnalysis(free, { level: -7 }, 1).level).toBe(-7);
    defineAnalysisKind("scalars", scalarsGate);
  });

  describe("spans", () => {
    test("rejects overlapping spans, names the later one by input position, and allows touching spans", () => {
      const spansOf = (value: unknown) => normalizeAnalysis(sections, { sections: value }, 10);
      const bad = failure(() =>
        spansOf([
          { start: 0, end: 4, label: "a" },
          { start: 4, end: 6, label: "b" },
          { start: 5, end: 8, label: "c" },
        ]),
      );
      expect(bad).toMatchObject({ kind: "sections", field: "sections[2].start" });
      expect(bad.message).toBe(
        'Analysis result for "sections" is invalid: sections[2].start must not overlap sections[1] (it ends at 6 s, this one starts at 5 s).',
      );
      // unsorted input: the position in the input is reported, not the sorted one
      expect(
        failure(() =>
          spansOf([
            { start: 5, end: 8, label: "c" },
            { start: 0, end: 6, label: "a" },
          ]),
        ),
      ).toMatchObject({ field: "sections[0].start" });
      // a span inside another one overlaps it too
      expect(
        failure(() =>
          spansOf([
            { start: 0, end: 9, label: "a" },
            { start: 2, end: 3, label: "b" },
          ]),
        ),
      ).toMatchObject({ field: "sections[1].start" });
      expect(
        spansOf([
          { start: 0, end: 4, label: "a" },
          { start: 4, end: 8, label: "b" },
        ]).sections,
      ).toHaveLength(2);
    });
    const spans = (value: unknown, duration = 10) => normalizeAnalysis(sections, { sections: value }, duration);
    test("returns fresh objects sorted by start, without extra fields", () => {
      const input = [
        { start: 4, end: 6, label: "b", extra: 1 },
        { start: 0, end: 4, label: "a" },
      ];
      const out = spans(input).sections;
      expect(out).toEqual([
        { start: 0, end: 4, label: "a" },
        { start: 4, end: 6, label: "b" },
      ]);
      expect(out[1]).not.toBe(input[0]);
      expect(spans([]).sections).toEqual([]);
      expect(spans([{ start: 0, end: 10, label: "all" }]).sections).toHaveLength(1);
    });
    test.each([
      ["not an array", "x", "sections", "must be an array of { start, end, label }"],
      ["an item that is not an object", [3], "sections[0]", "must be an object { start, end, label }"],
      ["a missing start", [{ end: 2, label: "a" }], "sections[0].start", "must be a finite number"],
      ["a non-finite end", [{ start: 0, end: NaN, label: "a" }], "sections[0].end", "must be a finite number"],
      ["a start before 0", [{ start: -1, end: 2, label: "a" }], "sections[0].start", "must be within 0 and the audio duration (10 s)"],
      ["an end past the duration", [{ start: 0, end: 11, label: "a" }], "sections[0].end", "must be within 0 and the audio duration (10 s)"],
      ["a start past the duration", [{ start: 12, end: 13, label: "a" }], "sections[0].start", "must be within 0 and the audio duration (10 s)"],
      ["an empty span", [{ start: 2, end: 2, label: "a" }], "sections[0].end", "must be after start"],
      ["an end before the start", [{ start: 3, end: 2, label: "a" }], "sections[0].end", "must be after start"],
      ["a missing label", [{ start: 0, end: 2 }], "sections[0].label", "must be a non-empty string"],
      ["an empty label", [{ start: 0, end: 2, label: "" }], "sections[0].label", "must be a non-empty string"],
      ["a blank label", [{ start: 0, end: 2, label: "   " }], "sections[0].label", "must be a non-empty string"],
      ["a label that is not a string", [{ start: 0, end: 2, label: 7 }], "sections[0].label", "must be a non-empty string"],
      [
        "the second span's label",
        [
          { start: 0, end: 2, label: "a" },
          { start: 2, end: 3, label: null },
        ],
        "sections[1].label",
        "must be a non-empty string",
      ],
    ])("rejects %s", (_name, value, field, problem) => {
      const error = failure(() => spans(value));
      expect(error).toMatchObject({ kind: "sections", field });
      expect(error.message).toBe(`Analysis result for "sections" is invalid: ${field} ${problem}.`);
    });
  });

  test("a gate that throws something else rejects with AnalysisResultError; the gate's own return is a fresh value", () => {
    const fragile = defineAnalysisKind("scalars", (raw) => ({ level: (raw as { a: { b: number } }).a.b, name: "", marks: [] }));
    const error = failure(() => normalizeAnalysis(fragile, null, 1));
    expect(error).toMatchObject({ kind: "scalars", field: "result" });
    expect(error.message).toMatch(/could not be checked/);
    defineAnalysisKind("scalars", scalarsGate);
  });

  test("normalizeAnalysis still checks the duration for a kind of your own", () => {
    expect(() => normalizeAnalysis(sections, { sections: [] }, -1)).toThrow(RangeError);
    expect(() => normalizeAnalysis(sections, { sections: [] }, NaN)).toThrow(RangeError);
  });
});
