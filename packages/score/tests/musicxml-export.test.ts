import { describe, expect, it } from "vitest";
import { exportMusicXml, exportMusicXmlReport, importMusicXml, parseChordSymbol, parseXml, type ScoreDoc } from "../src/musicxml";
import { playbackOrder } from "../src/repeats";
import { FIXTURES, canonical, doc, loadFixture, note, part, randomDoc, richDoc, tripletCases } from "./musicxml-export-helpers";

const roundTrip = (d: ScoreDoc, options = {}) => importMusicXml(exportMusicXml(d, options));

describe("the exported text", () => {
  const d = doc({
    title: "A & B <c>",
    measureCount: 2,
    parts: [part("P1", "Violin", "violin", [note("a", 67, 0, 1), note("b", 71, 1, 6.5)])],
  });
  const xml = exportMusicXml(d);
  const tree = parseXml(xml);
  it("is a score-partwise 4.0 document that parses as XML, with the title escaped", () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(tree.name).toBe("score-partwise");
    expect(tree.attrs.version).toBe("4.0");
    expect(xml).toContain("<work-title>A &amp; B &lt;c&gt;</work-title>");
  });
  it("uses divisions that make every value whole, and measures that add up", () => {
    const part = tree.children.find((c) => c.name === "part")!;
    const attributes = part.children[0].children.find((c) => c.name === "attributes")!;
    expect(attributes.children.find((c) => c.name === "divisions")!.text).toBe("12");
    for (const measure of part.children) {
      const total = measure.children
        .filter((c) => c.name === "note" && !c.children.some((x) => x.name === "chord"))
        .reduce((sum, n) => sum + Number(n.children.find((x) => x.name === "duration")!.text), 0);
      expect(total).toBe(48);
    }
  });
  it("ties a note across the bar line with both <tie> and <tied>", () => {
    const count = (re: RegExp) => xml.match(re)?.length ?? 0;
    expect(count(/<tie type="start"\/>/g)).toBeGreaterThan(0);
    expect(count(/<tie type="stop"\/>/g)).toBe(count(/<tie type="start"\/>/g));
    expect(count(/<tied type="start"\/>/g)).toBe(count(/<tie type="start"\/>/g));
    expect(count(/<tied type="stop"\/>/g)).toBe(count(/<tie type="stop"\/>/g));
  });
  it("writes a whole-measure rest as a measure rest", () => {
    const empty = exportMusicXml(doc({ parts: [part("P1", "Violin", "violin", [])] }));
    expect(empty).toContain('<rest measure="yes"/>');
  });
});

describe("round trip of the fixtures", () => {
  for (const name of FIXTURES) {
    it(`${name}: import, export, import gives the same doc and loses nothing`, () => {
      const first = loadFixture(name).doc;
      const second = importMusicXml(exportMusicXml(first));
      expect(second.dropped).toEqual([]);
      expect(canonical(second.doc)).toEqual(canonical(first));
    });
  }
});

describe("round trip of built docs", () => {
  const rich = richDoc();

  it("keeps notes, key, meters, tempo, instruments, marks, lyrics, frets, spelling and repeats, and loses nothing", () => {
    const back = roundTrip(rich, { fingering: "explicit" });
    expect(back.dropped).toEqual([]);
    expect(canonical(back.doc)).toEqual(canonical(rich));
  });

  it("reports nothing skipped for marks it knows", () => {
    expect(exportMusicXmlReport(rich).skipped).toEqual([]);
  });

  it("plays back in the same order after the trip", () => {
    const back = roundTrip(rich, { fingering: "explicit" }).doc;
    expect(playbackOrder(back.measureCount, back.repeats)).toEqual(playbackOrder(rich.measureCount, rich.repeats));
  });

  it("splits a piano at middle C and gives overlapping notes a voice of their own", () => {
    const tree = parseXml(exportMusicXml(rich));
    const p2 = tree.children.filter((c) => c.name === "part")[1];
    const first = p2.children[0];
    const notes = first.children.filter((c) => c.name === "note");
    const value = (n: (typeof notes)[number], name: string) => n.children.find((c) => c.name === name)?.text;
    const staves = new Set(notes.map((n) => value(n, "staff")));
    expect(staves).toEqual(new Set(["1", "2"]));
    const voices = new Set(notes.filter((n) => value(n, "staff") === "1").map((n) => value(n, "voice")));
    expect(voices.size).toBe(2);
    const attributes = first.children.find((c) => c.name === "attributes")!;
    expect(attributes.children.find((c) => c.name === "staves")!.text).toBe("2");
  });

  it("writes the written key, the clarinet's transposition and the guitar's octave clef", () => {
    const tree = parseXml(exportMusicXml(rich));
    const parts = tree.children.filter((c) => c.name === "part");
    const attrs = (i: number) => parts[i].children[0].children.find((c) => c.name === "attributes")!;
    const fifths = (i: number) =>
      attrs(i)
        .children.find((c) => c.name === "key")!
        .children.find((c) => c.name === "fifths")!.text;
    expect(fifths(0)).toBe("-3");
    expect(fifths(3)).toBe("-1"); // concert -3 (three flats) is written -1 on a B-flat clarinet: -3 + 2 fifths
    const tr = attrs(3).children.find((c) => c.name === "transpose")!;
    expect(tr.children.map((c) => [c.name, c.text])).toEqual([
      ["diatonic", "-1"],
      ["chromatic", "-2"],
    ]);
    const guitarClef = attrs(2).children.filter((c) => c.name === "clef");
    expect(guitarClef.map((c) => c.children.map((x) => `${x.name}=${x.text}`).join(","))).toEqual([
      "sign=G,line=2,clef-octave-change=-1",
      "sign=TAB,line=5",
    ]);
    expect(attrs(2).children.find((c) => c.name === "staff-details")!.attrs.number).toBe("2");
    expect(
      attrs(2)
        .children.find((c) => c.name === "transpose")!
        .children.map((c) => c.name),
    ).toEqual(["diatonic", "chromatic", "octave-change"]);
  });

  it("writes time signature changes where they happen, and a tempo mark with its sound", () => {
    const xml = exportMusicXml(rich);
    expect(xml).toContain('<sound tempo="90.5"/>');
    expect(xml).toContain("<per-minute>90.5</per-minute>");
    const tree = parseXml(xml);
    const measures = tree.children.find((c) => c.name === "part")!.children;
    const time = (i: number) =>
      measures[i].children
        .find((c) => c.name === "attributes")
        ?.children.find((c) => c.name === "time")
        ?.children.map((c) => c.text)
        .join("/");
    expect([0, 1, 2, 3, 4].map(time)).toEqual(["4/4", undefined, "3/4", "6/8", undefined]);
  });

  it("writes chord symbols as <harmony> when they parse and as tagged words when they do not", () => {
    const xml = exportMusicXml(rich);
    expect(xml).toContain('<kind text="m7">minor-seventh</kind>');
    expect(xml).toContain("<root-step>B</root-step><root-alter>-1</root-alter>");
    expect(xml).toContain("<bass-step>D</bass-step>");
    expect(xml).toMatch(/<direction placement="above" id="chord-\d+-\d+"><direction-type><words>N\.C\.<\/words>/);
  });

  it("lays out a repeat section the way other programs read it", () => {
    const xml = exportMusicXml(rich);
    expect(xml).toContain('<repeat direction="forward"/>');
    expect(xml).toContain('<repeat direction="backward" times="3"/>');
    expect(xml).toContain('<ending number="1, 2" type="start"/>');
    expect(xml).toContain('<ending number="1, 2" type="stop"/>');
    expect(xml).toContain('<sound dalsegno="segno"/>');
    expect(xml).toContain('<sound tocoda="coda"/>');
    expect(xml).toContain('<sound fine="yes"/>');
    expect(xml).toContain('<sound segno="segno"/>');
    expect(xml).toContain('<sound coda="coda"/>');
  });

  it("writes guitar techniques as technical notations and a palm mute as words with dashes", () => {
    const xml = exportMusicXml(rich);
    expect(xml).toContain("<bend><bend-alter>2</bend-alter></bend>");
    expect(xml).toContain('<hammer-on type="start" number="1">H</hammer-on>');
    expect(xml).toContain('<hammer-on type="stop" number="1"/>');
    expect(xml).toContain("<words>P.M.</words>");
    expect(xml).toContain('<dashes type="start" number="1"/>');
    expect(xml).toContain('<dashes type="stop" number="1"/>');
    expect(xml).toContain("<string>4</string><fret>2</fret>");
  });

  it("keeps a velocity the dynamics attribute can carry", () => {
    const back = roundTrip(rich, { fingering: "explicit" }).doc;
    expect(back.parts[0].notes.find((n) => n.start === 2.5)!.velocity).toBeCloseTo(0.6, 4);
  });
});

describe("what the export decides on its own", () => {
  it("picks strings and frets the way the app does when the doc names none, or only some", () => {
    const d = doc({ parts: [part("P1", "Guitar", "guitar", [note("a", 52, 0, 1), note("b", 64, 1, 1)])], frets: { a: { string: 5, fret: 7 } } });
    const xml = exportMusicXml(d);
    expect(xml).toContain("<string>5</string><fret>7</fret>");
    expect(xml).toContain("<string>3</string><fret>9</fret>"); // E4 beside the chosen fret 7, not on the open first string
    const explicit = importMusicXml(exportMusicXml(d, { fingering: "explicit" })).doc;
    expect(explicit.frets).toEqual({ p0n0: { string: 5, fret: 7 } });
  });

  it("names a mark it cannot write instead of losing it silently", () => {
    const d = doc({
      parts: [part("P1", "Violin", "violin", [note("a", 60, 0, 1), note("b", 62, 1, 1)])],
      marks: {
        notes: { a: { "app.fermata": {} } },
        ranges: [{ mark: "app.glow", from: "a", to: "b", data: {} }],
        settings: { dynamicsMode: "gain" },
      },
    });
    expect(exportMusicXmlReport(d).skipped).toEqual([
      { what: "mark app.fermata", where: "part P1", count: 1 },
      { what: "range mark app.glow", where: "part P1", count: 1 },
      { what: "song setting dynamicsMode", where: "score", count: 1 },
    ]);
  });

  it("grows the measure count to hold notes past the end", () => {
    const d = doc({ measureCount: 1, parts: [part("P1", "Violin", "violin", [note("a", 60, 0, 1), note("b", 62, 5, 1)])] });
    expect(roundTrip(d).doc.measureCount).toBe(2);
  });

  it("gives a part an id when its own is not usable or is taken", () => {
    const d = doc({
      parts: [
        part("1 bad", "A", "violin", [note("a", 60, 0, 1)]),
        part("P2", "B", "violin", [note("a2", 60, 0, 1)]),
        part("P2", "C", "violin", [note("a3", 60, 0, 1)]),
      ],
    });
    const ids = roundTrip(d).doc.parts.map((p) => p.id);
    expect(new Set(ids).size).toBe(3);
  });

  it("keeps a staff count smaller than the instrument's: a guitar without its tab, a piano on one staff", () => {
    const g = doc({ parts: [{ ...part("P1", "Guitar", "guitar", [note("a", 52, 0, 1)]), staves: 1 }] });
    expect(roundTrip(g).doc.parts[0]).toMatchObject({ instrument: "guitar", staves: 1, transpose: 12 });
    const p = doc({ parts: [{ ...part("P1", "Piano", "piano", [note("a", 72, 0, 1), note("b", 40, 1, 1)]), staves: 1 }] });
    const back = roundTrip(p).doc;
    expect(back.parts[0]).toMatchObject({ instrument: "piano", staves: 1 });
    expect(back.parts[0].notes.map((n) => n.pitch)).toEqual([72, 40]);
  });

  it("needs a part and refuses a signature the score does not lay out", () => {
    const d = doc({ timeSignatures: [{ measure: 0, numerator: 4, denominator: 3 }], parts: [part("P1", "V", "violin", [])] });
    expect(() => exportMusicXml(d)).toThrow(RangeError);
    expect(() => exportMusicXml(doc({ parts: [] }))).toThrow(/at least one part/);
  });
});

describe("triplets", () => {
  const d = doc({
    measureCount: 2,
    parts: [
      part("P1", "Flute", "flute", [
        note("a", 72, 0, 1),
        note("t0", 69, 1, 1 / 3),
        note("t1", 71, 1 + 1 / 3, 1 / 3),
        note("t2", 72, 1 + 2 / 3, 1 / 3),
        note("b", 74, 2, 2),
      ]),
    ],
  });
  const xml = exportMusicXml(d, {});
  it("writes time-modification and a bracket from the first to the last note of the group", () => {
    expect(xml.match(/<time-modification><actual-notes>3<\/actual-notes><normal-notes>2<\/normal-notes><\/time-modification>/g)).toHaveLength(3);
    expect(xml.match(/<tuplet type="start" number="1" bracket="yes"\/>/g)).toHaveLength(1);
    expect(xml.match(/<tuplet type="stop" number="1"\/>/g)).toHaveLength(1);
    expect(xml.indexOf('<tuplet type="start"')).toBeLessThan(xml.indexOf('<tuplet type="stop"'));
  });
  it("writes each triplet note as 4 of 12 divisions and comes back exact", () => {
    expect(xml.match(/<duration>4<\/duration>/g)).toHaveLength(3);
    const back = importMusicXml(xml);
    expect(back.dropped).toEqual([]);
    expect(canonical(back.doc)).toEqual(canonical(d));
  });
});

describe("triplets through the real layout", () => {
  const cases = tripletCases;
  for (const [name, d] of cases) {
    it(`${name}: exports and reads back exactly`, () => {
      const xml = exportMusicXml(d);
      expect(xml).toContain("<time-modification>");
      const back = importMusicXml(xml);
      expect(back.dropped).toEqual([]);
      expect(canonical(back.doc)).toEqual(canonical(d));
    });
  }
  it("writes a bracket that starts and stops once per group", () => {
    const xml = exportMusicXml(cases[1][1]);
    expect(xml.match(/<tuplet type="start"/g)).toHaveLength(1);
    expect(xml.match(/<tuplet type="stop"/g)).toHaveLength(1);
  });
});

describe("chord symbols", () => {
  it.each([
    ["C", { root: "C", kind: "major", text: "" }],
    ["Am7", { root: "A", kind: "minor-seventh", text: "m7" }],
    ["F#dim", { root: "F#", kind: "diminished", text: "dim" }],
    ["Bb/D", { root: "Bb", kind: "major", text: "", bass: "D" }],
    ["Dmaj9", { root: "D", kind: "major-ninth", text: "maj9" }],
    ["Gadd9", { root: "G", kind: "other", text: "add9" }],
  ])("parses %s", (symbol, expected) => {
    expect(parseChordSymbol(symbol)).toEqual(expected);
  });
  it("does not parse text that does not start with a note name", () => {
    expect(parseChordSymbol("N.C.")).toBeUndefined();
    expect(parseChordSymbol("")).toBeUndefined();
  });
});

describe("round trip of random docs", () => {
  for (let seed = 1; seed <= 60; seed++) {
    it(`seed ${seed}`, () => {
      const d = randomDoc(seed);
      const back = roundTrip(d);
      expect(back.dropped).toEqual([]);
      const a = canonical(d);
      const b = canonical(back.doc);
      expect(b.parts[0].notes.map((n) => [n.start, n.pitch, n.duration, n.velocity])).toEqual(
        a.parts[0].notes.map((n) => [n.start, n.pitch, n.duration, n.velocity]),
      );
      expect(b).toEqual(a);
    });
  }
});

describe("tempo changes", () => {
  const d = doc({
    tempo: 66,
    tempoChanges: [
      { measure: 1, offset: 0, bpm: 60 },
      { measure: 1, offset: 1 / 3, bpm: 66 },
      { measure: 2, offset: 2.5, bpm: 54.5 },
    ],
    measureCount: 3,
    parts: [part("P1", "Piano", "piano", [note("a", 60, 0, 1), note("b", 62, 5, 1)])],
  });
  const xml = exportMusicXml(d);
  it("writes every change as a metronome mark with its sound tempo, at its measure and offset", () => {
    expect([...xml.matchAll(/<sound tempo="([\d.]+)"\/>/g)].map((m) => m[1])).toEqual(["66", "60", "66", "54.5"]);
    expect(xml).toMatch(/<offset>\d+<\/offset><sound tempo="66"\/>/);
  });
  it("reads them all back", () => {
    const back = importMusicXml(xml);
    expect(back.doc.tempo).toBe(66);
    expect(back.doc.tempoChanges!.map((c) => [c.measure, c.bpm])).toEqual([
      [1, 60],
      [1, 66],
      [2, 54.5],
    ]);
    expect(back.doc.tempoChanges![1].offset).toBeCloseTo(1 / 3, 6);
    expect(back.doc.tempoChanges![2].offset).toBeCloseTo(2.5, 6);
    expect(back.dropped).toEqual([]);
  });
});

describe("spelling by name", () => {
  const d = doc({
    measureCount: 1,
    parts: [part("P1", "Piano", "piano", [note("a", 59, 0, 1), note("b", 60, 1, 1), note("c", 65, 2, 1), note("d", 61, 3, 1), note("e", 60, 3, 1)])],
    spelling: { a: "Cb", b: "B#", c: "E#", d: "flat", e: "Dbb" },
  });
  const xml = exportMusicXml(d);
  it("writes the step and alter of the chosen name, with the accidental that shows it", () => {
    expect(xml).toMatch(/<step>C<\/step><alter>-1<\/alter><octave>4<\/octave>/);
    expect(xml).toMatch(/<step>B<\/step><alter>1<\/alter><octave>3<\/octave>/);
    expect(xml).toMatch(/<step>E<\/step><alter>1<\/alter><octave>4<\/octave>/);
    expect(xml).toMatch(/<step>D<\/step><alter>-2<\/alter><octave>4<\/octave>/);
    expect(xml).toContain("<accidental>flat-flat</accidental>");
  });
  it("reads them back as the same names, and keeps the short form for a black key", () => {
    const { doc: back } = importMusicXml(xml);
    const by = (pitch: number, start: number) => back.parts[0].notes.find((n) => n.pitch === pitch && Math.abs(n.start - start) < 1e-6)!.key;
    expect(back.spelling[by(59, 0)]).toBe("Cb");
    expect(back.spelling[by(60, 1)]).toBe("B#");
    expect(back.spelling[by(65, 2)]).toBe("E#");
    expect(back.spelling[by(61, 3)]).toBe("flat");
    expect(back.spelling[by(60, 3)]).toBe("Dbb");
  });
});

describe("pedal, fermata and tempo words", () => {
  const d = richDoc();
  const xml = exportMusicXml(d);
  it("writes the pedal with its change, the fermata, the words and their dashed lines", () => {
    expect(xml).toContain('<pedal type="start" line="yes"/>');
    expect(xml).toContain('<pedal type="change" line="yes"/>');
    expect(xml).toContain('<pedal type="stop" line="yes"/>');
    expect(xml).toContain('<fermata type="upright"/>');
    expect(xml).toContain("<words>rit.</words>");
    expect(xml).toContain("<words>accel.</words>");
    expect(xml).toContain("<words>a tempo</words>");
  });
  it("reads them back as the same marks, and says what the file cannot keep", () => {
    const back = importMusicXml(xml).doc.marks;
    const kinds = (mark: string) => back.ranges.filter((r) => r.mark === mark).map((r) => r.data);
    expect(kinds("pedal")).toEqual([{ retakes: [4] }]);
    expect(kinds("rit")).toEqual([{}]);
    expect(kinds("accel")).toEqual([{}]);
    expect(Object.values(back.notes).filter((m) => m.fermata).length).toBe(1);
    expect(Object.values(back.notes).filter((m) => m.atempo).length).toBe(1);
  });
  it("keeps a custom fermata hold and a rit./accel. target through the file, and reports nothing skipped", () => {
    const custom = doc({
      measureCount: 1,
      parts: [part("P1", "Piano", "piano", [note("a", 60, 0, 1), note("b", 62, 1, 1), note("c", 64, 2, 1), note("d", 65, 3, 1)])],
      marks: {
        notes: { a: { fermata: { hold: 2.5 } }, b: { fermata: {} } },
        ranges: [
          { mark: "rit", from: "a", to: "b", data: { target: 0.5 } },
          { mark: "accel", from: "c", to: "d", data: { target: 1.5 } },
        ],
        settings: {},
      },
    });
    const out = exportMusicXmlReport(custom);
    expect(out.skipped).toEqual([]);
    expect(out.xml).toContain('<other-notation type="single">audiorective:hold=2.5</other-notation>');
    expect(out.xml).toContain("<other-direction>audiorective:target=0.5</other-direction>");
    const back = importMusicXml(out.xml);
    expect(back.dropped).toEqual([]);
    const holds = Object.values(back.doc.marks.notes)
      .filter((m) => m.fermata)
      .map((m) => m.fermata);
    expect(holds).toEqual([{ hold: 2.5 }, {}]);
    expect(back.doc.marks.ranges.map((r) => [r.mark, r.data])).toEqual([
      ["rit", { target: 0.5 }],
      ["accel", { target: 1.5 }],
    ]);
  });
});

describe("app metadata (miscellaneous fields)", () => {
  const base = () => doc({ title: "M", measureCount: 1, parts: [part("P1", "Violin", "violin", [note("a", 67, 0, 1)])] });
  it("is written under identification/miscellaneous, between the work and the part list, and escaped", () => {
    const xml = exportMusicXml({ ...base(), metadata: { "app:one.P1.1": "a & b", "app:two": "<x>" } });
    const tree = parseXml(xml);
    expect(tree.children.map((c) => c.name)).toEqual(["work", "identification", "part-list", "part"]);
    const fields = tree.children[1].children[0].children;
    expect(tree.children[1].children[0].name).toBe("miscellaneous");
    expect(fields.map((f) => [f.name, f.attrs.name, f.text])).toEqual([
      ["miscellaneous-field", "app:one.P1.1", "a & b"],
      ["miscellaneous-field", "app:two", "<x>"],
    ]);
    expect(xml).toContain("&lt;x&gt;");
  });
  it("is written nowhere when the doc has none", () => {
    expect(exportMusicXml(base())).not.toContain("identification");
    expect(exportMusicXml({ ...base(), metadata: {} })).not.toContain("identification");
  });
  it("comes back as `doc.metadata` and is not reported as dropped", () => {
    const metadata = { "app:one.P1.1": "numbered", "app:two": "x y" };
    const back = roundTrip({ ...base(), metadata });
    expect(back.doc.metadata).toEqual(metadata);
    expect(back.dropped.some((d) => d.what.startsWith("identification"))).toBe(false);
  });
  it("leaves `metadata` out of a file that has none, and still reports a composer it does not keep", () => {
    expect(roundTrip(base()).doc.metadata).toBeUndefined();
    const xml = exportMusicXml({ ...base(), metadata: { "app:k": "v" } }).replace(
      "<identification>",
      '<identification><creator type="composer">N</creator>',
    );
    const back = importMusicXml(xml);
    expect(back.doc.metadata).toEqual({ "app:k": "v" });
    expect(back.dropped).toContainEqual({ what: "identification (composer, encoding)", where: "score", count: 1 });
  });
});
