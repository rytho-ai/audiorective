import { MeterMap } from "@audiorective/daw/project";
import { describe, expect, it } from "vitest";
import {
  TICKS_PER_BEAT,
  buildMeasureMap,
  buildMeasureMapFor,
  describeMeter,
  isThroughout,
  locate,
  measureAtBeat,
  measureAtTick,
  measureSpan,
  measureStarts,
  measuresSpan,
  meterText,
  supportedSignature,
  toBeats,
  toTicks,
  uniformMap,
} from "../src/score/meter";
import { planRange } from "../src/score/range";
import { playedToWritten, playbackOrder, unrollNotes } from "../src/score/repeats";

describe("ticks", () => {
  it("count 48 to a quarter note, so a sixteenth, an eighth and both triplets are whole ticks", () => {
    expect(TICKS_PER_BEAT).toBe(48);
    expect([0.25, 0.5, 1, 1 / 3, 2 / 3, 4].map(toTicks)).toEqual([12, 24, 48, 16, 32, 192]);
    expect(toBeats(72)).toBe(1.5);
  });
});

describe("measure map", () => {
  it("lays 4/4 out as four-beat measures of 192 ticks", () => {
    const map = uniformMap([4, 4], 8);
    expect(map.measures).toHaveLength(8);
    expect(map.totalBeats).toBe(32);
    expect(map.totalTicks).toBe(1536);
    expect(map.measures[3]).toMatchObject({
      index: 3,
      startBeat: 12,
      beats: 4,
      startTick: 576,
      ticks: 192,
      numerator: 4,
      denominator: 4,
      beatTicks: 48,
      compound: false,
    });
  });

  it.each([
    [[2, 4], 2, 96, 48, false],
    [[3, 4], 3, 144, 48, false],
    [[2, 2], 4, 192, 96, false],
    [[6, 8], 3, 144, 72, true],
    [[9, 8], 4.5, 216, 72, true],
    [[12, 8], 6, 288, 72, true],
    [[3, 8], 1.5, 72, 24, false],
    [[5, 4], 5, 240, 48, false],
  ] as const)("knows %j: %d beats, %d ticks, beat of %d ticks, compound %s", (sig, beats, ticks, beatTicks, compound) => {
    const m = uniformMap(sig, 1).measures[0];
    expect([m.beats, m.ticks, m.beatTicks, m.compound]).toEqual([beats, ticks, beatTicks, compound]);
  });

  it("starts a new measure where a change sits", () => {
    const map = buildMeasureMap([4, 4], [{ beat: 8, numerator: 3, denominator: 4 }], 6);
    expect(map.measures.map((m) => [m.startBeat, m.numerator + "/" + m.denominator])).toEqual([
      [0, "4/4"],
      [4, "4/4"],
      [8, "3/4"],
      [11, "3/4"],
      [14, "3/4"],
      [17, "3/4"],
    ]);
    expect(map.totalBeats).toBe(20);
    expect(map.measures[2].startTick).toBe(384);
  });

  it("cuts the measure a change falls inside, as the Project does", () => {
    const map = buildMeasureMap([4, 4], [{ beat: 6, numerator: 3, denominator: 4 }], 4);
    expect(map.measures.map((m) => [m.startBeat, m.beats])).toEqual([
      [0, 4],
      [4, 2],
      [6, 3],
      [9, 3],
    ]);
  });

  it("takes a change at beat 0 as the starting signature", () => {
    const map = buildMeasureMap([4, 4], [{ beat: 0, numerator: 6, denominator: 8 }], 2);
    expect(map.measures.map((m) => m.numerator + "/" + m.denominator)).toEqual(["4/4", "4/4"]);
    expect(buildMeasureMap([6, 8], [], 2).measures[1].startBeat).toBe(3);
  });

  it("agrees with the daw MeterMap on bar starts, for several changes", () => {
    const changes = [
      { beat: 8, numerator: 3, denominator: 4 },
      { beat: 17, numerator: 6, denominator: 8 },
      { beat: 26, numerator: 2, denominator: 2 },
    ];
    const daw = new MeterMap([4, 4], changes);
    const map = buildMeasureMap([4, 4], changes, 14);
    map.measures.forEach((m) => {
      expect(daw.barToBeat(m.index + 1)).toBeCloseTo(m.startBeat, 9);
      expect(daw.signatureAtBeat(m.startBeat)).toEqual([m.numerator, m.denominator]);
    });
    for (const beat of [0, 3.9, 8, 10.5, 16.9, 17, 19.9, 26, 30]) {
      const bar = daw.beatToBar(beat).bar;
      expect(measureAtBeat(map, beat)!.index + 1).toBe(bar);
    }
  });

  it("builds for a length in beats and stops at the measure that holds the end", () => {
    expect(buildMeasureMapFor([4, 4], [], 32).measures).toHaveLength(8);
    expect(buildMeasureMapFor([3, 4], [], 32).measures).toHaveLength(11); // 33 beats
    expect(buildMeasureMapFor([6, 8], [], 36).measures).toHaveLength(12);
    expect(buildMeasureMapFor([4, 4], [], 0).measures).toHaveLength(1);
  });

  it("finds a measure by beat or tick, and reads the beat in the meter's own unit", () => {
    const map = buildMeasureMap([4, 4], [{ beat: 8, numerator: 6, denominator: 8 }], 5);
    expect(measureAtBeat(map, 8)!.index).toBe(2);
    expect(measureAtBeat(map, 7.99)!.index).toBe(1);
    expect(measureAtTick(map, 384)!.index).toBe(2);
    expect(measureAtTick(map, 383)!.index).toBe(1);
    expect(measureAtBeat(map, -1)).toBeUndefined();
    expect(measureAtBeat(map, 999)!.index).toBe(4);
    // 1.5 quarter notes into 6/8 is one dotted-quarter beat
    expect(locate(map, 9.5)).toMatchObject({ beatInMeasure: 1.5, meterBeat: 1 });
    expect(locate(map, 5)!.meterBeat).toBe(1);
  });

  it("describes itself as the fewest changes, and in words", () => {
    const map = buildMeasureMap([4, 4], [{ beat: 8, numerator: 6, denominator: 8 }], 6);
    expect(describeMeter(map)).toEqual({ initial: [4, 4], changes: [{ beat: 8, numerator: 6, denominator: 8 }] });
    expect(meterText(map)).toBe("4/4, 6/8 from bar 3");
    expect(meterText(uniformMap([3, 4], 2))).toBe("3/4");
    expect(isThroughout(uniformMap([4, 4], 3), 4, 4)).toBe(true);
    expect(isThroughout(map, 4, 4)).toBe(false);
  });

  it("refuses a signature it cannot lay out", () => {
    expect(supportedSignature(4, 4)).toBe(true);
    expect(supportedSignature(4, 32)).toBe(false);
    expect(supportedSignature(0, 4)).toBe(false);
    expect(() => uniformMap([4, 32], 1)).toThrow(RangeError);
    expect(() => buildMeasureMap([4, 4], [{ beat: 4, numerator: 5, denominator: 3 }], 3)).toThrow(RangeError);
  });
});

describe("range rewrite and repeat helpers under a meter other than 4/4", () => {
  const map = buildMeasureMap([4, 4], [{ beat: 8, numerator: 3, denominator: 4 }], 6); // starts 0 4 8 11 14 17, ends 20

  it("gives the beat span of a measure or of several", () => {
    expect(measureSpan(map, 3)).toEqual([11, 14]);
    expect(measuresSpan(map, 2, 3)).toEqual([8, 14]);
    expect(measureStarts(map)).toEqual([0, 4, 8, 11, 14, 17]);
    expect(() => measureSpan(map, 6)).toThrow(RangeError);
  });

  it("rewrites exactly the notes of a 3/4 measure and leaves its neighbours", () => {
    const [from, to] = measureSpan(map, 3);
    const notes = [
      { id: "a", pitch: 60, start: 10.5, duration: 0.5 }, // last beat of measure 2 (3/4)
      { id: "b", pitch: 62, start: 11, duration: 1 },
      { id: "c", pitch: 64, start: 12, duration: 1 },
      { id: "d", pitch: 65, start: 13.5, duration: 0.5 },
      { id: "e", pitch: 67, start: 14, duration: 1 }, // first beat of the next measure
    ];
    const plan = planRange(notes, from, to, [
      { pitch: 62, start: 11, duration: 2 },
      { pitch: 69, start: 13, duration: 1 },
    ]);
    // b keeps its start and pitch, so it stays the same note with a new length; c and d are really gone
    expect(plan.keep.map((k) => [k.id, k.changed, k.duration])).toEqual([["b", true, 2]]);
    expect(plan.remove).toEqual(["c", "d"]);
    expect(plan.add).toEqual([{ pitch: 69, start: 13, duration: 1 }]);
  });

  it("maps the playhead through a repeat when measures differ in length", () => {
    const order = [2, 3, 3, 4];
    const starts = measureStarts(map);
    // played beats: bar 2 (4/4... measure index 2) is 3 long, measure 3 is 3 long (twice), measure 4 follows
    expect(playedToWritten(order, 4, 3, starts)).toEqual({ slot: 1, measure: 3, offset: 1, writtenBeat: 12 });
    expect(playedToWritten(order, 7.5, 3, starts)).toEqual({ slot: 2, measure: 3, offset: 1.5, writtenBeat: 12.5 });
    const last = playedToWritten(order, 9.2, 3, starts)!;
    expect([last.slot, last.measure]).toEqual([3, 4]);
    expect(last.writtenBeat).toBeCloseTo(14.2, 9);
  });

  it("unrolls notes by 3/4 measures", () => {
    const starts = measureStarts(map);
    const out = unrollNotes(
      [
        { start: 11, duration: 1 },
        { start: 13, duration: 2 },
      ],
      [3, 3],
      3,
      starts,
    );
    expect(out.map((n) => [n.start, n.duration])).toEqual([
      [0, 1],
      [2, 1],
      [3, 1],
      [5, 1],
    ]);
    // a plain run through the six measures unrolls to the same beats
    const plain = unrollNotes([{ start: 12, duration: 1 }], playbackOrder(map.measures.length, {}).order, 3, starts);
    expect(plain.map((n) => n.start)).toEqual([12]);
  });
});
