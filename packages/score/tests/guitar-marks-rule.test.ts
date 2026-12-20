/** The guitar techniques belong to parts with a tab staff: the helpers that say so, and what a MusicXML import does with them elsewhere. */
import { describe, expect, it } from "vitest";
import { acceptsGuitarMarks, INSTRUMENTS, isGuitarMark, isTab, withoutStrayGuitarMarks } from "../src";
import { importMusicXml } from "../src/musicxml";
import type { MarksData } from "../src/marks";

const marks = (notes: MarksData["notes"]): MarksData => ({ notes, ranges: [], settings: {} });

describe("acceptsGuitarMarks", () => {
  it("is true for every instrument with a tab staff and no other", () => {
    const yes = Object.values(INSTRUMENTS).filter((i) => acceptsGuitarMarks(i.id));
    expect(yes.map((i) => i.id).sort()).toEqual(["bassguitar", "drive", "electric", "guitar"].sort());
    for (const i of Object.values(INSTRUMENTS)) expect(acceptsGuitarMarks(i.id)).toBe(i.staves.some(isTab));
  });
  it("knows the five technique marks", () => {
    for (const id of ["guitar.bend", "guitar.slide", "guitar.legato", "guitar.pm", "guitar.vibrato"]) expect(isGuitarMark(id)).toBe(true);
    expect(isGuitarMark("staccato")).toBe(false);
  });
});

describe("withoutStrayGuitarMarks", () => {
  const data = marks({
    a: { "guitar.slide": {}, staccato: {} },
    b: { "guitar.pm": {} },
    c: { "guitar.bend": { semitones: 1 } },
  });
  it("leaves out the techniques on notes of a part without a tab staff, and nothing else", () => {
    const out = withoutStrayGuitarMarks(data, [
      { instrument: "piano", notes: [{ id: "a" }, { id: "b" }] },
      { instrument: "guitar", notes: [{ id: "c" }] },
    ]);
    expect(out.notes).toEqual({ a: { staccato: {} }, c: { "guitar.bend": { semitones: 1 } } });
    // the data itself is untouched: switching the part back restores the marks
    expect(data.notes.b).toEqual({ "guitar.pm": {} });
  });
  it("returns the same object when nothing is out of place", () => {
    expect(withoutStrayGuitarMarks(data, [{ instrument: "guitar", notes: [{ id: "a" }, { id: "b" }, { id: "c" }] }])).toBe(data);
    expect(withoutStrayGuitarMarks(data, [{ instrument: "piano", notes: [{ id: "zzz" }] }])).toBe(data);
  });
});

describe("MusicXML import of a technique on a part without a tab staff", () => {
  const wrap = (technical: string) =>
    `<score-partwise><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>` +
    `<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><notations><technical>${technical}</technical><articulations><staccato/></articulations></notations></note>` +
    `<note><pitch><step>D</step><octave>4</octave></pitch><duration>3</duration></note></measure></part></score-partwise>`;

  it("drops the technique, keeps the other marks of the note and lists what it dropped", () => {
    const { doc, dropped } = importMusicXml(wrap('<hammer-on type="start">H</hammer-on><bend><bend-alter>2</bend-alter></bend>'));
    expect(doc.parts[0].instrument).toBe("violin");
    expect(doc.marks.notes.p0n0).toEqual({ staccato: {} });
    expect(dropped.filter((d) => d.what.startsWith("guitar technique")).map((d) => [d.what, d.where, d.count])).toEqual([
      ["guitar technique bend on a part without a tab staff", "part P1", 1],
      ["guitar technique legato on a part without a tab staff", "part P1", 1],
    ]);
  });
  it("leaves a note with nothing else without an entry at all", () => {
    const { doc } = importMusicXml(wrap("<bend><bend-alter>1</bend-alter></bend>").replace("<staccato/>", ""));
    expect(doc.marks.notes.p0n0).toBeUndefined();
  });
});
