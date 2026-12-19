import { describe, expect, it } from "vitest";
import { exportMusicXml, importMusicXml, type ScoreDoc } from "../src/score/musicxml";
import { playbackOrder, type RepeatMarks } from "../src/score/repeats";
import { doc, loadFixture, note, part } from "./musicxml-export-helpers";

/** A direction with words and a sound element, as MuseScore and Finale write them. */
const words = (text: string, sound = "", offset = "") =>
  `<direction placement="above"><direction-type><words>${text}</words></direction-type>${offset}${sound}</direction>`;
const SEGNO = `<direction placement="above"><direction-type><segno/></direction-type><sound segno="segno"/></direction>`;
const CODA = `<direction placement="above"><direction-type><coda/></direction-type><sound coda="coda"/></direction>`;
const TO_CODA = words("To Coda", `<sound tocoda="coda"/>`);
const DC_AL_CODA = words("D.C. al Coda", `<sound dacapo="yes"/>`);
const DS = words("D.S.", `<sound dalsegno="segno"/>`);

/** Whole-note measures, each with what sits before its note and after it. */
type Bar = { before?: string; after?: string; middle?: boolean };
const WHOLE = `<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note>`;
const half = (step: string) => `<note><pitch><step>${step}</step><octave>5</octave></pitch><duration>2</duration><type>half</type></note>`;
const score = (bars: Bar[]) =>
  `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">` +
  bars
    .map((b, i) => {
      const attrs = i === 0 ? `<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>` : "";
      const notes = b.middle ? half("C") + (b.after ?? "") + half("D") : WHOLE + (b.after ?? "");
      return `<measure number="${i + 1}">${attrs}${b.before ?? ""}${notes}</measure>`;
    })
    .join("") +
  `</part></score-partwise>`;

const read = (bars: Bar[]) => {
  const r = importMusicXml(score(bars));
  return { ...r, order: playbackOrder(r.doc.measureCount, r.doc.repeats).order, repeats: r.doc.repeats };
};
const plain: Bar = {};

describe("where a jump or target sits in its measure decides the measure that carries it", () => {
  it("the repeats fixture: To Coda and D.S. al Coda above the first note belong to the end of the measure before", () => {
    const { doc: d } = loadFixture("repeats");
    expect(d.repeats[3]).toMatchObject({ toCoda: true });
    expect(d.repeats[4]).toEqual({ jump: "dsAlCoda" });
    expect(d.repeats[6]).toEqual({ coda: true });
    expect(playbackOrder(d.measureCount, d.repeats).order).toEqual([0, 1, 2, 0, 1, 3, 4, 0, 1, 3, 6]);
  });

  describe("To Coda", () => {
    // six measures; D.C. al Coda ends measure 5, the Coda starts measure 6
    const piece = (toCoda: Bar[]) => [toCoda[0], toCoda[1], toCoda[2], plain, { after: DC_AL_CODA }, { before: CODA }];
    it("at the end of measure 3 plays measure 3 and then leaves for the Coda", () => {
      const r = read(piece([plain, plain, { after: TO_CODA }]));
      expect(r.repeats).toEqual({ 2: { toCoda: true }, 4: { jump: "dcAlCoda" }, 5: { coda: true } });
      expect(r.order).toEqual([0, 1, 2, 3, 4, 0, 1, 2, 5]);
    });
    it("above the first note of measure 3 leaves before measure 3 sounds", () => {
      const r = read(piece([plain, plain, { before: TO_CODA }]));
      expect(r.repeats).toEqual({ 1: { toCoda: true }, 4: { jump: "dcAlCoda" }, 5: { coda: true } });
      expect(r.order).toEqual([0, 1, 2, 3, 4, 0, 1, 5]);
    });
    it("with an offset that puts it at the end of the measure belongs to that measure", () => {
      const r = read(piece([plain, plain, { before: words("To Coda", `<sound tocoda="coda"/>`, "<offset>4</offset>") }]));
      expect(r.repeats[2]).toEqual({ toCoda: true });
      expect(r.order).toEqual([0, 1, 2, 3, 4, 0, 1, 2, 5]);
    });
    it("in the middle of a measure stays on it, which plays in full first", () => {
      const r = read(piece([plain, plain, { middle: true, after: TO_CODA }]));
      expect(r.repeats[2]).toEqual({ toCoda: true });
      expect(r.order).toEqual([0, 1, 2, 3, 4, 0, 1, 2, 5]);
    });
  });

  describe("D.S.", () => {
    // five measures with the Segno above the first note of measure 2
    const piece = (last: Bar) => [plain, { before: SEGNO }, plain, plain, last];
    it("at the end of the last measure plays the piece again from the Segno", () => {
      const r = read(piece({ after: DS }));
      expect(r.repeats).toEqual({ 1: { segno: true }, 4: { jump: "ds" } });
      expect(r.order).toEqual([0, 1, 2, 3, 4, 1, 2, 3, 4]);
    });
    it("above the first note of the last measure jumps before it sounds", () => {
      const r = read(piece({ before: DS }));
      expect(r.repeats).toEqual({ 1: { segno: true }, 3: { jump: "ds" } });
      expect(r.order).toEqual([0, 1, 2, 3, 1, 2, 3, 4]);
    });
  });

  describe("targets", () => {
    it("a Coda written after the last note of measure 5 is where measure 6 starts", () => {
      const r = read([plain, { after: TO_CODA }, plain, { after: DC_AL_CODA }, { after: CODA }, plain]);
      expect(r.repeats).toEqual({ 1: { toCoda: true }, 3: { jump: "dcAlCoda" }, 5: { coda: true } });
      expect(r.order).toEqual([0, 1, 2, 3, 0, 1, 5]);
    });
    it("a Coda above the first note of measure 6 is the same place", () => {
      const r = read([plain, { after: TO_CODA }, plain, { after: DC_AL_CODA }, plain, { before: CODA }]);
      expect(r.repeats).toEqual({ 1: { toCoda: true }, 3: { jump: "dcAlCoda" }, 5: { coda: true } });
      expect(r.order).toEqual([0, 1, 2, 3, 0, 1, 5]);
    });
    it("a Segno after the last note of measure 1 is where measure 2 starts", () => {
      const r = read([{ after: SEGNO }, plain, plain, { after: DS }]);
      expect(r.repeats).toEqual({ 1: { segno: true }, 3: { jump: "ds" } });
      expect(r.order).toEqual([0, 1, 2, 3, 1, 2, 3]);
    });
    it("a Coda after the last note of the last measure stays on it", () => {
      expect(read([plain, { after: CODA }]).repeats).toEqual({ 1: { coda: true } });
    });
  });

  it("a jump above the first note of measure 1 stays on measure 1 and is reported", () => {
    const r = read([{ before: words("Fine", `<sound fine="yes"/>`) }, plain]);
    expect(r.repeats).toEqual({ 0: { fine: true } });
    expect(r.dropped).toContainEqual({ what: "jump mark at the start of measure 1 (kept on measure 1)", where: "part P1", count: 1 });
  });

  it("a Fine above the first note of measure 3 ends the piece after measure 2", () => {
    const r = read([
      plain,
      plain,
      { before: words("Fine", `<sound fine="yes"/>`) },
      plain,
      { after: words("D.C. al Fine", `<sound dacapo="yes"/>`) },
    ]);
    expect(r.repeats).toEqual({ 1: { fine: true }, 4: { jump: "dcAlFine" } });
    expect(r.order).toEqual([0, 1, 2, 3, 4, 0, 1]);
  });
});

describe("our own files are unambiguous", () => {
  const marks: RepeatMarks = { 0: { segno: true }, 2: { toCoda: true }, 4: { jump: "dsAlCoda" }, 5: { coda: true } };
  const d: ScoreDoc = doc({
    measureCount: 6,
    parts: [
      part(
        "P1",
        "Violin",
        "violin",
        [0, 1, 2, 3, 4, 5].map((i) => note(`n${i}`, 60 + i, i * 4, 4)),
      ),
    ],
    repeats: marks,
  });
  const xml = exportMusicXml(d);
  const measure = (n: number) => xml.split(`<measure number="${n}">`)[1].split("</measure>")[0];

  it("writes targets before the notes of their measure and jumps after them, each with words and sound", () => {
    const m1 = measure(1);
    expect(m1.indexOf("<segno/>")).toBeGreaterThan(-1);
    expect(m1.indexOf("<segno/>")).toBeLessThan(m1.indexOf("<note>"));
    expect(m1).toContain('<sound segno="segno"/>');
    const m3 = measure(3);
    expect(m3.indexOf("<words>To Coda</words>")).toBeGreaterThan(m3.lastIndexOf("<note>"));
    expect(m3).toContain('<sound tocoda="coda"/>');
    const m5 = measure(5);
    expect(m5.indexOf("<words>D.S. al Coda</words>")).toBeGreaterThan(m5.lastIndexOf("<note>"));
    expect(m5).toContain('<sound dalsegno="segno"/>');
    const m6 = measure(6);
    expect(m6.indexOf("<coda/>")).toBeLessThan(m6.indexOf("<note>"));
    expect(m6).toContain('<sound coda="coda"/>');
  });

  it("round-trips with the same marks and the same playback order", () => {
    const back = importMusicXml(xml);
    expect(back.dropped).toEqual([]);
    expect(back.doc.repeats).toEqual(marks);
    expect(playbackOrder(back.doc.measureCount, back.doc.repeats)).toEqual(playbackOrder(d.measureCount, marks));
  });

  it("round-trips a Fine and a plain D.C. on a measure each, and marks on the first and last measure", () => {
    const edge: RepeatMarks = { 0: { coda: true, segno: true }, 2: { fine: true }, 3: { toCoda: true }, 5: { jump: "dcAlFine" } };
    const e = doc({ ...d, repeats: edge });
    const back = importMusicXml(exportMusicXml(e));
    expect(back.doc.repeats).toEqual(edge);
  });
});
