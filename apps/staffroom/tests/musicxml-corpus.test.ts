/**
 * Sweeps a corpus of real MusicXML files through import, export and import again and writes, per file, how many notes
 * each part holds before and after. Does nothing unless CORPUS_LIST (a text file with one path per line) and
 * CORPUS_OUT (the JSON to write) are set; the files are read where they are and never copied:
 *
 *   CORPUS_LIST=/some/list.txt CORPUS_OUT=/some/out.json npx vitest run tests/musicxml-corpus.test.ts
 *
 * music21 ships such a corpus (`site-packages/music21/corpus/`); scripts/check-musicxml-music21.py reads the output.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { readMusicXmlFile } from "../src/mxl";
import { exportMusicXmlReport, importMusicXml, type ScoreDoc } from "@audiorective/score/musicxml";
import { playbackOrder } from "@audiorective/score";

const list = process.env.CORPUS_LIST;
const out = process.env.CORPUS_OUT;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

describe.skipIf(!list || !out)("corpus sweep", () => {
  it("imports, exports and imports every file", { timeout: 600_000 }, () => {
    const rows: Record<string, unknown>[] = [];
    const key = (d: ScoreDoc) => d.parts.map((p) => p.notes.map((n) => `${r6(n.start)}:${n.pitch}:${r6(n.duration)}`).sort());
    for (const file of readFileSync(list!, "utf8").split("\n").filter(Boolean)) {
      const row: Record<string, unknown> = { file };
      try {
        const first = importMusicXml(readMusicXmlFile(readFileSync(file)));
        const report = exportMusicXmlReport(first.doc);
        const second = importMusicXml(report.xml);
        const a = key(first.doc);
        const b = key(second.doc);
        row.parts = first.doc.parts.map((p) => p.instrument);
        row.before = a.map((x) => x.length);
        row.after = b.map((x) => x.length);
        row.same = JSON.stringify(a) === JSON.stringify(b);
        row.sameCount = JSON.stringify(row.before) === JSON.stringify(row.after);
        row.measures = [first.doc.measureCount, second.doc.measureCount];
        row.played = [
          playbackOrder(first.doc.measureCount, first.doc.repeats).order.length,
          playbackOrder(second.doc.measureCount, second.doc.repeats).order.length,
        ];
        row.dropped = first.dropped.filter((d) => /approx|finer|tuplet|128|shorten|moved/i.test(d.what)).map((d) => `${d.what}:${d.count}`);
        row.skipped = report.skipped.filter((d) => /approx|finer|tuplet|moved|shorten/i.test(d.what)).map((d) => `${d.what}@${d.where}:${d.count}`);
        if (!row.same) {
          const only = (x: string[], y: string[]) => {
            const left = new Map<string, number>();
            for (const k of y) left.set(k, (left.get(k) ?? 0) + 1);
            return x.filter((k) => (left.set(k, (left.get(k) ?? 0) - 1), left.get(k)! < 0));
          };
          row.lost = a.map((x, i) => only(x, b[i] ?? []).slice(0, 4));
          row.gained = b.map((x, i) => only(x, a[i] ?? []).slice(0, 4));
        }
      } catch (e) {
        row.error = String(e).slice(0, 200);
      }
      rows.push(row);
    }
    writeFileSync(out!, JSON.stringify(rows, null, 1));
  });
});
