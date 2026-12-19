import { describe, expect, it } from "vitest";
import { builtinMarks, builtinRegistry } from "../src/score/builtin";
import { STACCATO_FRACTION } from "../src/score/articulation";
import {
  createMarkRegistry,
  defineMark,
  emptyMarks,
  sweepMarks,
  validateData,
  withNoteMark,
  withRangeMark,
  addPitch,
  multiplyGain,
} from "../src/score/marks";
import { at, note, soundFor } from "./helpers";

describe("defineMark and the registry", () => {
  it("every built-in mark goes through the socket: the five guitar techniques and the articulations", () => {
    expect(builtinMarks.map((m) => m.id)).toEqual(
      expect.arrayContaining(["guitar.bend", "guitar.slide", "guitar.legato", "guitar.pm", "guitar.vibrato", "staccato", "tenuto", "accent", "slur"]),
    );
    expect(builtinMarks.filter((m) => m.attachTo === "range").map((m) => m.id)).toContain("slur");
  });

  it("refuses a malformed definition and a duplicate id", () => {
    expect(() => defineMark({ id: "no good", attachTo: "note", data: { type: "object" }, describe: () => "" })).toThrow(RangeError);
    expect(() => defineMark({ id: "x", attachTo: "span" as never, data: { type: "object" }, describe: () => "" })).toThrow(RangeError);
    expect(() => createMarkRegistry([...builtinMarks, builtinMarks[0]])).toThrow(/twice/);
  });

  it("is a value: an app adds a mark to a copy and the original is unchanged", () => {
    const base = builtinRegistry();
    const custom = defineMark({ id: "app.fermata", attachTo: "note", data: { type: "object" }, describe: () => "fermata" });
    const mine = base.with(custom);
    expect(mine.get("app.fermata")).toBeDefined();
    expect(base.get("app.fermata")).toBeUndefined();
  });
});

describe("validateData", () => {
  const schema = defineMark({
    id: "t",
    attachTo: "note",
    data: {
      type: "object",
      properties: { n: { type: "integer", minimum: 1, maximum: 3 }, s: { type: "string", maxLength: 3 }, k: { type: "string", enum: ["a", "b"] } },
      required: ["n"],
    },
    describe: () => "",
  }).data;
  it("accepts good data and says what is wrong with bad data", () => {
    expect(validateData(schema, { n: 2, s: "ab", k: "a" })).toBeNull();
    expect(validateData(schema, {})).toMatch(/required/);
    expect(validateData(schema, { n: 4 })).toMatch(/at most 3/);
    expect(validateData(schema, { n: 1.5 })).toMatch(/integer/);
    expect(validateData(schema, { n: 1, s: "abcd" })).toMatch(/at most 3 characters/);
    expect(validateData(schema, { n: 1, k: "z" })).toMatch(/one of/);
    expect(validateData(schema, { n: 1, extra: 1 })).toMatch(/unknown property/);
    expect(validateData(schema, [])).toMatch(/object/);
  });
});

describe("combining contributions", () => {
  const n = note(60, 0, 2);
  it("pitch curves add", () => {
    const sum = addPitch([
      [
        { time: 0, value: 0 },
        { time: 2, value: 100 },
      ],
      [
        { time: 0, value: 50 },
        { time: 1, value: 50 },
        { time: 2, value: 0 },
      ],
    ])!;
    expect(at(sum, 1)).toBe(100);
    expect(at(sum, 2)).toBe(100);
  });

  it("gain curves multiply", () => {
    const product = multiplyGain([[{ time: 0, value: 0.5 }], [{ time: 0, value: 0.5 }]])!;
    expect(product).toEqual([{ time: 0, value: 0.25 }]);
  });

  it("staccato and palm mute on one note: both gain curves apply, multiplied", () => {
    const only = soundFor([n], { [n.id]: { staccato: {} } }).get(n.id)!.expression!.gain!;
    const both = soundFor([n], { [n.id]: { staccato: {}, "guitar.pm": {} } }).get(n.id)!.expression!.gain!;
    expect(at(both, 1.5)).toBeCloseTo(0, 6); // staccato has silenced it
    expect(at(both, 0.1)).toBeLessThan(at(only, 0.1)!); // palm mute has already damped it
    expect(at(both, 0.1)).toBeGreaterThan(0);
  });

  it("an app's own mark can add pitch, gain and velocity, and they combine with the built-in ones", () => {
    const wobble = defineMark({
      id: "app.wobble",
      attachTo: "note",
      data: { type: "object" },
      sound: (c) =>
        new Map(
          c.instances.map((i) => [
            i.note,
            {
              pitch: [{ time: 0, value: 25 }],
              gain: [{ time: 0, value: 0.5 }],
              velocity: 0.5,
            },
          ]),
        ),
      describe: () => "wobble",
    });
    const registry = builtinRegistry().with(wobble);
    const s = soundFor([n], { [n.id]: { "app.wobble": {}, "guitar.bend": { semitones: 1 }, accent: {} } }, { registry }).get(n.id)!;
    expect(at(s.expression?.pitch, 2)).toBe(125); // bend 100 + wobble 25
    expect(s.velocity).toBeCloseTo(0.6, 6); // 0.5 x 1.2
    expect(s.expression?.gain).toEqual([{ time: 0, value: 0.5 }]);
  });

  it("a mark without a sound, or one the registry does not know, changes nothing", () => {
    expect(soundFor([n], { [n.id]: { tenuto: {}, "app.nope": {} } }).size).toBe(0);
  });
});

describe("articulations", () => {
  const n = note(60, 0, 2);
  it("staccato silences the note after about half its length and leaves the duration alone", () => {
    const s = soundFor([n], { [n.id]: { staccato: {} } }).get(n.id)!;
    const gain = s.expression!.gain!;
    expect(STACCATO_FRACTION).toBe(0.5);
    expect(at(gain, 0.9)).toBe(1);
    expect(at(gain, 1)).toBe(1);
    expect(at(gain, 1.1)).toBe(0);
    expect(at(gain, 2)).toBe(0);
    expect(gain.at(-1)!.time).toBe(2); // the curve ends with the note
    expect(s.velocity).toBeUndefined();
  });

  it("accent is a velocity multiplier of 1.2 and no curve", () => {
    expect(soundFor([n], { [n.id]: { accent: {} } }).get(n.id)).toEqual({ velocity: 1.2 });
  });

  it("tenuto and slur do not change the sound", () => {
    const m = note(62, 2, 1);
    expect(soundFor([n, m], { [n.id]: { tenuto: {} } }, { ranges: [{ mark: "slur", from: n.id, to: m.id, data: {} }] }).size).toBe(0);
  });
});

describe("mark data", () => {
  it("sets and clears note marks and range marks without touching the original", () => {
    const empty = emptyMarks();
    const one = withNoteMark(empty, ["a", "b"], "staccato", {});
    expect(empty.notes).toEqual({});
    expect(Object.keys(one.notes)).toEqual(["a", "b"]);
    expect(withNoteMark(one, ["a"], "staccato", null).notes).toEqual({ b: { staccato: {} } });
    const ranged = withRangeMark(one, "slur", "a", "b", {});
    expect(withRangeMark(ranged, "slur", "a", "b", {}).ranges).toHaveLength(1); // the same range is replaced
    expect(withRangeMark(ranged, "slur", "a", "b", null).ranges).toHaveLength(0);
  });

  it("sweeps a range when either end goes, and note marks of notes that went", () => {
    const marks = withRangeMark(withNoteMark(emptyMarks(), ["a", "c"], "staccato", {}), "slur", "a", "b", {});
    expect(sweepMarks(marks, () => true).marks).toBe(marks);
    const noB = sweepMarks(marks, (id) => id !== "b");
    expect(noB.marks.ranges).toEqual([]);
    expect(Object.keys(noB.marks.notes)).toEqual(["a", "c"]);
    const noA = sweepMarks(marks, (id) => id !== "a");
    expect(noA.marks.ranges).toEqual([]);
    expect(Object.keys(noA.marks.notes)).toEqual(["c"]);
    expect(noA.dropped).toBe(2);
  });
});
