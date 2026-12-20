import { describe, expect, it } from "vitest";
import { layoutJianpu, jianpuHeader, type Jianpu, type JianpuElement } from "../src/jianpu";
import { uniformMap, type Signature } from "../src/meter";
import type { SourceNote, Spelling } from "../src/notation";

let next = 0;
const note = (pitch: number, start: number, duration: number, voice?: 1 | 2): SourceNote => ({
  id: `n${next++}`,
  pitch,
  start,
  duration,
  ...(voice ? { voice } : {}),
});
const run = (
  notes: SourceNote[],
  fifths = 0,
  sig: Signature = [4, 4],
  measures = 1,
  extra: { mode?: "minor"; spelling?: Record<string, Spelling>; reference?: number } = {},
): Jianpu => layoutJianpu(notes, uniformMap(sig, measures), { fifths, ...(extra.mode ? { mode: extra.mode } : {}) }, extra)!;
const elements = (j: Jianpu, measure = 0, voice = 0): readonly JianpuElement[] => j.measures[measure].voices[voice].elements;
/** "degree" with `'` per dot above and `,` per dot below, accidental as #/b/n, then `_` per underline, `-` per dash and `.` per dot. */
const text = (e: JianpuElement): string =>
  e.pitches
    .map(
      (p) =>
        (p.accidental ? { sharp: "#", flat: "b", natural: "n", "double-sharp": "x", "double-flat": "bb" }[p.accidental] : "") +
        p.degree +
        (p.octave > 0 ? "'".repeat(p.octave) : ",".repeat(-p.octave)),
    )
    .join("/") +
  "_".repeat(e.underlines) +
  "-".repeat(e.dashes) +
  ".".repeat(e.dots) +
  (e.tieNext ? "~" : "");
const show = (j: Jianpu, measure = 0, voice = 0) => elements(j, measure, voice).map(text).join(" ");
/** The line without its trailing rests, for a test about the notes. */
const played = (j: Jianpu, measure = 0, voice = 0) => show(j, measure, voice).replace(/( 0[-_.]*)+$/, "");
const scale = (tonic: number, steps = [0, 2, 4, 5, 7, 9, 11]) => steps.map((s, i) => note(tonic + s, i, 1));

describe("jianpu degrees and octaves", () => {
  it("numbers a C major scale 1 to 7 with middle C as the bare 1", () => {
    expect(show(run(scale(60), 0, [8, 4]))).toBe("1 2 3 4 5 6 7 0");
    expect(played(run([...scale(60), note(72, 7, 1)], 0, [8, 4]))).toBe("1 2 3 4 5 6 7 1'");
  });

  it("puts dots above the octave above and below the octave below", () => {
    const j = run([note(72, 0, 1), note(84, 1, 1), note(59, 2, 1), note(48, 3, 1)]);
    expect(show(j)).toBe("1' 1'' 7, 1,");
  });

  it("counts degrees from the tonic in E flat major, with the tonic nearest middle C bare", () => {
    const j = run(
      [63, 65, 67, 68].map((p, i) => note(p, i, 1)),
      -3,
    );
    expect(show(j)).toBe("1 2 3 4");
    expect(played(run([note(70, 0, 1), note(74, 1, 1), note(62, 2, 1)], -3))).toBe("5 7 7,");
    expect(j.header.key).toBe("1=E♭");
  });

  it("lets the caller move the reference octave", () => {
    const j = run([note(60, 0, 1), note(72, 1, 1)], 0, [4, 4], 1, { reference: 72 });
    expect(played(j)).toBe("1, 1");
  });

  it("takes the lower tonic when two are equally near the reference", () => {
    expect(played(run([note(54, 0, 1), note(66, 1, 1)], 6))).toBe("1 1'");
  });
});

describe("jianpu accidentals", () => {
  it("marks notes outside the key's scale against the scale", () => {
    expect(show(run([note(61, 0, 1), note(63, 1, 1), note(66, 2, 1), note(68, 3, 1), note(70, 4, 1)], 0, [5, 4]))).toBe("#1 b3 #4 #5 b7");
  });

  it("reads a flat key against its own scale: A natural in E flat is a raised 4, and A flat cancels it", () => {
    const j = run([note(69, 0, 1), note(68, 1, 1), note(68, 2, 1)], -3);
    expect(elements(j)[0].pitches[0]).toMatchObject({ degree: 4, alter: 1, accidental: "sharp" });
    expect(elements(j)[1].pitches[0]).toMatchObject({ degree: 4, alter: 0, accidental: "natural" });
    expect(elements(j)[2].pitches[0].accidental).toBeUndefined();
  });

  it("follows the spelling of the note: C sharp is #1, D flat is b2", () => {
    const sharp = note(61, 0, 1);
    const flat = note(61, 1, 1);
    const j = run([sharp, flat], 0, [4, 4], 1, { spelling: { [sharp.id]: "sharp", [flat.id]: "flat" } });
    expect(played(j)).toBe("#1 b2");
  });

  it("cancels an altered note with a natural later in the bar, and not in the next bar", () => {
    const j = run([note(66, 0, 1), note(67, 1, 1), note(65, 2, 1), note(65, 4, 1)], 0, [4, 4], 2);
    expect(played(j, 0)).toBe("#4 5 n4");
    expect(played(j, 1)).toBe("4");
  });

  it("keeps the register of a note spelled across the octave line: B written as C flat is a lowered 1 in the octave of the C", () => {
    const n = note(59, 0, 1);
    const j = run([n], 0, [4, 4], 1, { spelling: { [n.id]: "Cb" } });
    expect(elements(j)[0].pitches[0]).toMatchObject({ degree: 1, alter: -1, accidental: "flat", octave: 0 });
  });
});

describe("jianpu durations", () => {
  it("writes a quarter bare and halves with underlines", () => {
    const j = run([
      note(60, 0, 1),
      note(62, 1, 0.5),
      note(64, 1.5, 0.5),
      note(65, 2, 0.25),
      note(67, 2.25, 0.25),
      note(69, 2.5, 0.5),
      note(71, 3, 1),
    ]);
    expect(show(j)).toBe("1 2_ 3_ 4__ 5__ 6_ 7");
  });

  it("writes a half with one dash, a dotted half with two and a whole with three", () => {
    expect(show(run([note(60, 0, 2), note(62, 2, 2)]))).toBe("1- 2-");
    expect(show(run([note(60, 0, 3), note(62, 3, 1)]))).toBe("1-- 2");
    expect(show(run([note(60, 0, 4)]))).toBe("1---");
  });

  it("writes a dotted quarter and a dotted eighth with a dot", () => {
    expect(show(run([note(60, 0, 1.5), note(62, 1.5, 0.5), note(64, 2, 0.75), note(65, 2.75, 0.25), note(67, 3, 1)]))).toBe("1. 2_ 3_. 4__ 5");
  });

  it("writes a rest as 0, one per beat, and never with a dash", () => {
    expect(show(run([note(60, 1, 1)]))).toBe("0 1 0 0");
    expect(show(run([note(60, 0, 1), note(60, 4, 1)], 0, [4, 4], 2), 0)).toBe("1 0 0 0");
    expect(show(run([note(60, 0, 1)], 0, [3, 4]))).toBe("1 0 0");
    expect(show(run([], 0, [3, 4]))).toBe("0 0 0");
    expect(show(run([], 0, [4, 4]))).toBe("0 0 0 0");
    expect(show(run([], 0, [2, 4]))).toBe("0 0");
    expect(show(run([note(60, 0, 2)]))).toBe("1- 0 0");
    for (const e of elements(run([], 0, [4, 4]))) expect(e).toMatchObject({ rest: true, dashes: 0, underlines: 0, dots: 0, length: 48 });
    expect(elements(run([note(60, 1.5, 0.5)]))[0]).toMatchObject({ rest: true, underlines: 0 });
  });

  it("cuts a long rest at the meter's beats and keeps a shorter piece's underline and dot", () => {
    // A dotted quarter rest in 4/4: a beat and an eighth. A rest of 1.5 beats starting on the half beat: an eighth, then a beat.
    expect(
      elements(run([note(60, 1.5, 2.5)], 0, [4, 4]))
        .slice(0, 2)
        .map((e) => [e.rest, e.start, e.length, e.underlines, e.dots]),
    ).toEqual([
      [true, 0, 48, 0, 0],
      [true, 48, 24, 1, 0],
    ]);
    const j = run([note(60, 0, 0.5), note(62, 2, 2)]);
    expect(elements(j).map((e) => [e.rest, e.start, e.length, e.underlines])).toEqual([
      [false, 0, 24, 1],
      [true, 24, 24, 1],
      [true, 48, 48, 0],
      [false, 96, 96, 0],
    ]);
    // the pieces of one rest name the event they come from; the first keeps its ID
    const pieces = elements(run([], 0, [4, 4]));
    expect(pieces.map((e) => e.piece)).toEqual(pieces.map((_, index) => ({ of: pieces[0].id, index })));
    expect(new Set(pieces.map((e) => e.id)).size).toBe(4);
  });

  it("writes a rest in 6/8 one dotted-quarter 0 per beat, with its dot", () => {
    expect(show(run([], 0, [6, 8]))).toBe("0. 0.");
    expect(show(run([note(60, 0, 1.5)], 0, [6, 8]))).toBe("1. 0.");
    expect(show(run([note(60, 0, 0.5)], 0, [6, 8]))).toBe("1_ 0_ 0_ 0.");
    expect(elements(run([], 0, [6, 8])).map((e) => [e.length, e.dots, e.dashes])).toEqual([
      [72, 1, 0],
      [72, 1, 0],
    ]);
  });

  it("ties across a bar line", () => {
    const j = run([note(60, 3, 2)], 0, [4, 4], 2);
    const last = elements(j, 0).at(-1)!;
    const first = elements(j, 1)[0];
    expect([last.tieNext, last.tiedFrom, first.tieNext, first.tiedFrom]).toEqual([true, false, false, true]);
    expect(first.pitches[0].accidental).toBeUndefined();
  });

  it("does not repeat an accidental on the tied continuation", () => {
    const j = run([note(61, 3, 2)], 0, [4, 4], 2);
    expect(elements(j, 0).at(-1)!.pitches[0].accidental).toBe("sharp");
    expect(elements(j, 1)[0].pitches[0].accidental).toBeUndefined();
  });
});

describe("jianpu underline groups", () => {
  const eighths = (n: number, from = 0) => Array.from({ length: n }, (_, i) => note(60 + i, from + i * 0.5, 0.5));
  const groups = (j: Jianpu, measure = 0) => elements(j, measure).map((e) => e.group);

  it("groups eighths and sixteenths by the beat in 4/4", () => {
    const j = run([...eighths(4), note(60, 2, 0.25), note(62, 2.25, 0.25), note(64, 2.5, 0.25), note(65, 2.75, 0.25), note(67, 3, 1)]);
    const g = groups(j);
    expect(g[0]).toBe(g[1]);
    expect(g[2]).toBe(g[3]);
    expect(g[0]).not.toBe(g[2]);
    expect(g[4]).toBe(g[7]);
    expect(g[4]).not.toBe(g[3]);
    expect(g[8]).toBeUndefined();
    expect(elements(j).map((e) => e.underlines)).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 0]);
  });

  it("does not join across a beat boundary: an eighth, a quarter-long gap and an eighth", () => {
    const j = run([note(60, 0.5, 0.5), note(62, 1, 0.5), note(64, 3.5, 0.5)]);
    const g = groups(j);
    expect(g[0]).toBe(g[1]);
    expect(g[2]).toBe(g[3]);
    expect(g[1]).not.toBe(g[2]);
    expect(g[4]).toBeUndefined();
  });

  it("groups six eighths of 6/8 as two dotted-quarter beats", () => {
    const j = run(eighths(6), 0, [6, 8]);
    const g = groups(j);
    expect(new Set(g.slice(0, 3)).size).toBe(1);
    expect(new Set(g.slice(3)).size).toBe(1);
    expect(g[0]).not.toBe(g[3]);
  });

  it("groups rests that carry underlines with their neighbours", () => {
    const j = run([note(60, 0, 0.5), note(62, 1, 1)]);
    expect(elements(j).map((e) => [e.rest, e.underlines])).toEqual([
      [false, 1],
      [true, 1],
      [false, 0],
      [true, 0],
      [true, 0],
    ]);
    expect(groups(j)[0]).toBe(groups(j)[1]);
  });
});

describe("jianpu triplets", () => {
  const T = 1 / 3;
  it("marks the members of an eighth triplet and lists its bracket", () => {
    const j = run([note(60, 0, T), note(62, T, T), note(64, 2 * T, T), note(65, 1, 1)]);
    const voice = j.measures[0].voices[0];
    expect(voice.elements.slice(0, 3).map((e) => [e.underlines, e.tuplet?.actual, e.tuplet?.normal])).toEqual([
      [1, 3, 2],
      [1, 3, 2],
      [1, 3, 2],
    ]);
    expect(voice.tuplets).toEqual([{ id: "t0", actual: 3, normal: 2, from: 0, to: 2 }]);
    expect(new Set(voice.elements.slice(0, 3).map((e) => e.group)).size).toBe(1);
    expect(show(j)).toBe("1_ 2_ 3_ 4 0 0");
  });
});

describe("jianpu voices", () => {
  it("writes two voices of a measure, voice 1 first, each with its own rests", () => {
    const j = run([note(72, 0, 1), note(74, 1, 1), note(76, 2, 1), note(77, 3, 1), note(48, 0, 4, 2)]);
    expect(j.measures[0].voices.map((v) => v.voice)).toEqual([1, 2]);
    expect(show(j, 0, 0)).toBe("1' 2' 3' 4'");
    expect(show(j, 0, 1)).toBe("1,---");
  });

  it("keeps a one-voice measure as a single voice", () => {
    expect(run(scale(60), 0, [8, 4]).measures[0].voices).toHaveLength(1);
  });
});

describe("jianpu keys", () => {
  it("writes a minor key in its relative major's numbering", () => {
    const j = run(
      [57, 59, 60, 62, 64].map((p, i) => note(p, i, 1)),
      0,
      [5, 4],
      1,
      { mode: "minor" },
    );
    expect(j.header.key).toBe("1=C");
    expect(show(j)).toBe("6, 7, 1 2 3");
  });

  it("numbers C minor as 1=E♭ with the tonic of the minor the 6", () => {
    const j = run([note(60, 0, 1), note(62, 1, 1), note(63, 2, 1), note(67, 3, 1)], -3, [4, 4], 1, { mode: "minor" });
    expect(j.header.text).toBe("1=E♭ 4/4");
    expect(played(j)).toBe("6, 7, 1 3");
  });

  it("builds a header with a sharp tonic and a meter", () => {
    expect(jianpuHeader({ fifths: 6 }, "3/4")).toEqual({ key: "1=F♯", tonic: "F", tonicAccidental: "♯", meter: "3/4", text: "1=F♯ 3/4" });
    expect(run([], -3, [3, 4]).header).toMatchObject({ key: "1=E♭", meter: "3/4" });
  });

  it("reports each measure's own meter", () => {
    expect(run([], 0, [6, 8], 2).measures.map((m) => m.meter)).toEqual(["6/8", "6/8"]);
  });
});

describe("jianpu chords", () => {
  it("stacks the degrees of a chord highest pitch first", () => {
    const j = run([note(60, 0, 1), note(67, 0, 1), note(64, 0, 1), note(62, 1, 3)]);
    const chord = elements(j)[0];
    expect(chord.pitches.map((p) => p.degree)).toEqual([5, 3, 1]);
    expect(chord.pitches.map((p) => p.pitch)).toEqual([67, 64, 60]);
    expect(text(chord)).toBe("5/3/1");
  });

  it("gives every member its own octave and accidental", () => {
    const chord = elements(run([note(60, 0, 1), note(73, 0, 1)]))[0];
    expect(chord.pitches.map((p) => [p.degree, p.octave, p.accidental])).toEqual([
      [1, 1, "sharp"],
      [1, 0, undefined],
    ]);
  });
});

describe("jianpu drums", () => {
  it("returns null for a drum kit", () => {
    expect(layoutJianpu([note(36, 0, 1)], uniformMap([4, 4], 1), { fifths: 0 }, { instrument: "drums" })).toBeNull();
  });
  it("lays out a pitched instrument", () => {
    expect(layoutJianpu([note(60, 0, 1)], uniformMap([4, 4], 1), { fifths: 0 }, { instrument: "piano" })).not.toBeNull();
  });
});
