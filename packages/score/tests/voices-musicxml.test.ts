/** Voices in MusicXML: two voices of a staff are written with <voice> and <backup>, read back, and a file with more voices is folded. */
import { describe, expect, it } from "vitest";
import { exportMusicXml, importMusicXml, parseXml } from "../src/musicxml";
import { canonical, doc, note, part } from "./musicxml-export-helpers";

const held = () =>
  doc({
    measureCount: 2,
    parts: [
      part("P1", "Piano", "piano", [
        note("bass", 40, 0, 4),
        note("a", 64, 0, 1),
        note("b", 65, 1, 1),
        note("c", 67, 2, 1),
        note("d", 69, 3, 1),
        note("e", 72, 4, 4),
      ]),
    ],
  });

const staffOne = (xml: string) => {
  const p = parseXml(xml).children.find((c) => c.name === "part")!;
  return p.children[0].children.filter((c) => c.name === "note" || c.name === "backup");
};

describe("two voices in MusicXML", () => {
  it("writes the held bass as one note of its own voice, with a backup between the voices", () => {
    const items = staffOne(exportMusicXml(held()));
    const text = (n: (typeof items)[number], name: string) => n.children.find((c) => c.name === name)?.text;
    expect(items.filter((n) => n.name === "backup")).toHaveLength(1);
    const lowStaff = items.filter((n) => n.name === "note" && text(n, "staff") === "2");
    // the bass sits below middle C: staff 2, one whole note in its own voice
    expect(lowStaff.map((n) => text(n, "type"))).toEqual(["whole"]);
    expect(lowStaff[0].children.some((c) => c.name === "tie")).toBe(false);
    const upper = items.filter((n) => n.name === "note" && text(n, "staff") === "1");
    expect(upper.map((n) => text(n, "type"))).toEqual(["quarter", "quarter", "quarter", "quarter"]);
    // notes are in the order voice by voice; the voices of one staff have different numbers
    expect(new Set([...lowStaff, ...upper].map((n) => text(n, "voice"))).size).toBe(2);
  });

  it("keeps two voices of one staff across a trip, as explicit voices, with the same notes", () => {
    const d = doc({
      measureCount: 1,
      parts: [part("P1", "Piano", "piano", [note("low", 62, 0, 4), note("a", 72, 0, 1), note("b", 74, 1, 1), note("c", 76, 2, 2)])],
    });
    const xml = exportMusicXml(d);
    const back = importMusicXml(xml);
    expect(back.dropped).toEqual([]);
    expect(canonical(back.doc)).toEqual(canonical(d));
    const byPitch = new Map(back.doc.parts[0].notes.map((n) => [n.pitch, back.doc.voices?.[n.key]]));
    expect(byPitch.get(62)).toBe(2);
    expect([72, 74, 76].map((p) => byPitch.get(p))).toEqual([1, 1, 1]);
    // and the second export is the same text
    expect(exportMusicXml(back.doc)).toBe(xml);
  });

  it("writes an explicit voice of the doc", () => {
    const d = { ...held(), voices: { a: 2 as const } };
    const staff1 = staffOne(exportMusicXml(d)).filter((n) => n.name === "note");
    const voices = new Set(staff1.map((n) => n.children.find((c) => c.name === "voice")?.text));
    expect(voices.size).toBeGreaterThan(1);
  });

  it("folds a third voice into the nearer of the two and does not crash", () => {
    const xml = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
<note><pitch><step>C</step><octave>6</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
<backup><duration>4</duration></backup>
<note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>whole</type></note>
<backup><duration>4</duration></backup>
<note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><voice>3</voice><type>whole</type></note>
</measure></part></score-partwise>`;
    const { doc: d } = importMusicXml(xml);
    const voiceOf = (pitch: number) => d.voices?.[d.parts[0].notes.find((n) => n.pitch === pitch)!.key];
    expect(voiceOf(84)).toBe(1);
    expect(voiceOf(48)).toBe(2);
    expect(voiceOf(76)).toBe(1); // E5 is nearer C6 than C3
    expect(Object.values(d.voices ?? {}).every((v) => v === 1 || v === 2)).toBe(true);
    expect(d.parts[0].notes).toHaveLength(3);
  });

  it("leaves a staff written in one voice without explicit voices", () => {
    const d = doc({ measureCount: 1, parts: [part("P1", "Piano", "piano", [note("a", 72, 0, 2), note("b", 74, 2, 2)])] });
    expect(importMusicXml(exportMusicXml(d)).doc.voices).toBeUndefined();
  });
});
