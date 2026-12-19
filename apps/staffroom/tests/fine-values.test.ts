import { describe, expect, it } from "vitest";
import { measureMapOf, readOperation, readParts, writeRangeOperation } from "../src/binding";
import { builtinRegistry } from "../src/score/builtin";
import { uniformMap, type Signature } from "../src/score/meter";
import { exportMusicXml, importMusicXml } from "../src/score/musicxml";
import { layoutStaff, type SourceNote } from "../src/score/notation";
import { planRange } from "../src/score/range";
import { createScore } from "../src/templates";
import { canonical, doc, note as docNote, part } from "./musicxml-export-helpers";

let next = 0;
const A = 69;
const note = (start: number, duration: number, pitch = A): SourceNote => ({ id: `n${next++}`, pitch, start, duration });
const events = (notes: SourceNote[], sig: Signature = [4, 4]) => layoutStaff(notes, uniformMap(sig, 1), {}).flat();
const show = (notes: SourceNote[], sig: Signature = [4, 4]) =>
  events(notes, sig)
    .map((e) => `${e.rest ? "r" : "n"}:${e.start}:${e.length}:${e.duration}${".".repeat(e.dots)}${e.tuplet ? "*" : ""}${e.tieNext ? "~" : ""}`)
    .join(" ");

describe("32nd and 64th notes in the layout", () => {
  it("writes a 32nd and a 64th at their own length, and the rest of the beat around them", () => {
    expect(show([note(0, 0.125), note(0.125, 0.0625), note(0.1875, 0.0625)])).toBe(
      "n:0:6:32 n:6:3:64 n:9:3:64 r:12:12:16 r:24:24:8 r:48:48:q r:96:96:h",
    );
  });
  it("writes a dotted 32nd and a dotted sixteenth where they fill the span", () => {
    expect(show([note(0, 0.1875), note(0.1875, 0.0625)]).startsWith("n:0:9:32. n:9:3:64")).toBe(true);
    expect(show([note(0, 0.375), note(0.375, 0.125)]).startsWith("n:0:18:16. n:18:6:32")).toBe(true);
  });
  it("keeps a dotted sixteenth inside its beat: across a beat line it is tied pieces", () => {
    expect(
      show([note(0.75, 0.375)])
        .split(" ")
        .slice(2, 5),
    ).toEqual(["n:36:12:16~", "n:48:6:32", "r:54:6:32"]);
  });
  it("does not chain dotted values over a longer span", () => {
    // 42 ticks from the second 32nd of a beat: a 32nd, a sixteenth, an eighth
    expect(show([note(0.125, 0.875)]).startsWith("r:0:6:32 n:6:6:32~ n:12:12:16~ n:24:24:8")).toBe(true);
  });
  it("snaps a note to the 64th grid, and never writes a value shorter than a 64th", () => {
    // 0.11 beat is 5.28 ticks; a 128th (1.5 ticks) is written as a 64th
    expect(show([note(0.11, 0.25)]).startsWith("r:0:6:32 n:6:6:32~ n:12:6:32")).toBe(true);
    expect(show([note(0, 1 / 32)]).startsWith("n:0:3:64")).toBe(true);
  });
  it("rests in 6/8 and 3/4 use 32nd and 64th rests on the grid", () => {
    expect(
      show([note(0.0625, 0.0625)], [3, 4])
        .split(" ")
        .slice(0, 3),
    ).toEqual(["r:0:3:64", "n:3:3:64", "r:6:6:32"]);
    expect(
      show([note(0.125, 0.125)], [6, 8])
        .split(" ")
        .slice(0, 3),
    ).toEqual(["r:0:6:32", "n:6:6:32", "r:12:12:16"]);
  });
});

describe("32nd triplets", () => {
  const T = 1 / 12;
  it("writes three notes in a sixteenth as a 32nd triplet", () => {
    const list = events([note(0, T), note(T, T), note(2 * T, T)]);
    expect(list.slice(0, 3).map((e) => [e.start, e.length, e.duration, e.tuplet?.id])).toEqual([
      [0, 4, "32", "t0"],
      [4, 4, "32", "t0"],
      [8, 4, "32", "t0"],
    ]);
    expect(list[3]).toMatchObject({ start: 12, rest: true });
  });
  it("keeps a 32nd triplet next to a sixteenth triplet in one eighth", () => {
    const list = events([note(0, T), note(T, T), note(2 * T, T), note(0.25, 1 / 12), note(0.25 + 1 / 12, 1 / 12), note(0.25 + 2 / 12, 1 / 12)]);
    expect(list.slice(0, 6).map((e) => [e.start, e.duration, e.tuplet?.id])).toEqual([
      [0, "32", "t0"],
      [4, "32", "t0"],
      [8, "32", "t0"],
      [12, "32", "t12"],
      [16, "32", "t12"],
      [20, "32", "t12"],
    ]);
  });
  it("leaves sixteenth, eighth and quarter triplets as they were", () => {
    const sixteenth = events([note(0, 1 / 6), note(1 / 6, 1 / 6), note(2 / 6, 1 / 6)]);
    expect(sixteenth.slice(0, 3).map((e) => [e.length, e.duration])).toEqual([
      [8, "16"],
      [8, "16"],
      [8, "16"],
    ]);
    const eighth = events([note(0, 1 / 3), note(1 / 3, 1 / 3), note(2 / 3, 1 / 3)]);
    expect(eighth.slice(0, 3).map((e) => [e.length, e.duration])).toEqual([
      [16, "8"],
      [16, "8"],
      [16, "8"],
    ]);
  });
});

describe("32nd and 64th notes through score.read and score.writeRange", () => {
  const setup = () => {
    const { project } = createScore("piano");
    const env = () => ({ registry: builtinRegistry(), beatsPerSecond: 2 });
    project.operations.register(readOperation(env));
    project.operations.register(writeRangeOperation(env));
    return project;
  };
  it("reads them as 32 and 64 tokens, dotted and triplet members included", () => {
    const project = setup();
    const p = readParts(project)[0];
    project.operations.call("score.writeRange", {
      clipId: p.clipId,
      from: 0,
      to: 4,
      notes: [
        { pitch: 72, start: 0, duration: 0.125 },
        { pitch: 74, start: 0.125, duration: 0.0625 },
        { pitch: 76, start: 0.1875, duration: 0.0625 },
        { pitch: 77, start: 0.25, duration: 0.1875 },
        { pitch: 79, start: 0.4375, duration: 0.0625 },
        { pitch: 60, start: 1, duration: 1 / 12 },
        { pitch: 62, start: 1 + 1 / 12, duration: 1 / 12 },
        { pitch: 64, start: 1 + 2 / 12, duration: 1 / 12 },
      ],
    });
    const text = project.operations.call("score.read", { clipId: p.clipId }) as string;
    expect(text).toContain("w h q e s 32 64");
    const right = text.split("\n").find((l) => l.startsWith("piano-right m1:"))!;
    expect(right).toMatch(/C5 32 @\S+ \| D5 64 @\S+ \| E5 64 @\S+ \| F5 32\. @\S+ \| G5 64 @\S+/);
    expect(right).toMatch(/C4 32t @\S+ \| D4 32t @\S+ \| E4 32t @\S+/);
  });
  it("matches a rewrite of 64th notes to the stored notes, so they stay the same notes", () => {
    const old = [0, 1, 2, 3].map((i) => ({ id: `a${i}`, pitch: 60, start: i / 16, duration: 1 / 16 }));
    const plan = planRange(
      old,
      0,
      1,
      [0, 1, 2, 3].map((i) => ({ pitch: 60, start: i / 16 + 0.001, duration: 1 / 16 })),
    );
    expect(plan.keep.map((k) => k.id)).toEqual(["a0", "a1", "a2", "a3"]);
    expect(plan.add).toEqual([]);
    expect(plan.remove).toEqual([]);
  });
  it("lays the Project's notes out on the measure map", () => {
    const project = setup();
    const p = readParts(project)[0];
    project.operations.call("score.writeRange", { clipId: p.clipId, from: 0, to: 4, notes: [{ pitch: 72, start: 0.0625, duration: 0.0625 }] });
    const clip = project.tracks.find((t) => t.id === p.trackId)!.clips.find((c) => c.id === p.clipId)!;
    expect(clip.kind).toBe("midi");
    expect(measureMapOf(project).measures[0].ticks).toBe(192);
  });
});

describe("32nd and 64th notes in MusicXML", () => {
  const d = doc({
    measureCount: 2,
    parts: [
      part("P1", "Flute", "flute", [
        docNote("a", 72, 0, 0.125),
        docNote("b", 74, 0.125, 0.0625),
        docNote("c", 76, 0.1875, 0.0625),
        docNote("d", 77, 0.25, 0.1875),
        docNote("e", 79, 0.4375, 0.0625),
        docNote("f", 60, 1, 1 / 12),
        docNote("g", 62, 1 + 1 / 12, 1 / 12),
        docNote("h", 64, 1 + 2 / 12, 1 / 12),
        docNote("i", 67, 4, 0.5),
      ]),
    ],
  });
  it("writes the types and enough divisions to keep every note exact", () => {
    const xml = exportMusicXml(d);
    expect(xml).toContain("<type>32nd</type>");
    expect(xml).toContain("<type>64th</type>");
    expect(xml).toMatch(/<divisions>(24|48)<\/divisions>/);
  });
  it("reads them back with the same positions and lengths, and drops nothing", () => {
    const back = importMusicXml(exportMusicXml(d));
    expect(back.dropped.filter((x) => /approx/.test(x.what))).toEqual([]);
    expect(canonical(back.doc).parts[0].notes).toEqual(canonical(d).parts[0].notes);
  });
  it("keeps a part of sixteenths and triplets at 12 divisions", () => {
    const plain = doc({ parts: [part("P1", "Flute", "flute", [docNote("a", 72, 0, 0.25), docNote("b", 74, 0.25, 1 / 3)])] });
    expect(exportMusicXml(plain)).toContain("<divisions>12</divisions>");
  });
  it("reads a file with a 64th note exactly", () => {
    const xml = `<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>16</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><type>64th</type></note><note><pitch><step>D</step><octave>5</octave></pitch><duration>2</duration><type>32nd</type></note><note><rest/><duration>61</duration></note></measure></part></score-partwise>`;
    const r = importMusicXml(xml);
    expect(r.doc.parts[0].notes.map((n) => [n.start, n.duration])).toEqual([
      [0, 0.0625],
      [0.0625, 0.125],
    ]);
  });
});
