import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportMusicXml, importMusicXml, MusicXmlError, type ScoreDoc } from "../src/musicxml";
import { validateData } from "../src/marks";
import { builtinRegistry } from "../src/builtin";
import { playbackOrder } from "../src/repeats";

const load = (name: string) => importMusicXml(readFileSync(join(import.meta.dirname, "fixtures/musicxml", `${name}.musicxml`), "utf8"));
/** [key, pitch, start, duration] of a part's notes. */
const rows = (doc: ScoreDoc, part = 0) => doc.parts[part].notes.map((n) => [n.key, n.pitch, n.start, n.duration] as const);
const near = (doc: ScoreDoc, expected: readonly (readonly [string, number, number, number])[], part = 0) => {
  const got = rows(doc, part);
  expect(got.map((r) => r[0])).toEqual(expected.map((r) => r[0]));
  expect(got.map((r) => r[1])).toEqual(expected.map((r) => r[1]));
  got.forEach((r, i) => {
    expect(r[2]).toBeCloseTo(expected[i][2], 6);
    expect(r[3]).toBeCloseTo(expected[i][3], 6);
  });
};
const wrap = (body: string, extra = "") =>
  `<score-partwise><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>${extra}</attributes>${body}</measure></part></score-partwise>`;
const q = (step: string, extra = "", octave = 4) =>
  `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>1</duration>${extra}</note>`;

describe("melody with a key, a meter and a tie across the bar", () => {
  const { doc, dropped } = load("melody");
  it("reads the header", () => {
    expect(doc.title).toBe("Little Tune");
    expect(doc.tempo).toBe(96);
    expect(doc.key).toEqual({ fifths: 1, mode: "major" });
    expect(doc.timeSignatures).toEqual([{ measure: 0, numerator: 3, denominator: 4 }]);
    expect(doc.measureCount).toBe(4);
    expect(doc.parts.map((p) => [p.id, p.name, p.instrument, p.transpose])).toEqual([["P1", "Melody", "violin", 0]]);
  });
  it("merges the tied D into one note of four beats", () => {
    near(doc, [
      ["p0n0", 67, 0, 1],
      ["p0n1", 71, 1, 1],
      ["p0n2", 74, 2, 4],
      ["p0n3", 78, 6, 1],
      ["p0n4", 75, 7, 1],
      ["p0n5", 74, 8, 1],
      ["p0n6", 67, 9, 3],
    ]);
  });
  it("records a spelling only where it differs from the key's default", () => {
    expect(doc.spelling).toEqual({ p0n4: "flat" }); // E-flat in G major (sharps by default); F-sharp is the default
    expect(doc.marks).toEqual({ notes: {}, ranges: [], settings: {} });
    expect(doc.repeats).toEqual({});
    expect(dropped).toEqual([]);
  });
});

describe("piano: two staves, a chord, two voices and backup", () => {
  const { doc, dropped } = load("piano");
  it("keeps every voice and staff in one part, simultaneous notes sorted high to low", () => {
    expect(doc.parts).toHaveLength(1);
    expect(doc.parts[0]).toMatchObject({ instrument: "piano", staves: 2 });
    near(doc, [
      ["p0n0", 76, 0, 2], // E5 of the chord
      ["p0n1", 72, 0, 2], // C5
      ["p0n2", 67, 0, 2], // voice 2: G4
      ["p0n3", 48, 0, 4], // bass staff: C3 whole
      ["p0n4", 79, 2, 2],
      ["p0n5", 65, 2, 2],
      ["p0n6", 43, 4, 2], // measure 2: G2 (rest after it adds no note)
      ["p0n7", 69, 6, 2], // forward 2 then A4
    ]);
    expect(doc.measureCount).toBe(2);
    expect(dropped).toEqual([]);
  });
});

describe("dotted values and triplets", () => {
  const { doc, dropped } = load("tuplets");
  it("changes meter from 6/8 to 2/4", () => {
    expect(doc.timeSignatures).toEqual([
      { measure: 0, numerator: 6, denominator: 8 },
      { measure: 2, numerator: 2, denominator: 4 },
    ]);
    expect(doc.measureCount).toBe(3);
    expect(doc.parts[0].instrument).toBe("flute");
  });
  it("places dotted quarters, eighths and exact eighth-note triplets", () => {
    near(doc, [
      ["p0n0", 72, 0, 1.5],
      ["p0n1", 72, 1.5, 1.5],
      ["p0n2", 74, 3, 1.5],
      ["p0n3", 76, 4.5, 0.5],
      ["p0n4", 77, 5, 0.5],
      ["p0n5", 79, 5.5, 0.5],
      ["p0n6", 69, 6, 1 / 3],
      ["p0n7", 71, 6 + 1 / 3, 1 / 3],
      ["p0n8", 72, 6 + 2 / 3, 1 / 3],
      ["p0n9", 74, 7, 1],
    ]);
    expect(dropped).toEqual([]);
  });
  it("derives a duration from the written type when <duration> is missing", () => {
    const { doc: d } = importMusicXml(
      wrap(
        `<note><pitch><step>C</step><octave>4</octave></pitch><type>quarter</type><dot/></note>` +
          `<note><pitch><step>D</step><octave>4</octave></pitch><type>eighth</type><time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification></note>`,
      ),
    );
    near(d, [
      ["p0n0", 60, 0, 1.5],
      ["p0n1", 62, 1.5, 1 / 3],
    ]);
  });
});

describe("a transposing B-flat clarinet", () => {
  const { doc, dropped } = load("clarinet");
  it("converts written to sounding pitch and the key to concert pitch", () => {
    expect(doc.parts[0]).toMatchObject({ name: "Clarinet in B♭", instrument: "clarinet", transpose: 2 });
    near(doc, [
      ["p0n0", 72, 0, 1], // written D5 sounds C5
      ["p0n1", 74, 1, 1],
      ["p0n2", 76, 2, 1],
      ["p0n3", 77, 3, 1],
    ]);
    expect(doc.key).toEqual({ fifths: 0 }); // written D major is concert C major
    expect(doc.spelling).toEqual({}); // F-sharp is the default in the written key
    expect(dropped).toEqual([]);
  });
});

describe("SATB with lyrics on two verses", () => {
  const { doc, dropped } = load("satb");
  it("maps the four parts to the voices", () => {
    expect(doc.title).toBe("Chorale & Verse");
    expect(doc.key).toEqual({ fifths: -1 });
    expect(doc.parts.map((p) => [p.name, p.instrument])).toEqual([
      ["Soprano", "soprano"],
      ["Alto", "alto"],
      ["Tenor", "tenor"],
      ["Bass", "bass"],
    ]);
    near(doc, [
      ["p0n0", 65, 0, 1],
      ["p0n1", 69, 1, 1],
      ["p0n2", 70, 2, 1],
      ["p0n3", 72, 3, 1],
    ]);
    near(doc, [["p3n0", 41, 0, 4]], 3);
    expect(doc.spelling).toEqual({ p1n1: "sharp" }); // G-sharp in F major (flats by default)
  });
  it("holds every verse of a note in one `lyric` mark", () => {
    expect(doc.marks.notes.p0n0).toEqual({
      lyric: {
        lines: [
          { text: "Hap", syllabic: "begin" },
          { text: "Now", syllabic: "single" },
        ],
      },
    });
    expect(doc.marks.notes.p0n1.lyric).toEqual({
      lines: [
        { text: "py", syllabic: "end" },
        { text: "sing", syllabic: "begin" },
      ],
    });
    expect(doc.marks.notes.p0n2.lyric).toEqual({
      lines: [
        { text: "days", syllabic: "single" },
        { text: "ing", syllabic: "end" },
      ],
    });
    expect(doc.marks.notes.p0n3.lyric).toEqual({ lines: [{ text: "are", syllabic: "single" }] });
    expect(doc.marks.notes.p1n0).toEqual({ lyric: { lines: [{ text: "Ah", syllabic: "single" }] } });
    expect(dropped).toEqual([{ what: "part group (brackets)", where: "score", count: 1 }]);
  });
  it("leaves a null where a note skips a verse", () => {
    const r = importMusicXml(
      wrap(
        q("C", `<lyric number="2"><syllabic>single</syllabic><text>two</text></lyric>`) +
          q("D", `<lyric><text>one</text></lyric><lyric number="3"><text>three</text></lyric>`),
      ),
    );
    expect(r.doc.marks.notes.p0n0.lyric).toEqual({ lines: [null, { text: "two", syllabic: "single" }] });
    expect(r.doc.marks.notes.p0n1.lyric).toEqual({ lines: [{ text: "one" }, null, { text: "three" }] });
  });
});

describe("guitar with a tab staff", () => {
  const { doc, dropped } = load("guitar");
  it("keeps the staff notes once and takes string and fret from the tab staff", () => {
    expect(doc.parts[0]).toMatchObject({ instrument: "guitar", staves: 2, transpose: 12 });
    near(doc, [
      ["p0n0", 52, 0, 1],
      ["p0n1", 53, 1, 1],
      ["p0n2", 55, 2, 1],
      ["p0n3", 57, 3, 1],
      ["p0n4", 59, 4, 2],
      ["p0n5", 60, 6, 2],
    ]);
    expect(doc.frets).toEqual({
      p0n0: { string: 4, fret: 2 },
      p0n1: { string: 4, fret: 3 },
      p0n2: { string: 3, fret: 0 },
      p0n3: { string: 3, fret: 2 },
      p0n4: { string: 2, fret: 0 },
      p0n5: { string: 2, fret: 1 },
    });
  });
  it("maps hammer-on, bend, slide, a palm-mute span and vibrato to the built-in guitar marks", () => {
    expect(doc.marks.notes).toEqual({
      p0n0: { "guitar.legato": {} },
      p0n2: { "guitar.bend": { semitones: 2 }, "guitar.pm": {} },
      p0n3: { "guitar.slide": {}, "guitar.pm": {} },
      p0n4: { "guitar.vibrato": {} },
    });
    expect(dropped).toEqual([]);
  });
  it("produces mark data the built-in marks accept", () => {
    const registry = builtinRegistry();
    for (const byMark of Object.values(doc.marks.notes))
      for (const [id, data] of Object.entries(byMark)) expect(validateData(registry.get(id)!.data, data), id).toBeNull();
  });
  it("a tab-only part keeps its own notes", () => {
    const tabOnly = wrap(
      q("E", "<voice>1</voice><notations><technical><string>6</string><fret>0</fret></technical></notations>"),
      `<clef><sign>TAB</sign><line>5</line></clef><staff-details><staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>2</tuning-octave></staff-tuning><staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning><staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>3</tuning-octave></staff-tuning><staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>3</tuning-octave></staff-tuning></staff-details>`,
    );
    const r = importMusicXml(tabOnly);
    expect(r.doc.parts[0].instrument).toBe("bassguitar"); // four strings
    expect(r.doc.frets).toEqual({ p0n0: { string: 6, fret: 0 } });
    expect(rows(r.doc)).toEqual([["p0n0", 64, 0, 1]]);
  });
});

describe("repeats, endings and a D.S. al Coda", () => {
  const { doc, dropped } = load("repeats");
  it("reads bars, endings and the jump signs by measure", () => {
    expect(doc.measureCount).toBe(7);
    expect(doc.repeats).toEqual({
      0: { startRepeat: true, segno: true },
      2: { endRepeat: { times: 2 }, volta: { passes: [1], measures: 1 } },
      // To Coda and D.S. al Coda are written above the first note of measures 5 and 6, so they take effect before those
      // measures sound: they belong to the ends of measures 4 and 5 (see jump-positions.test.ts)
      3: { volta: { passes: [2], measures: 1 }, toCoda: true },
      4: { jump: "dsAlCoda" },
      6: { coda: true },
    });
    expect(dropped).toEqual([]);
  });
  it("plays in the order the repeat rules define", () => {
    const { order, problems } = playbackOrder(doc.measureCount, doc.repeats);
    expect(problems).toEqual([]);
    // measures 1 2 3(ending 1) | 1 2 4(ending 2, To Coda: leaves for the Coda) then the Coda, measure 7;
    // D.S. al Coda at the end of measure 5 is never reached on the first pass, and "To Coda" is ignored before a jump.
    expect(order).toEqual([0, 1, 2, 0, 1, 3, 4, 0, 1, 3, 6]);
  });
  const small = (words: string, sound = "") =>
    `<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>${q("C", "", 5)}</measure><measure number="2">${q("D", "", 5)}<direction><direction-type><words>${words}</words></direction-type>${sound}</direction></measure></part></score-partwise>`;
  it.each([
    ["D.C. al Fine", { jump: "dcAlFine" }],
    ["D.C. al Coda", { jump: "dcAlCoda" }],
    ["D.C.", { jump: "dc" }],
    ["D.S. al Fine", { jump: "dsAlFine" }],
    ["D.S.", { jump: "ds" }],
    ["Fine", { fine: true }],
    ["To Coda", { toCoda: true }],
    ["Segno", { segno: true }],
    ["Coda", { coda: true }],
  ])("reads %s from the words", (words, marks) => {
    const r = importMusicXml(small(words));
    expect(r.doc.repeats).toEqual({ 1: marks });
    expect(r.dropped).toEqual([]);
  });
  it("reads jumps from sound attributes alone and counts a repeat without times as plain", () => {
    expect(importMusicXml(small("", `<sound dacapo="yes"/>`)).doc.repeats).toEqual({ 1: { jump: "dc" } });
    expect(importMusicXml(small("", `<sound fine="yes"/>`)).doc.repeats).toEqual({ 1: { fine: true } });
    expect(importMusicXml(small("", `<sound dalsegno="s"/>`)).doc.repeats).toEqual({ 1: { jump: "ds" } });
    const back = importMusicXml(
      `<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>${q("C")}<barline location="right"><repeat direction="backward"/></barline></measure></part></score-partwise>`,
    );
    expect(back.doc.repeats).toEqual({ 0: { endRepeat: {} } });
  });
  it("spans a two-measure ending and reports one that never stops", () => {
    const two = importMusicXml(
      `<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1">` +
        `<measure number="1"><attributes><divisions>1</divisions></attributes><barline location="left"><ending number="1, 2" type="start"/></barline>${q("C")}</measure>` +
        `<measure number="2">${q("D")}<barline location="right"><ending number="1, 2" type="stop"/></barline></measure>` +
        `<measure number="3"><barline location="left"><ending number="3" type="start"/></barline>${q("E")}</measure></part></score-partwise>`,
    );
    expect(two.doc.repeats).toEqual({ 0: { volta: { passes: [1, 2], measures: 2 } }, 2: { volta: { passes: [3], measures: 1 } } });
    expect(two.dropped).toEqual([{ what: "ending bracket without a stop", where: "part P1", count: 1 }]);
  });
  it("reads tempo from a metronome mark with a dotted unit and keeps every later tempo change", () => {
    const r = importMusicXml(
      wrap(
        `<direction><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>80</per-minute></metronome></direction-type></direction>${q("C")}` +
          `<direction><direction-type><metronome><beat-unit>half</beat-unit><per-minute>50</per-minute></metronome></direction-type></direction>${q("D")}`,
      ),
    );
    expect(r.doc.tempo).toBe(120);
    expect(r.doc.tempoChanges).toEqual([{ measure: 0, offset: 1, bpm: 100 }]);
    expect(r.dropped).toEqual([]);
  });
});

describe("dynamics, articulations, a hairpin and a slur", () => {
  const { doc, dropped } = load("dynamics");
  it("reads the notes and the tempo", () => {
    expect(doc.tempo).toBe(100);
    expect(rows(doc).map((r) => [r[1], r[2], r[3]])).toEqual([
      [72, 0, 1],
      [74, 1, 1],
      [76, 2, 1],
      [77, 3, 1],
      [79, 4, 1],
      [77, 5, 1],
      [76, 6, 1],
      [74, 7, 1],
    ]);
  });
  it("attaches dynamics to the next note and articulations to their own", () => {
    expect(doc.marks.notes).toEqual({
      p0n0: { dynamic: { level: "p" } },
      p0n4: { dynamic: { level: "f" }, staccato: {} },
      p0n5: { tenuto: {} },
      p0n6: { dynamic: { level: "f" }, accent: {} }, // sfz is kept as the nearest level, f
    });
  });
  it("runs hairpins from the first note at the start to the last note at or before the stop, and slurs between their notes", () => {
    expect(doc.marks.ranges).toEqual([
      { mark: "slur", from: "p0n0", to: "p0n3", data: {} },
      { mark: "hairpin", from: "p0n2", to: "p0n4", data: { direction: "crescendo" } },
      { mark: "hairpin", from: "p0n6", to: "p0n7", data: { direction: "diminuendo" } },
    ]);
  });
  it("accepts every produced mark through the built-in registry and reports what it could not keep", () => {
    const registry = builtinRegistry();
    for (const byMark of Object.values(doc.marks.notes))
      for (const [id, data] of Object.entries(byMark)) expect(validateData(registry.get(id)!.data, data), id).toBeNull();
    for (const r of doc.marks.ranges) expect(validateData(registry.get(r.mark)!.data, r.data), r.mark).toBeNull();
    expect(dropped).toEqual([
      { what: "articulation strong-accent", where: "part P1", count: 1 },
      { what: "dynamic sfz (kept as f)", where: "part P1", count: 1 },
      { what: "text direction", where: "part P1", count: 1 },
    ]);
  });
  it("maps the other dynamic marks to the nearest of pp to ff", () => {
    const r = importMusicXml(
      wrap(
        `<direction><direction-type><dynamics><ppp/></dynamics></direction-type></direction>${q("C")}<direction><direction-type><dynamics><fff/></dynamics></direction-type></direction>${q("D")}`,
      ),
    );
    expect(r.doc.marks.notes).toEqual({ p0n0: { dynamic: { level: "pp" } }, p0n1: { dynamic: { level: "ff" } } });
    expect(r.dropped.map((d) => d.what)).toEqual(["dynamic fff (kept as ff)", "dynamic ppp (kept as pp)"]);
  });
  it("keeps staccatissimo as staccato and reports it, and counts a slur that never ends", () => {
    const r = importMusicXml(
      wrap(q("C", `<notations><articulations><staccatissimo/></articulations><slur type="start" number="1"/></notations>`) + q("D")),
    );
    expect(r.doc.marks.notes.p0n0).toEqual({ staccato: {} });
    expect(r.dropped.map((d) => [d.what, d.count])).toEqual([
      ["slur without an end", 1],
      ["staccatissimo (kept as staccato)", 1],
    ]);
  });
});

describe("a deliberately messy file", () => {
  const { doc, dropped } = load("messy");
  it("still reads the notes, ignoring the grace note and unknown elements, and reads the percussion part as a drum part", () => {
    expect(doc.title).toBe("Messy <Piece>");
    expect(doc.parts.map((p) => [p.id, p.instrument])).toEqual([
      ["P1", "violin"],
      ["P2", "drums"],
    ]);
    // Two unpitched notes on the snare's line, with no instrument to name them: read by where they sit.
    near(
      doc,
      [
        ["p1n0", 38, 0, 1],
        ["p1n1", 38, 1, 1],
      ],
      1,
    );
    near(doc, [
      ["p0n0", 72, 0, 1],
      ["p0n1", 76, 1, 1],
      ["p0n2", 58, 2, 2],
    ]);
    expect(doc.key).toEqual({ fifths: 0 });
    expect(doc.timeSignatures).toEqual([{ measure: 0, numerator: 2, denominator: 4 }]);
    expect(doc.measureCount).toBe(2);
    expect(doc.marks).toEqual({ notes: { p0n1: { "app.chord": { symbol: "C" } } }, ranges: [], settings: {} });
  });
  it("counts everything it could not hold", () => {
    expect(dropped).toEqual([
      { what: "beaming", where: "part P1", count: 1 },
      { what: "credit text", where: "score", count: 2 },
      { what: "fermata", where: "part P1", count: 1 },
      { what: "figured bass", where: "part P1", count: 1 },
      { what: "grace note", where: "part P1", count: 1 },
      { what: "identification (composer, encoding)", where: "score", count: 1 },
      { what: "mid-piece clef change", where: "part P1", count: 1 },
      { what: "mid-piece key change", where: "part P1", count: 1 },
      { what: "ornament trill-mark", where: "part P1", count: 1 },
      { what: "page and system layout", where: "part P1", count: 1 },
      { what: "page layout, scaling and fonts", where: "score", count: 1 },
      { what: "pedal mark", where: "part P1", count: 1 },
      { what: "stem direction", where: "part P1", count: 2 },
      { what: "technical fingering", where: "part P1", count: 1 },
      { what: "text direction", where: "part P1", count: 1 },
      { what: "unknown element foo-bar", where: "part P1", count: 1 },
      { what: "unknown element foo:unknown-attributes-child", where: "part P1", count: 1 },
      { what: "unknown element weird", where: "part P1", count: 1 },
    ]);
  });
});

describe("chord symbols", () => {
  const harmony = (inner: string) => `<harmony>${inner}</harmony>`;
  const read = (inner: string, extra = "") => importMusicXml(wrap(harmony(inner) + q("C", extra))).doc.marks.notes.p0n0?.["app.chord"];
  it("builds the symbol from root, kind text and bass", () => {
    expect(read(`<root><root-step>B</root-step><root-alter>-1</root-alter></root><kind>major</kind><bass><bass-step>D</bass-step></bass>`)).toEqual({
      symbol: "Bb/D",
    });
    expect(read(`<root><root-step>F</root-step><root-alter>1</root-alter></root><kind text="dim7">diminished-seventh</kind>`)).toEqual({
      symbol: "F#dim7",
    });
  });
  it("falls back to a usual suffix when the kind has no text", () => {
    expect(read(`<root><root-step>A</root-step></root><kind>minor-seventh</kind>`)).toEqual({ symbol: "Am7" });
  });
  it("reads a words direction tagged as a chord symbol", () => {
    const r = importMusicXml(wrap(`<direction id="chord-p0n0"><direction-type><words>N.C.</words></direction-type></direction>${q("C")}`));
    expect(r.doc.marks.notes.p0n0).toEqual({ "app.chord": { symbol: "N.C." } });
    expect(r.dropped).toEqual([]);
  });
  it("counts a harmony without a root", () => {
    const r = importMusicXml(wrap(harmony(`<function>V</function><kind>major</kind>`) + q("C")));
    expect(r.dropped).toEqual([{ what: "chord symbol", where: "part P1", count: 1 }]);
  });
});

describe("instrument mapping", () => {
  const withPart = (name: string, attrs = "", score = "") =>
    importMusicXml(
      `<score-partwise><part-list><score-part id="P1"><part-name>${name}</part-name>${score}</score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions>${attrs}</attributes>${q("C", "", 5)}</measure></part></score-partwise>`,
    ).doc.parts[0].instrument;
  const G = `<clef><sign>G</sign><line>2</line></clef>`;
  it.each([
    ["Flute 1", G, "", "flute"],
    ["Violoncello", "", "", "cello"],
    ["Va.", "", "", "viola"],
    ["Trumpet in C", G, "", "trumpet"],
    ["Electric Guitar", G, "", "electric"],
    ["Lead", G, `<score-instrument id="i1"><instrument-name>Distortion Guitar</instrument-name></score-instrument>`, "drive"],
    ["Bass Guitar", `<clef><sign>F</sign><line>4</line></clef>`, "", "bassguitar"],
    ["Keys", "", `<midi-instrument id="i1"><midi-channel>1</midi-channel><midi-program>1</midi-program></midi-instrument>`, "piano"],
    [
      "Lead",
      G,
      `<score-instrument id="i1"><instrument-name>x</instrument-name><instrument-sound>strings.violin</instrument-sound></score-instrument>`,
      "violin",
    ],
    [
      "Pad",
      `<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>`,
      "",
      "piano",
    ],
    ["Voice", `<clef><sign>F</sign><line>4</line></clef>`, "", "cello"],
    ["Voice", `<clef><sign>C</sign><line>3</line></clef>`, "", "viola"],
    ["Whatever", G, "", "violin"],
    [
      "Bass",
      `<clef><sign>F</sign><line>4</line></clef>`,
      `<score-instrument id="i1"><instrument-name>Bass</instrument-name><instrument-sound>voice.bass</instrument-sound></score-instrument>`,
      "bass",
    ],
    ["Whatever", `${G}<transpose><chromatic>-2</chromatic></transpose>`, "", "clarinet"],
  ])("%s -> %s", (name, attrs, score, expected) => {
    expect(withPart(name, attrs, score)).toBe(expected);
  });
});

describe("tied notes, unisons and microtones", () => {
  it("merges a chain of three tied notes, also across voices kept apart", () => {
    const tie = (t: string) => `<tie type="${t}"/>`;
    const r = importMusicXml(wrap(q("C", tie("start")) + q("C", tie("stop") + tie("start")) + q("C", tie("stop")) + q("D")));
    expect(rows(r.doc)).toEqual([
      ["p0n0", 60, 0, 3],
      ["p0n1", 62, 3, 1],
    ]);
  });
  it("collapses identical simultaneous unisons and reports them", () => {
    const r = importMusicXml(wrap(q("C", "<voice>1</voice>") + `<backup><duration>1</duration></backup>` + q("C", "<voice>2</voice>")));
    expect(rows(r.doc)).toEqual([["p0n0", 60, 0, 1]]);
    expect(r.dropped).toEqual([{ what: "doubled unison note merged", where: "part P1", count: 1 }]);
  });
  it("rounds a quarter-tone alteration and reports it", () => {
    const r = importMusicXml(wrap(`<note><pitch><step>C</step><alter>0.5</alter><octave>4</octave></pitch><duration>1</duration></note>`));
    expect(r.doc.parts[0].notes[0].pitch).toBe(61);
    expect(r.dropped).toEqual([{ what: "microtonal alteration", where: "part P1", count: 1 }]);
  });
  it("uses the note's dynamics attribute for velocity", () => {
    const r = importMusicXml(wrap(`<note dynamics="100"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>`));
    expect(r.doc.parts[0].notes[0].velocity).toBeCloseTo(90 / 127, 6);
  });
  it("starts a pickup measure's successor right after its content", () => {
    const r = importMusicXml(
      `<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1"><measure number="0" implicit="yes"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${q("G")}</measure><measure number="1">${q("C", "", 5)}</measure></part></score-partwise>`,
    );
    expect(rows(r.doc)).toEqual([
      ["p0n0", 67, 0, 1],
      ["p0n1", 72, 1, 1],
    ]);
  });
});

describe("a pickup measure", () => {
  const score = (first: string, extra = "") =>
    `<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1"><measure number="${first}"${extra}><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${q("G")}</measure><measure number="1">${q("C", "", 5)}${q("D", "", 5)}${q("E", "", 5)}${q("F", "", 5)}</measure></part></score-partwise>`;
  it("gets a bar of its own length, so the next bar line falls where the file puts it", () => {
    const r = importMusicXml(score("0", ' implicit="yes"'));
    expect(r.doc.timeSignatures).toEqual([
      { measure: 0, numerator: 1, denominator: 4 },
      { measure: 1, numerator: 4, denominator: 4 },
    ]);
    expect(r.doc.measureCount).toBe(2);
  });
  it("is recognised by its number 0 when the file does not say implicit", () => {
    const r = importMusicXml(score("0"));
    expect(r.doc.timeSignatures[0]).toEqual({ measure: 0, numerator: 1, denominator: 4 });
    expect(rows(r.doc).map((x) => x[2])).toEqual([0, 1, 2, 3, 4]);
  });
  it("is not made short when it is a full first measure", () => {
    const r = importMusicXml(score("1"));
    expect(r.doc.timeSignatures).toEqual([{ measure: 0, numerator: 4, denominator: 4 }]);
  });
  it("survives export and import", () => {
    const r = importMusicXml(score("0"));
    const back = importMusicXml(exportMusicXml(r.doc));
    expect(back.doc.timeSignatures).toEqual(r.doc.timeSignatures);
    expect(rows(back.doc)).toEqual(rows(r.doc));
  });
});

describe("a bar split in two measures", () => {
  it("keeps both short measures as bars of their own length, so the notes after them stay where the file puts them", () => {
    const measure = (n: string, notes: string) => `<measure number="${n}">${notes}</measure>`;
    const head = `<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>`;
    const r = importMusicXml(
      `<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1">` +
        `<measure number="1">${head}${q("C")}${q("D")}${q("E")}${q("F")}</measure>` +
        measure("2", `${q("G")}${q("A")}${q("B")}`) +
        measure("2a", `${q("C", "", 5)}`) +
        measure("3", `${q("D", "", 5)}${q("E", "", 5)}${q("F", "", 5)}${q("G", "", 5)}`) +
        `</part></score-partwise>`,
    );
    expect(r.doc.timeSignatures).toEqual([
      { measure: 0, numerator: 4, denominator: 4 },
      { measure: 1, numerator: 3, denominator: 4 },
      { measure: 2, numerator: 1, denominator: 4 },
      { measure: 3, numerator: 4, denominator: 4 },
    ]);
    expect(rows(r.doc).map((x) => x[2])).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});

describe("what is not MusicXML", () => {
  it.each([
    ["empty input", "", /Empty input/],
    ["plain text", "hello", /Not valid XML/],
    ["broken XML", "<score-partwise><part>", /Not valid XML.*line 1, column/],
    ["another XML format", "<html><body/></html>", /Not MusicXML.*<html>/],
    ["a timewise score", "<score-timewise><part-list/></score-timewise>", /score-timewise.*not supported/],
    ["a zipped .mxl", "PK\u0003\u0004binary", /compressed .mxl/],
    ["a score with no part", "<score-partwise><part-list/></score-partwise>", /no <part>/],
  ])("rejects %s with a clear error", (_name, input, message) => {
    expect(() => importMusicXml(input)).toThrow(MusicXmlError);
    expect(() => importMusicXml(input)).toThrow(message);
  });
  it("is plain data: it survives a JSON round trip", () => {
    for (const name of ["melody", "piano", "satb", "guitar", "repeats", "dynamics", "messy"]) {
      const r = load(name);
      expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    }
  });
});
