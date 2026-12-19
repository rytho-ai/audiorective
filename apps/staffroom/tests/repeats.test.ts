import { describe, expect, it } from "vitest";
import {
  MAX_PLAYED_MEASURES,
  playbackOrder,
  playedToWritten,
  unrollNotes,
  type MeasureMarks,
  type ProblemCode,
  type RepeatMarks,
} from "../src/score/repeats";

/** Marks for the cases below. Measure indexes are 0-based; music21 numbers measures from 1. */
const S: MeasureMarks = { startRepeat: true };
const E = (times?: number): MeasureMarks => ({ endRepeat: times === undefined ? {} : { times } });
const merge = (...parts: MeasureMarks[]): MeasureMarks => Object.assign({}, ...parts);
const V = (passes: number[], measures?: number): MeasureMarks => ({ volta: measures === undefined ? { passes } : { passes, measures } });
const order = (n: number, marks: RepeatMarks, repeatsAfterJump = false) => playbackOrder(n, marks, { repeatsAfterJump }).order;
const codes = (n: number, marks: RepeatMarks) => playbackOrder(n, marks).problems.map((p) => p.code);

// Cases below cite music21's test/test_repeat.py (BSD-3-Clause) and repeat.py as expected expansions.
describe("repeat bars (music21 cases)", () => {
  it("two repeat bars in a row (test_repeat.py:255 testExpandRepeatA, first part)", () => {
    expect(order(2, { 0: merge(S, E()), 1: merge(S, E()) })).toEqual([0, 0, 1, 1]);
  });
  it("two repeat bars with a plain bar between (test_repeat.py:255 testExpandRepeatA, second part)", () => {
    expect(order(3, { 0: merge(S, E()), 2: merge(S, E()) })).toEqual([0, 0, 1, 2, 2]);
  });
  it("an end repeat with no start goes back to the beginning (test_repeat.py:371 testExpandRepeatD)", () => {
    expect(order(4, { 1: E() })).toEqual([0, 1, 0, 1, 2, 3]);
  });
  it("an end repeat without a start, three bars in (repeat.py:1366 processInnermostRepeatBars doctest)", () => {
    expect(order(5, { 1: E() })).toEqual([0, 1, 0, 1, 2, 3, 4]);
  });
  it("default count is two (test_repeat.py:397 testExpandRepeatE)", () => {
    expect(order(3, { 1: merge(S, E()) })).toEqual([0, 1, 1, 2]);
  });
  it("count 1 is no repeat (test_repeat.py:397 testExpandRepeatE, rb.times = 1)", () => {
    expect(order(3, { 1: merge(S, E(1)) })).toEqual([0, 1, 2]);
  });
  it("count 4 plays the section four times (test_repeat.py:397 testExpandRepeatE, rb.times = 4)", () => {
    expect(order(3, { 1: merge(S, E(4)) })).toEqual([0, 1, 1, 1, 1, 2]);
  });
  it("count 3 (repeat.py:670 Expander doctest, measures 2, 2a, 2b)", () => {
    expect(order(3, { 1: merge(S, E(3)) })).toEqual([0, 1, 1, 1, 2]);
  });
  it("two sections, counts 3 and 2 (repeat.py:795 measureMap doctest: [0, 1, 1, 1, 2, 3, 3, 4])", () => {
    expect(order(5, { 1: merge(S, E(3)), 3: merge(S, E(2)) })).toEqual([0, 1, 1, 1, 2, 3, 3, 4]);
  });
});

describe("volta endings (music21 cases)", () => {
  it("endings [1,2] then [3] with no start repeat (test_repeat.py:1411 testRepeatEndingsG)", () => {
    // C D E C D E C F G
    expect(order(5, { 1: V([1, 2], 2), 2: E(), 3: V([3]) })).toEqual([0, 1, 2, 0, 1, 2, 0, 3, 4]);
  });
  it("endings [1,2] [3] [4] with an end repeat on [3] (test_repeat.py:1451 testRepeatEndingsH)", () => {
    // C D E C D E C F C G A B C
    expect(order(8, { 1: V([1, 2], 2), 2: E(), 3: merge(V([3]), E()), 4: V([4]) })).toEqual([0, 1, 2, 0, 1, 2, 0, 3, 0, 4, 5, 6, 7]);
  });
  it("two groups of endings, the second with a start repeat (test_repeat.py:1495 testRepeatEndingsI)", () => {
    // C D E C D E C F G A G A G A G B G C; the end repeat on the last ending [3] of the first group changes nothing
    const marks: RepeatMarks = {
      1: V([1, 2], 2),
      2: E(),
      3: merge(V([3]), E()),
      4: S,
      5: merge(V([1, 2, 3]), E()),
      6: merge(V([4]), E()),
      7: V([5]),
    };
    expect(order(8, marks)).toEqual([0, 1, 2, 0, 1, 2, 0, 3, 4, 5, 4, 5, 4, 5, 4, 6, 4, 7]);
  });
  it("endings [1] and [2] are coherent when numbered in order (test_repeat.py:1166 testRepeatEndingsB)", () => {
    expect(codes(5, { 1: V([1], 2), 2: E(), 3: merge(V([2]), E()) })).toEqual([]);
  });
  it("a numbering gap is a problem (test_repeat.py:1166 testRepeatEndingsB, rb2.number = 30)", () => {
    expect(codes(5, { 1: V([1], 2), 2: E(), 3: merge(V([30]), E()) })).toEqual(["volta-numbering-gap"]);
  });
  it("endings numbered out of order are a problem (test_repeat.py:1166 testRepeatEndingsB, numbers swapped)", () => {
    expect(codes(5, { 1: V([2], 2), 2: E(), 3: merge(V([1]), E()) })).toContain("volta-out-of-order");
  });
  it("one ending with no end repeat is a problem, with it is fine (test_repeat.py:1256 testRepeatEndingsC)", () => {
    expect(codes(5, { 1: V([1], 2) })).toEqual(["volta-no-end-repeat"]);
    expect(codes(5, { 1: V([1], 2), 2: E() })).toEqual([]);
    expect(order(5, { 1: V([1], 2), 2: E() })).toEqual([0, 1, 2, 0, 3, 4]); // pass 2 skips the ending
  });
  it("the last ending needs no end repeat (test_repeat.py:1256 testRepeatEndingsC)", () => {
    expect(codes(5, { 1: V([1], 2), 2: E(), 3: V([2]) })).toEqual([]);
  });
  it("overlapping endings are a problem (test_repeat.py:1292 testRepeatEndingsD)", () => {
    expect(codes(5, { 1: V([1], 2), 2: merge(V([2]), E()), 3: E() })).toContain("volta-overlap");
  });
});

describe("jumps (music21 cases)", () => {
  const dc = (kind: MeasureMarks["jump"], at: number, rest: RepeatMarks = {}) => ({ ...rest, [at]: merge(rest[at] ?? {}, { jump: kind }) });

  it("D.C. plays on to the end (test_repeat.py:725 testExpandRepeatExpressionB)", () => {
    expect(order(4, dc("dc", 2))).toEqual([0, 1, 2, 0, 1, 2, 3]);
  });
  it("D.C. al Fine stops at Fine (test_repeat.py:782 testExpandRepeatExpressionC)", () => {
    expect(order(4, dc("dcAlFine", 2, { 1: { fine: true } }))).toEqual([0, 1, 2, 0, 1]);
  });
  it("D.C. al Coda jumps from To Coda to Coda (test_repeat.py:810 testExpandRepeatExpressionD)", () => {
    expect(order(5, dc("dcAlCoda", 2, { 1: { toCoda: true }, 3: { coda: true } }))).toEqual([0, 1, 2, 0, 1, 3, 4]);
  });
  it("D.S. (test_repeat.py:834 testExpandRepeatExpressionE)", () => {
    expect(order(4, dc("ds", 2, { 1: { segno: true } }))).toEqual([0, 1, 2, 1, 2, 3]);
  });
  it("D.S. al Fine (test_repeat.py:863 testExpandRepeatExpressionF)", () => {
    expect(order(5, dc("dsAlFine", 3, { 1: { segno: true }, 2: { fine: true } }))).toEqual([0, 1, 2, 3, 1, 2]);
  });
  it("D.S. al Coda, Segno and To Coda on one measure (test_repeat.py:890 testExpandRepeatExpressionG)", () => {
    const marks = dc("dsAlCoda", 3, { 1: { segno: true, toCoda: true }, 5: { coda: true } });
    expect(order(7, marks)).toEqual([0, 1, 2, 3, 1, 5, 6]);
  });
  it("repeats are not taken after a D.C. by default (test_repeat.py:919 testExpandRepeatExpressionH)", () => {
    const marks = dc("dc", 3, { 2: merge(S, E()) });
    expect(order(5, marks)).toEqual([0, 1, 2, 2, 3, 0, 1, 2, 3, 4]);
  });
  it("repeatsAfterJump takes them again (test_repeat.py:919 testExpandRepeatExpressionH, repeatAfterJump = True)", () => {
    const marks = dc("dc", 3, { 2: merge(S, E()) });
    expect(order(5, marks, true)).toEqual([0, 1, 2, 2, 3, 0, 1, 2, 2, 3, 4]);
  });
  it("D.C. al Coda with a repeat on the jump measure (test_repeat.py:954 testExpandRepeatExpressionI)", () => {
    const marks = dc("dcAlCoda", 2, { 1: { toCoda: true }, 2: merge(S, E()), 4: { coda: true } });
    expect(order(5, marks)).toEqual([0, 1, 2, 2, 0, 1, 4]);
  });
  it("D.S. al Coda with a repeat on the jump measure (test_repeat.py:1002 testExpandRepeatExpressionJ)", () => {
    const marks = dc("dsAlCoda", 2, { 0: { segno: true }, 1: { toCoda: true }, 2: merge(S, E()), 4: { coda: true } });
    expect(order(5, marks)).toEqual([0, 1, 2, 2, 0, 1, 4]);
  });
  it("D.C. al Fine without a Fine is not coherent (test_repeat.py:782 testExpandRepeatExpressionA)", () => {
    const r = playbackOrder(4, dc("dcAlFine", 2));
    expect(r.problems).toEqual([{ measure: 2, code: "fine-missing", message: expect.any(String) }]);
    expect(r.order).toEqual([0, 1, 2, 3]);
  });
  it("D.S. al Coda without a Segno is not coherent (test_repeat.py:782 testExpandRepeatExpressionA)", () => {
    expect(codes(2, dc("dsAlCoda", 0))).toEqual(expect.arrayContaining(["segno-missing", "to-coda-missing", "coda-missing"]));
  });
  it("a D.C. together with a D.S. is not coherent (test_repeat.py:782 testExpandRepeatExpressionA)", () => {
    const marks: RepeatMarks = { 0: { jump: "dcAlFine" }, 1: { jump: "dsAlCoda" } };
    const r = playbackOrder(2, marks);
    expect(r.problems.map((p) => p.code)).toContain("multiple-jumps");
    expect(r.order).toEqual([0, 1]);
  });
});

describe("problems", () => {
  const safe = (n: number, marks: RepeatMarks, code: ProblemCode) => {
    const r = playbackOrder(n, marks);
    expect(r.problems.map((p) => p.code)).toContain(code);
    expect(r.order.every((m) => Number.isInteger(m) && m >= 0 && m < n)).toBe(true);
    return r;
  };

  it("bad measure count", () => {
    expect(playbackOrder(-1, {})).toEqual({ order: [], problems: [{ measure: -1, code: "bad-measure-count", message: expect.any(String) }] });
    expect(playbackOrder(2.5, {}).problems[0].code).toBe("bad-measure-count");
  });
  it("no marks and zero measures", () => {
    expect(playbackOrder(3, {})).toEqual({ order: [0, 1, 2], problems: [] });
    expect(playbackOrder(0, {})).toEqual({ order: [], problems: [] });
  });
  it("bad measure key and out of range", () => {
    safe(2, { x: S, 9: E() } as RepeatMarks, "bad-measure-key");
    expect(safe(2, { 9: E(), "-1": S }, "measure-out-of-range").order).toEqual([0, 1]);
  });
  it("bad repeat count falls back to 2", () => {
    const r = safe(2, { 0: E(0) }, "bad-repeat-count");
    expect(r.order).toEqual([0, 0, 1]);
    safe(2, { 0: E(1.5) }, "bad-repeat-count");
  });
  it("nested repeats ignore the inner start", () => {
    const r = safe(4, { 0: S, 1: S, 2: E() }, "nested-repeat");
    expect(r.order).toEqual([0, 1, 2, 0, 1, 2, 3]);
  });
  it("start and end repeats inside a volta", () => {
    safe(5, { 1: merge(V([1], 3), S), 3: E() }, "start-repeat-inside-volta");
    const r = safe(5, { 1: merge(V([1], 3), E()), 3: E() }, "end-repeat-inside-volta");
    expect(r.order.length).toBeGreaterThan(0);
  });
  it("volta passes", () => {
    safe(3, { 1: V([]) }, "volta-bad-passes");
    safe(3, { 1: V([0]) }, "volta-bad-passes");
    safe(3, { 1: V([1.5]) }, "volta-bad-passes");
    expect(safe(3, { 1: { volta: {} as never } }, "volta-bad-passes").order).toEqual([0, 1, 2]);
  });
  it("volta out of range", () => {
    safe(3, { 1: V([1], 5) }, "volta-out-of-range");
    safe(3, { 1: V([1], 0) }, "volta-out-of-range");
  });
  it("overlapping voltas keep the first", () => {
    safe(5, { 1: V([1], 2), 2: merge(V([2]), E()), 3: E() }, "volta-overlap");
  });
  it("a gap or disorder drops the group and plays straight past the endings", () => {
    // the endings are ignored (all their measures play); the end repeat stays an ordinary one
    const r = safe(5, { 1: merge(V([1]), E()), 2: merge(V([3]), E()) }, "volta-numbering-gap");
    expect(r.order).toEqual([0, 1, 0, 1, 2, 2, 3, 4]);
    safe(5, { 1: merge(V([2]), E()), 2: merge(V([1]), E()) }, "volta-out-of-order");
  });
  it("a volta without its end repeat is dropped", () => {
    const r = safe(4, { 1: V([1]), 2: V([2]) }, "volta-no-end-repeat");
    expect(r.order).toEqual([0, 1, 2, 3]);
  });
  it("jump problems", () => {
    safe(3, { 1: { jump: "ds" } }, "segno-missing");
    safe(3, { 0: { jump: "ds" }, 2: { segno: true } }, "segno-after-jump");
    safe(3, { 0: { segno: true }, 1: { segno: true }, 2: { jump: "ds" } }, "segno-duplicate");
    safe(3, { 0: { fine: true }, 1: { fine: true }, 2: { jump: "dcAlFine" } }, "fine-duplicate");
    safe(3, { 1: { coda: true }, 2: { coda: true } }, "coda-duplicate");
    safe(3, { 1: { toCoda: true }, 2: { toCoda: true } }, "to-coda-duplicate");
    safe(3, { 2: { jump: "dcAlCoda" }, 1: { coda: true } }, "to-coda-missing");
    safe(3, { 2: { jump: "dcAlCoda" }, 1: { toCoda: true } }, "coda-missing");
    safe(4, { 3: { jump: "dcAlCoda" }, 2: { toCoda: true }, 1: { coda: true } }, "coda-before-to-coda");
    safe(5, { 0: { toCoda: true }, 1: { segno: true }, 2: { jump: "dsAlCoda" }, 4: { coda: true } }, "to-coda-before-target");
    safe(5, { 0: { fine: true }, 1: { segno: true }, 2: { jump: "dsAlFine" } }, "fine-before-target");
    safe(3, { 1: { jump: "da capo" as never } }, "unknown-jump");
  });
  it("a broken jump is ignored, repeats still play", () => {
    expect(order(3, { 0: merge(S, E()), 2: { jump: "dcAlFine" } })).toEqual([0, 0, 1, 2]);
  });
  it("a huge repeat count stops at the cap", () => {
    const r = safe(2, { 0: E(1e9) }, "loop-cap");
    expect(r.order.length).toBe(MAX_PLAYED_MEASURES);
  });
  it("problems are sorted by measure", () => {
    const { problems } = playbackOrder(4, { 3: E(0), 1: E(0) });
    expect(problems.map((p) => p.measure)).toEqual([1, 3]);
  });
  it("any marks give a finite, in-range order (random structures)", () => {
    let seed = 12345;
    const rand = (k: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % k;
    };
    const jumps = ["dc", "dcAlFine", "dcAlCoda", "ds", "dsAlFine", "dsAlCoda"] as const;
    for (let run = 0; run < 300; run++) {
      const n = 1 + rand(10);
      const marks: Record<number, MeasureMarks> = {};
      for (let m = 0; m < n; m++) {
        const k: MeasureMarks = {};
        if (rand(5) === 0) k.startRepeat = true;
        if (rand(5) === 0) k.endRepeat = rand(2) ? {} : { times: rand(5) };
        if (rand(6) === 0) k.volta = { passes: [1 + rand(3), 1 + rand(3)], measures: 1 + rand(3) };
        if (rand(10) === 0) k.segno = true;
        if (rand(10) === 0) k.coda = true;
        if (rand(10) === 0) k.fine = true;
        if (rand(10) === 0) k.toCoda = true;
        if (rand(8) === 0) k.jump = jumps[rand(6)];
        marks[m] = k;
      }
      for (const repeatsAfterJump of [false, true]) {
        const r = playbackOrder(n, marks, { repeatsAfterJump });
        expect(r.order.length).toBeLessThanOrEqual(MAX_PLAYED_MEASURES);
        expect(r.order.every((m) => Number.isInteger(m) && m >= 0 && m < n)).toBe(true);
      }
    }
  });
});

describe("conventions", () => {
  it("an end repeat without a start goes back to the measure after the previous end repeat", () => {
    expect(order(5, { 1: E(), 3: E() })).toEqual([0, 1, 0, 1, 2, 3, 2, 3, 4]);
  });
  it("a start repeat wins over the previous end repeat", () => {
    expect(order(5, { 1: E(), 2: S, 3: E() })).toEqual([0, 1, 0, 1, 2, 3, 2, 3, 4]);
    expect(order(6, { 1: E(), 3: S, 4: E() })).toEqual([0, 1, 0, 1, 2, 3, 4, 3, 4, 5]);
  });
  it("a volta group's section ends where the group does", () => {
    // [1] [2] then a bare end repeat: it returns to the measure after the group, not to the first measure
    expect(order(6, { 1: merge(V([1]), E()), 2: V([2]), 4: E() })).toEqual([0, 1, 0, 2, 3, 4, 3, 4, 5]);
  });
  it("after a jump only the last ending plays, and its end repeat is not taken", () => {
    const marks: RepeatMarks = { 1: merge(V([1]), E()), 2: merge(V([2]), E()), 3: V([3]), 4: { jump: "dc" } };
    expect(order(5, marks)).toEqual([0, 1, 0, 2, 0, 3, 4, 0, 3, 4]);
  });
  it("repeatsAfterJump plays all the endings again", () => {
    const marks: RepeatMarks = { 1: merge(V([1]), E()), 2: V([2]), 3: { jump: "dc" } };
    expect(order(4, marks, true)).toEqual([0, 1, 0, 2, 3, 0, 1, 0, 2, 3]);
  });
  it("the D.C. is taken after the measure's own repeat, once", () => {
    expect(order(2, { 1: merge(S, E(), { jump: "dc" }) })).toEqual([0, 1, 1, 0, 1]);
  });
  it("Fine and To Coda are ignored on the first pass", () => {
    expect(order(4, { 0: { fine: true }, 1: { toCoda: true }, 3: { jump: "dcAlFine" } })).toEqual([0, 1, 2, 3, 0]);
  });
  it("survives a JSON round trip with string keys", () => {
    const marks: RepeatMarks = { 1: merge(S, E(3)), 3: { jump: "dc" } };
    const back = JSON.parse(JSON.stringify(marks)) as RepeatMarks;
    expect(Object.keys(back)).toEqual(["1", "3"]);
    expect(playbackOrder(5, back)).toEqual(playbackOrder(5, marks));
  });
});

describe("playedToWritten", () => {
  const ord = [0, 1, 1, 2];
  it("maps a played beat back to the written one", () => {
    expect(playedToWritten(ord, 0, 4)).toEqual({ slot: 0, measure: 0, offset: 0, writtenBeat: 0 });
    expect(playedToWritten(ord, 5, 4)).toEqual({ slot: 1, measure: 1, offset: 1, writtenBeat: 5 });
    expect(playedToWritten(ord, 9, 4)).toEqual({ slot: 2, measure: 1, offset: 1, writtenBeat: 5 });
    expect(playedToWritten(ord, 12, 4)).toEqual({ slot: 3, measure: 2, offset: 0, writtenBeat: 8 });
  });
  it("is null outside the playback", () => {
    expect(playedToWritten(ord, -0.5, 4)).toBeNull();
    expect(playedToWritten(ord, 16, 4)).toBeNull();
    expect(playedToWritten([], 0, 4)).toBeNull();
    expect(playedToWritten(ord, Number.NaN, 4)).toBeNull();
  });
  it("reads a repeat from the unrolled bar the playhead is in (the score-boundary probe's 33rd-bar case)", () => {
    const o = [...Array(32).keys(), ...Array(30).keys(), ...Array.from({ length: 32 }, (_, i) => 32 + i)];
    expect(playedToWritten(o, 32 * 4 + 1, 4)?.writtenBeat).toBe(1);
  });
  it("uses measure start beats when the meter varies", () => {
    const starts = [0, 4, 7, 11]; // 4, 3, 4, then the last measure falls back to beatsPerMeasure
    expect(playedToWritten([0, 1, 1, 2], 6, 4, starts)).toEqual({ slot: 1, measure: 1, offset: 2, writtenBeat: 6 });
    expect(playedToWritten([0, 1, 1, 2], 8, 4, starts)).toEqual({ slot: 2, measure: 1, offset: 1, writtenBeat: 5 });
    expect(playedToWritten([0, 1, 1, 2], 10, 4, starts)).toEqual({ slot: 3, measure: 2, offset: 0, writtenBeat: 7 });
    expect(playedToWritten([3], 3.5, 4, starts)).toEqual({ slot: 0, measure: 3, offset: 3.5, writtenBeat: 14.5 });
  });
});

describe("unrollNotes", () => {
  type Note = { pitch: number; start: number; duration: number; velocity: number; tag?: string };
  const note = (pitch: number, start: number, duration = 1, extra: Partial<Note> = {}): Note => ({ pitch, start, duration, velocity: 0.8, ...extra });

  it("lays notes out in playback order and keeps their other fields", () => {
    const notes = [note(60, 0, 1, { tag: "a" }), note(62, 4.5), note(64, 8)];
    const out = unrollNotes(notes, [0, 1, 1, 2], 4);
    expect(out.map((n) => [n.pitch, n.start])).toEqual([
      [60, 0],
      [62, 4.5],
      [62, 8.5],
      [64, 12],
    ]);
    expect(out[0]).toEqual({ pitch: 60, start: 0, duration: 1, velocity: 0.8, tag: "a" });
    expect(notes[1].start).toBe(4.5); // input is untouched
  });
  it("drops notes of measures that never play and notes outside the score", () => {
    const out = unrollNotes([note(60, 0), note(61, 5), note(62, 9), note(63, -1)], [2, 0], 4);
    expect(out.map((n) => [n.pitch, n.start])).toEqual([
      [62, 1],
      [60, 4],
    ]);
  });
  it("cuts a note that would run across a jump at its measure's end", () => {
    // measure 1 repeats; a 3-beat note on its last beat would run into measure 2 only on the written path
    const out = unrollNotes([note(60, 7, 3)], [0, 1, 1, 2], 4);
    expect(out.map((n) => [n.start, n.duration])).toEqual([
      [7, 1],
      [11, 3],
    ]);
  });
  it("lets a note run into the measure that follows in the written order", () => {
    const out = unrollNotes([note(60, 3, 3)], [0, 1, 2], 4);
    expect(out[0].duration).toBe(3);
    const cut = unrollNotes([note(60, 3, 6)], [0, 1, 0], 4); // runs on to measure 1 (kept), but order ends 1 -> 0 (cut)
    expect(cut[0].duration).toBe(5);
  });
  it("cuts a note at the end of the last written measure it can run through", () => {
    expect(unrollNotes([note(60, 7, 5)], [0, 1], 4)[0].duration).toBe(1);
  });
  it("accepts measure start beats for a varying meter", () => {
    const starts = [0, 4, 7, 11];
    const out = unrollNotes([note(60, 4.5), note(61, 8)], [1, 1, 2], 4, starts);
    expect(out.map((n) => [n.pitch, n.start])).toEqual([
      [60, 0.5],
      [60, 3.5],
      [61, 7],
    ]);
    expect(unrollNotes([note(60, 6, 4)], [1, 1], 4, starts).map((n) => [n.start, n.duration])).toEqual([
      [2, 1],
      [5, 1],
    ]);
  });
  it("plays a full structure end to end", () => {
    const o = playbackOrder(4, { 1: merge(S, E()), 3: { jump: "dc" } }).order;
    expect(o).toEqual([0, 1, 1, 2, 3, 0, 1, 2, 3]);
    const out = unrollNotes(
      [0, 1, 2, 3].map((m) => note(60 + m, m * 4)),
      o,
      4,
    );
    expect(out.map((n) => n.pitch)).toEqual([60, 61, 61, 62, 63, 60, 61, 62, 63]);
    expect(out.map((n) => n.start)).toEqual([0, 4, 8, 12, 16, 20, 24, 28, 32]);
  });
});
