import { describe, expect, it } from "vitest";
import { builtinRegistry } from "../src/builtin";
import { compose, fitToDuration, layerClip, type LayerNote } from "../src/layers";
import { defineMark, emptyMarks, type Expression, type MarksData } from "../src/marks";

const BPS = 1.4;
// A mark of the test's own, to push a velocity past 1.
const loud = defineMark({
  id: "test.loud",
  attachTo: "note",
  data: { type: "object" },
  sound: (c) => new Map(c.instances.map((i) => [i.note, { velocity: 2 }])),
  describe: () => "loud",
});
const ENV = { registry: builtinRegistry().with(loud), beatsPerSecond: BPS };
const registry = ENV.registry;
type NoteMarks = Record<string, Record<string, Record<string, unknown>>>;
const marksOf = (notes: NoteMarks): MarksData => ({ ...emptyMarks(), notes });
const BEND2 = { "guitar.bend": { semitones: 2 } };
const BEND1 = { "guitar.bend": { semitones: 1 } };
const MANUAL: Expression = {
  pitch: [
    { time: 0, value: 0 },
    { time: 2, value: -50 },
  ],
};

const ACCENT = { accent: {} }; // velocity x 1.2
const STACCATO = { staccato: {} };

describe("layerClip, the pure rule", () => {
  const note = (id: string, start: number, expression?: Expression): LayerNote => ({
    id,
    pitch: 60,
    start,
    duration: 2,
    ...(expression ? { expression } : {}),
  });

  it("records the owning clip on every layer", () => {
    const r = layerClip({ clipId: "c1", notes: [note("a", 0)], marks: marksOf({ a: BEND1 }), registry, layers: {}, beatsPerSecond: BPS });
    expect(r.layers.a.clipId).toBe("c1");
    expect(r.layers.a.curve?.manual).toBeNull();
    expect(r.writes.get("a")?.pitch?.at(-1)?.value).toBe(100);
  });

  it("does not touch a record another clip owns", () => {
    const layers = { a: { clipId: "other", curve: { manual: null, wrote: "x" } } };
    const r = layerClip({ clipId: "c1", notes: [note("a", 0)], marks: marksOf({ a: BEND1 }), registry, layers, beatsPerSecond: BPS });
    expect(r.writes.size).toBe(0);
    expect(r.layers).toBe(layers);
  });

  it("returns the same layers object when nothing changed", () => {
    const first = layerClip({ clipId: "c1", notes: [note("a", 0)], marks: marksOf({ a: BEND1 }), registry, layers: {}, beatsPerSecond: BPS });
    const written = [note("a", 0, first.writes.get("a"))];
    const again = layerClip({ clipId: "c1", notes: written, marks: marksOf({ a: BEND1 }), registry, layers: first.layers, beatsPerSecond: BPS });
    expect(again.writes.size).toBe(0);
    expect(again.layers).toBe(first.layers);
  });

  it("fits a curve to the note: points past the end go, the value at the end stays", () => {
    const long: Expression = {
      pitch: [
        { time: 0, value: 0 },
        { time: 2, value: 100 },
      ],
    };
    expect(fitToDuration(long, 1)).toEqual({
      pitch: [
        { time: 0, value: 0 },
        { time: 1, value: 50 },
      ],
    });
    expect(fitToDuration(long, 2)).toBe(long);
  });

  it("writes a curve that fits a note shorter than the manual curve it keeps", () => {
    const short = { id: "a", pitch: 60, start: 0, duration: 1, expression: MANUAL };
    const r = layerClip({ clipId: "c1", notes: [short], marks: marksOf({ a: BEND2 }), registry, layers: {}, beatsPerSecond: BPS });
    expect(Math.max(...r.writes.get("a")!.pitch!.map((p) => p.time))).toBeLessThanOrEqual(1);
    expect(r.layers.a.curve?.manual).toBe(MANUAL); // the full curve stays as the base
  });

  it("adds pitch and multiplies gain", () => {
    const c = compose(
      { pitch: [{ time: 0, value: 100 }], gain: [{ time: 0, value: 0.5 }] },
      { pitch: [{ time: 0, value: 50 }], gain: [{ time: 0, value: 0.5 }] },
    )!;
    expect(c.pitch).toEqual([{ time: 0, value: 150 }]);
    expect(c.gain).toEqual([{ time: 0, value: 0.25 }]);
  });
});
describe("layerClip, velocity as a pure rule", () => {
  const vnote = (id: string, velocity: number): LayerNote => ({ id, pitch: 60, start: 0, duration: 2, velocity });

  it("keeps the base and what it wrote", () => {
    const r = layerClip({ clipId: "c1", notes: [vnote("a", 0.5)], marks: marksOf({ a: ACCENT }), registry, layers: {}, beatsPerSecond: BPS });
    expect(r.velocities.get("a")).toBeCloseTo(0.6, 4);
    expect(r.layers.a.velocity).toEqual({ base: 0.5, wrote: 0.6 });
    expect(r.layers.a.curve).toBeUndefined();
    expect(r.writes.size).toBe(0);
  });

  it("returns the same layers object when nothing changed", () => {
    const first = layerClip({ clipId: "c1", notes: [vnote("a", 0.5)], marks: marksOf({ a: ACCENT }), registry, layers: {}, beatsPerSecond: BPS });
    const again = layerClip({
      clipId: "c1",
      notes: [vnote("a", 0.6)],
      marks: marksOf({ a: ACCENT }),
      registry,
      layers: first.layers,
      beatsPerSecond: BPS,
    });
    expect(again.velocities.size).toBe(0);
    expect(again.layers).toBe(first.layers);
  });

  it("a staccato note changes the curve and not the velocity", () => {
    const r = layerClip({ clipId: "c1", notes: [vnote("a", 0.5)], marks: marksOf({ a: STACCATO }), registry, layers: {}, beatsPerSecond: BPS });
    expect(r.velocities.size).toBe(0);
    expect(r.writes.get("a")?.gain).toBeDefined();
    expect(r.layers.a.velocity).toBeUndefined();
  });
});

describe("a note's own timbre curve", () => {
  const timbre = [
    { time: 0, value: 0 },
    { time: 2, value: 1 },
  ];

  it("is cut to the note's length like the others", () => {
    expect(fitToDuration({ timbre }, 1)).toEqual({
      timbre: [
        { time: 0, value: 0 },
        { time: 1, value: 0.5 },
      ],
    });
  });

  it("stays on a note that marks give a curve to", () => {
    const gain = [{ time: 0, value: 0.5 }];
    expect(compose({ timbre }, { gain })).toEqual({ gain, timbre });
  });
});
