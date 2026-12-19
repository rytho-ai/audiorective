import { describe, expect, it } from "vitest";
import { type Signature, uniformMap } from "../src/meter";
import { layoutStaff, type SourceNote, type WrittenEvent } from "../src/notation";
import { findGroups } from "../src/tuplets";

let next = 0;
const A = 69;
const note = (start: number, duration: number, pitch = A): SourceNote => ({ id: `n${next++}`, pitch, start, duration });
const T = 1 / 3;
/** One string per measure: "key:value" per event; a triplet member is written "key:value*" and its group is in `groups`. */
const show = (notes: SourceNote[], sig: Signature = [4, 4], measures = 1) =>
  layoutStaff(notes, uniformMap(sig, measures), {}).map((m) =>
    m
      .map(
        (e) =>
          (e.rest ? "r" : e.keys.map((k) => k.key).join("+")) +
          ":" +
          e.duration +
          (e.dots ? "." : "") +
          (e.tuplet ? "*" : "") +
          (e.tieNext ? "~" : ""),
      )
      .join(" "),
  );
const events = (notes: SourceNote[], sig: Signature = [4, 4], measures = 1): WrittenEvent[] =>
  layoutStaff(notes, uniformMap(sig, measures), {}).flat();

describe("triplet layout", () => {
  it("writes three notes on thirds of a beat as an eighth triplet", () => {
    const list = events([note(0, T), note(T, T), note(2 * T, T), note(1, 1)]);
    expect(list.map((e) => [e.start, e.length, e.duration, e.rest, !!e.tuplet])).toEqual([
      [0, 16, "8", false, true],
      [16, 16, "8", false, true],
      [32, 16, "8", false, true],
      [48, 48, "q", false, false],
      [96, 96, "h", true, false],
    ]);
    expect(list[0].tuplet).toEqual({ actual: 3, normal: 2, id: "t0" });
    expect(new Set(list.slice(0, 3).map((e) => e.tuplet!.id)).size).toBe(1);
  });

  it("writes three notes in a half note as a quarter triplet", () => {
    const list = events([note(0, 2 * T), note(2 * T, 2 * T), note(4 * T, 2 * T)]);
    expect(list.slice(0, 3).map((e) => [e.start, e.length, e.duration, e.tuplet?.id])).toEqual([
      [0, 32, "q", "t0"],
      [32, 32, "q", "t0"],
      [64, 32, "q", "t0"],
    ]);
    expect(list[3]).toMatchObject({ start: 96, duration: "h", rest: true });
    expect(list[3].tuplet).toBeUndefined();
  });

  it("writes three notes in an eighth as a sixteenth triplet", () => {
    const list = events([note(0, 1 / 6), note(1 / 6, 1 / 6), note(2 / 6, 1 / 6)]);
    expect(list.slice(0, 3).map((e) => [e.start, e.length, e.duration, e.tuplet?.id])).toEqual([
      [0, 8, "16", "t0"],
      [8, 8, "16", "t0"],
      [16, 8, "16", "t0"],
    ]);
  });

  it("keeps a group's rests in the group, rests of two units included", () => {
    expect(show([note(0, T), note(2 * T, T)])).toEqual(["a/4:8* r:8* a/4:8* r:q r:h"]);
    const list = events([note(2 * T, T)]);
    expect(list.slice(0, 2).map((e) => [e.start, e.length, e.duration, e.rest])).toEqual([
      [0, 32, "q", true],
      [32, 16, "8", false],
    ]);
    expect(list[0].tuplet).toEqual(list[1].tuplet);
  });

  it("writes a member twice the unit as a quarter in an eighth triplet", () => {
    const list = events([note(0, 2 * T), note(2 * T, T)]);
    expect(list.slice(0, 2).map((e) => [e.start, e.length, e.duration])).toEqual([
      [0, 32, "q"],
      [32, 16, "8"],
    ]);
    expect(list[0].tuplet?.id).toBe(list[1].tuplet?.id);
  });

  it("ties a straight note into a triplet, and a triplet out to a straight note", () => {
    expect(show([note(0, 1 + T), note(1 + 2 * T, T)])).toEqual(["a/4:q~ a/4:8* r:8* a/4:8* r:h"]);
    // a note out of the group: starts on the last third of the beat, runs on as a straight eighth
    const list = events([note(2 * T, T + 0.5)]);
    expect(list.slice(0, 4).map((e) => [e.start, e.duration, e.rest, e.tieNext, e.tiedFrom, !!e.tuplet])).toEqual([
      [0, "q", true, false, false, true],
      [32, "8", false, true, false, true],
      [48, "8", false, false, true, false],
      [72, "8", true, false, false, false],
    ]);
  });

  it("writes a triplet next to straight sixteenths", () => {
    const sixteenths = [0, 0.25, 0.5, 0.75].map((s) => note(s, 0.25));
    const list = events([...sixteenths, note(1, T), note(1 + T, T), note(1 + 2 * T, T)]);
    expect(list.map((e) => [e.start, e.length, e.duration, !!e.tuplet])).toEqual([
      [0, 12, "16", false],
      [12, 12, "16", false],
      [24, 12, "16", false],
      [36, 12, "16", false],
      [48, 16, "8", true],
      [64, 16, "8", true],
      [80, 16, "8", true],
      [96, 96, "h", false],
    ]);
  });

  it("writes a sixteenth triplet in an eighth beside a straight eighth", () => {
    const list = events([note(0, 0.5), note(0.5, 1 / 6), note(0.5 + 1 / 6, 1 / 6), note(0.5 + 2 / 6, 1 / 6)]);
    expect(list.slice(0, 4).map((e) => [e.start, e.length, e.duration, e.tuplet?.id])).toEqual([
      [0, 24, "8", undefined],
      [24, 8, "16", "t24"],
      [32, 8, "16", "t24"],
      [40, 8, "16", "t24"],
    ]);
  });

  it("gives every group its own id within a staff", () => {
    const list = events([
      note(0, T),
      note(T, T),
      note(2 * T, T),
      note(1, T),
      note(1 + T, T),
      note(1 + 2 * T, T),
      note(2, 2 * T),
      note(2 + 2 * T, 2 * T),
      note(2 + 4 * T, 2 * T),
    ]);
    const ids = new Set(list.filter((e) => e.tuplet).map((e) => e.tuplet!.id));
    expect([...ids].sort()).toEqual(["t0", "t48", "t96"]);
  });
});

describe("triplet quantization rule", () => {
  const groups = (starts: number[], ends: number[] = [], sig: Signature = [4, 4]) =>
    findGroups(
      uniformMap(sig, 2),
      [...starts, ...ends].map((b) => b * 48),
    );
  it("marks only points within 1.4 ticks of a triplet lattice and nearer to it than to the 64th grid", () => {
    expect(groups([0, T])).toEqual([{ start: 0, end: 48, unit: 16 }]);
    // 0.11 beat is 5.28 ticks: nearest to the straight grid (tick 6), 1.28 ticks from a 32nd-triplet point
    expect(groups([0.11, 0.5])).toEqual([]);
    // a human a little off a third still reads as a triplet
    expect(groups([0, T + 0.02])).toEqual([{ start: 0, end: 48, unit: 16 }]);
    expect(groups([0, T + 0.1])).toEqual([]);
  });
  it("chooses the quarter triplet only when every point of the half note is on its lattice", () => {
    expect(groups([0, 2 * T, 4 * T], [2])).toEqual([{ start: 0, end: 96, unit: 32 }]);
    // a lone quarter-triplet note and an eighth boundary at beat 2: eighth triplet instead
    expect(groups([0], [2 * T, 1])).toEqual([{ start: 0, end: 48, unit: 16 }]);
  });
  it("falls to sixteenth triplets only in the eighths that hold a marked point", () => {
    expect(groups([0, 0.5, 0.5 + 1 / 6, 0.5 + 2 / 6], [1])).toEqual([{ start: 24, end: 48, unit: 8 }]);
  });
  it("snaps straight points off any triplet to the 64th grid", () => {
    const list = events([note(0.11, 0.89)]);
    expect(list[1]).toMatchObject({ start: 6, length: 6, rest: false });
    expect(list.some((e) => e.tuplet)).toBe(false);
  });
  it("writes a sixteenth triplet in the last eighth of a 3/8 bar, which is only half a beat", () => {
    const list = events([note(1, 1 / 6), note(1 + 1 / 6, 1 / 6), note(1 + 2 / 6, 1 / 6)], [3, 8]);
    expect(list.slice(-3).map((e) => [e.start, e.length, e.duration, !!e.tuplet])).toEqual([
      [48, 8, "16", true],
      [56, 8, "16", true],
      [64, 8, "16", true],
    ]);
  });
  it("writes no triplet in a compound meter", () => {
    const list = events([note(0, T), note(T, T), note(2 * T, T)], [6, 8]);
    expect(list.some((e) => e.tuplet)).toBe(false);
  });
  it("writes a quarter triplet only where a half note fits the measure", () => {
    expect(groups([0, 2 * T, 4 * T], [2], [3, 4])).toEqual([{ start: 0, end: 96, unit: 32 }]);
    // beat 3 of 3/4 has only one beat left: eighth triplets there, even for points that would suit a quarter triplet
    expect(findGroups(uniformMap([3, 4], 1), [96, 128, 144])).toEqual([{ start: 96, end: 144, unit: 16 }]);
  });
});
