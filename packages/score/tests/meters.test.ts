import { describe, expect, it } from "vitest";
import { buildMeasureMap, type Signature, uniformMap } from "../src/meter";
import { layoutStaff, type SourceNote } from "../src/notation";

let next = 0;
const note = (pitch: number, start: number, duration: number): SourceNote => ({ id: `n${next++}`, pitch, start, duration });
/** One string per measure: "key:value[.][~]" per event, "r" for rests. Durations are the VexFlow codes. */
const show = (notes: SourceNote[], sig: Signature, measures = 1) =>
  layoutStaff(notes, uniformMap(sig, measures), {}).map((m) =>
    m.map((e) => (e.rest ? "r" : e.keys.map((k) => k.key).join("+")) + ":" + e.duration + (e.dots ? "." : "") + (e.tieNext ? "~" : "")).join(" "),
  );
const A = 69;

describe("layout rules by meter", () => {
  it("writes a completely empty measure as one whole-measure rest in every meter", () => {
    for (const sig of [
      [2, 4],
      [3, 4],
      [4, 4],
      [2, 2],
      [6, 8],
      [9, 8],
      [12, 8],
      [5, 4],
    ] as const)
      expect(show([], sig, 2)).toEqual(["r:w", "r:w"]);
  });

  describe("3/4: rests show every beat; a note on a beat may last whole beats or a beat and a half", () => {
    it("splits rests into quarter rests", () => {
      expect(show([note(A, 0, 1)], [3, 4])).toEqual(["a/4:q r:q r:q"]);
      expect(show([note(A, 2, 1)], [3, 4])).toEqual(["r:q r:q a/4:q"]);
    });
    it("writes two beats on a beat as a half note, on beat 1 or beat 2", () => {
      expect(show([note(A, 0, 2)], [3, 4])).toEqual(["a/4:h r:q"]);
      expect(show([note(A, 1, 2)], [3, 4])).toEqual(["r:q a/4:h"]);
    });
    it("keeps a dotted half on beat 1, the one value allowed to fill the bar", () => {
      expect(show([note(A, 0, 3)], [3, 4])).toEqual(["a/4:h."]);
    });
    it("writes a dotted quarter on a beat as one dotted quarter", () => {
      expect(show([note(A, 0, 1.5), note(A, 1.5, 0.5)], [3, 4])).toEqual(["a/4:q. a/4:8 r:q"]);
      expect(show([note(A, 1, 1.5), note(A, 2.5, 0.5)], [3, 4])).toEqual(["r:q a/4:q. a/4:8"]);
    });
    it("ties a note that starts off the beat to the beat, then writes the rest from there", () => {
      expect(show([note(A, 0.5, 2)], [3, 4])).toEqual(["r:8 a/4:8~ a/4:q. r:8"]);
    });
    it("splits a note at the bar line and ties it", () => {
      const [m1, m2] = layoutStaff([note(A, 2, 2)], uniformMap([3, 4], 2), {});
      expect(m1.at(-1)).toMatchObject({ duration: "q", tieNext: true, start: 96, measure: 0 });
      expect(m2[0]).toMatchObject({ duration: "q", tiedFrom: true, start: 144, measure: 1 });
    });
    it("keeps subdivisions of a beat", () => {
      expect(show([note(A, 0, 0.75), note(A, 0.75, 0.25), note(A, 1, 0.5), note(A, 1.5, 0.5)], [3, 4])).toEqual(["a/4:8. a/4:16 a/4:8 a/4:8 r:q"]);
    });
  });

  describe("2/4 and 2/2", () => {
    it("2/4: the half note is the whole bar; a dotted quarter sits on a beat", () => {
      expect(show([note(A, 0, 2)], [2, 4])).toEqual(["a/4:h"]);
      expect(show([note(A, 0, 1)], [2, 4])).toEqual(["a/4:q r:q"]);
      expect(show([note(A, 0, 1.5)], [2, 4])).toEqual(["a/4:q. r:8"]);
    });
    it("2/2: halves sit on the beats, only the whole note starts the bar", () => {
      expect(show([note(A, 0, 4)], [2, 2])).toEqual(["a/4:w"]);
      expect(show([note(A, 0, 2)], [2, 2])).toEqual(["a/4:h r:h"]);
      expect(show([note(A, 2, 2)], [2, 2])).toEqual(["r:h a/4:h"]);
      expect(show([note(A, 1, 2)], [2, 2])).toEqual(["r:q a/4:q~ a/4:q r:q"]);
      expect(show([note(A, 0, 3)], [2, 2])).toEqual(["a/4:h. r:q"]);
    });
  });

  describe("compound meters: the dotted quarter is the beat", () => {
    it("allows a dotted-quarter rest and a dotted half that fills 6/8", () => {
      expect(show([note(A, 0, 1.5)], [6, 8])).toEqual(["a/4:q. r:q."]);
      expect(show([note(A, 1.5, 1.5)], [6, 8])).toEqual(["r:q. a/4:q."]);
      expect(show([note(A, 0, 3)], [6, 8])).toEqual(["a/4:h."]);
    });
    it("splits a rest inside a beat into eighths and groups beats", () => {
      expect(show([note(A, 0, 0.5)], [6, 8])).toEqual(["a/4:8 r:8 r:8 r:q."]);
      expect(show([note(A, 0, 1), note(A, 1, 0.5)], [6, 8])).toEqual(["a/4:q a/4:8 r:q."]);
    });
    it("writes the quarter-eighth jig figure, and a quarter may start on the second eighth of a beat", () => {
      expect(show([note(A, 0, 1), note(A, 1, 0.5), note(A, 1.5, 1), note(A, 2.5, 0.5)], [6, 8])).toEqual(["a/4:q a/4:8 a/4:q a/4:8"]);
      expect(show([note(A, 0.5, 1)], [6, 8])).toEqual(["r:8 a/4:q r:q."]);
    });
    it("ties a note that would cross a beat onset instead of letting a value hide it", () => {
      expect(show([note(A, 1, 1)], [6, 8])).toEqual(["r:q a/4:8~ a/4:8 r:8 r:8"]);
    });
    it("writes two beats as a dotted quarter tied to an eighth, not a half note", () => {
      expect(show([note(A, 0, 2)], [6, 8])).toEqual(["a/4:q.~ a/4:8 r:8 r:8"]);
    });
    it("9/8 has no two-beat value; 12/8 allows a dotted half on a half-bar boundary and a dotted whole for the bar", () => {
      expect(show([note(A, 0, 4.5)], [9, 8])).toEqual(["a/4:q.~ a/4:q.~ a/4:q."]);
      expect(show([note(A, 0, 6)], [12, 8])).toEqual(["a/4:w."]);
      expect(show([note(A, 0, 3)], [12, 8])).toEqual(["a/4:h. r:q. r:q."]);
      expect(show([note(A, 3, 3)], [12, 8])).toEqual(["r:q. r:q. a/4:h."]);
      expect(show([note(A, 1.5, 3)], [12, 8])).toEqual(["r:q. a/4:q.~ a/4:q. r:q."]);
    });
  });

  describe("across a meter change", () => {
    const map = buildMeasureMap([4, 4], [{ beat: 8, numerator: 6, denominator: 8 }], 4); // 4/4, 4/4, 6/8, 6/8
    it("starts each measure's events at the right tick and lays each by its own meter", () => {
      const out = layoutStaff([note(A, 0, 1), note(A, 8, 1.5), note(A, 11, 0.5)], map, {});
      const view = out.map((m) => m.map((e) => [e.start, e.length, e.duration + (e.dots ? "." : ""), e.rest ? "r" : "n"]));
      expect(view).toEqual([
        [
          [0, 48, "q", "n"],
          [48, 48, "q", "r"],
          [96, 96, "h", "r"],
        ],
        [[192, 192, "w", "r"]],
        [
          [384, 72, "q.", "n"],
          [456, 72, "q.", "r"],
        ],
        [
          [528, 24, "8", "n"],
          [552, 24, "8", "r"],
          [576, 24, "8", "r"],
          [600, 72, "q.", "r"],
        ],
      ]);
    });
    it("ties a note across the change and re-splits it by the new meter", () => {
      // beats 7 to 10: one beat in 4/4 and two in 6/8
      const out = layoutStaff([note(A, 7, 3)], map, {});
      expect(out[1].at(-1)).toMatchObject({ duration: "q", tieNext: true, measure: 1 });
      expect(out[2][0]).toMatchObject({ start: 384, duration: "q", dots: 1, tiedFrom: true, tieNext: true });
      expect(out[2][1]).toMatchObject({ start: 456, duration: "8", tiedFrom: true, tieNext: false });
    });
  });

  it("quantizes to the 64th-note grid", () => {
    // 0.11 beat is 5.28 ticks: the nearest 64th point is tick 6, a 32nd after the beat
    expect(show([note(A, 0.11, 0.89)], [4, 4])).toEqual(["r:32 a/4:32~ a/4:16~ a/4:8 r:q r:h"]);
  });
});
