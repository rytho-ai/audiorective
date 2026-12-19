import { Project } from "@audiorective/daw/project";
import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import { importScore, readScoreDoc } from "@audiorective/daw/score";
import { summarizeDropped } from "../src/import-report";
import { exportMusicXmlReport, importMusicXml } from "@audiorective/score/musicxml";
import { doc, fixtureText, note, part } from "../../../packages/score/tests/musicxml-export-helpers";

const APPROX = /^approximated note/;
const starts = (d: ReturnType<typeof importMusicXml>["doc"], measure: number) => {
  const from = measure * 4;
  return d.parts[0].notes.filter((n) => n.start >= from - 1e-9 && n.start < from + 4 - 1e-9).map((n) => [n.pitch, n.start - from, n.duration]);
};
const near = (rows: number[][], want: number[][]) => {
  expect(rows).toHaveLength(want.length);
  rows.forEach((r, i) => r.forEach((x, j) => expect(x).toBeCloseTo(want[i][j], 6)));
};

describe("notes the layout cannot write exactly (approximated.musicxml: a quintuplet, 128th notes, exact 32nd and 64th notes)", () => {
  const text = fixtureText("approximated");
  const imported = importMusicXml(text);

  it("keeps every note at its true start and length", () => {
    near(starts(imported.doc, 0), [
      [72, 0, 0.2],
      [74, 0.2, 0.2],
      [76, 0.4, 0.2],
      [77, 0.6, 0.2],
      [79, 0.8, 0.2],
    ]);
    near(starts(imported.doc, 1), [
      [72, 0, 1 / 32],
      [74, 1 / 32, 1 / 32],
      [76, 2 / 32, 1 / 16],
    ]);
    near(starts(imported.doc, 2), [
      [72, 0, 0.125],
      [74, 0.125, 0.0625],
      [76, 0.1875, 0.0625],
    ]);
  });

  it("lists the quintuplet and the 128th notes in dropped as approximated, and not the exact 32nd and 64th notes", () => {
    const rows = imported.dropped.filter((d) => APPROX.test(d.what));
    const by = (what: string) => rows.filter((d) => d.what === what);
    expect(by("approximated note: off the notation grid").length).toBeGreaterThanOrEqual(4);
    expect(by("approximated note: finer than a 64th")).toHaveLength(2);
    expect(rows.every((d) => d.where.startsWith("part P1, measure 1,") || d.where.startsWith("part P1, measure 2,"))).toBe(true);
    expect(rows.some((d) => d.where.startsWith("part P1, measure 3"))).toBe(false);
    expect(rows[0].where).toMatch(/starts \S+, length \S+ beat, written \S+ and \S+/);
  });

  it("shows the counts in the import dialog's rows", () => {
    const rows = summarizeDropped(imported.dropped).filter((r) => APPROX.test(r.raw));
    expect(rows.map((r) => [r.raw, r.count])).toContainEqual(["approximated note: finer than a 64th", 2]);
    expect(rows.every((r) => !r.label.startsWith("approximated"))).toBe(true);
  });

  it("keeps the true positions in the Project after the import", () => {
    const project = new Project();
    const dropped = importScore(project, text, { env: { registry: appRegistry(), beatsPerSecond: 2 } });
    expect(dropped.some((d) => APPROX.test(d.what))).toBe(true);
    const d = readScoreDoc(project);
    near(starts(d, 0), [
      [72, 0, 0.2],
      [74, 0.2, 0.2],
      [76, 0.4, 0.2],
      [77, 0.6, 0.2],
      [79, 0.8, 0.2],
    ]);
    near(starts(d, 1), [
      [72, 0, 1 / 32],
      [74, 1 / 32, 1 / 32],
      [76, 2 / 32, 1 / 16],
    ]);
  });

  it("reports in the export which notes it had to move or shorten, with part, measure and amount", () => {
    const { skipped } = exportMusicXmlReport(imported.doc);
    const whats = new Set(skipped.map((s) => s.what));
    expect([...whats].every((w) => ["note moved", "note shortened", "note lengthened"].includes(w))).toBe(true);
    const lines = skipped.map((s) => `${s.what} | ${s.where}`);
    // the 128th note at beat 1 of measure 2 is written as a 64th: three ticks long instead of 1.5
    expect(lines.some((l) => /^note lengthened \| part P1, measure 2, beat 1: 0\.0313 beat longer, from 0\.0313 to 0\.0625$/.test(l))).toBe(true);
    // the quintuplet's second note starts 0.2 beat in and is written at 0.1875
    expect(lines.some((l) => /^note moved \| part P1, measure 1, beat 1\.2: 0\.0125 beat earlier, from beat 1\.2 to beat 1\.1875$/.test(l))).toBe(
      true,
    );
    expect(skipped.every((s) => s.where.startsWith("part P1, measure "))).toBe(true);
    expect(skipped.some((s) => s.where.includes("measure 3"))).toBe(false);
  });

  it("does not report a triplet whose length the file rounded to whole divisions (85 of 256 is 0.332 beat)", () => {
    const note = (step: string, start: boolean) =>
      `<note><pitch><step>${step}</step><octave>5</octave></pitch><duration>85</duration><type>eighth</type><time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification></note>`;
    const xml = `<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>256</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${note("C", true)}${note("D", false)}${note("E", false)}<note><rest/><duration>769</duration></note></measure></part></score-partwise>`;
    const r = importMusicXml(xml);
    expect(r.doc.parts[0].notes.map((n) => n.duration)).toEqual([85 / 256, 85 / 256, 85 / 256]);
    expect(r.dropped.filter((d) => APPROX.test(d.what))).toEqual([]);
  });

  it("names a triplet in a compound meter as its own cause", () => {
    const note = (step: string) =>
      `<note><pitch><step>${step}</step><octave>5</octave></pitch><duration>2</duration><type>eighth</type><time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification></note>`;
    const xml = `<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>6</divisions><time><beats>6</beats><beat-type>8</beat-type></time></attributes>${note("C")}${note("D")}${note("E")}<note><rest/><duration>12</duration></note></measure></part></score-partwise>`;
    const rows = importMusicXml(xml).dropped.filter((d) => APPROX.test(d.what));
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((d) => d.what))).toEqual(new Set(["approximated note: triplet in a compound meter"]));
  });

  it("exports nothing to report for a part that is exact", () => {
    const exact = doc({ parts: [part("P1", "Flute", "flute", [note("a", 72, 0, 0.125), note("b", 74, 0.125, 0.0625), note("c", 76, 1, 1 / 3)])] });
    expect(exportMusicXmlReport(exact).skipped).toEqual([]);
    expect(importMusicXml(exportMusicXmlReport(exact).xml).dropped.filter((d) => APPROX.test(d.what))).toEqual([]);
  });
});
