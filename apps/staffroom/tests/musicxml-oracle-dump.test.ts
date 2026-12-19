/**
 * Writes the exported MusicXML of every fixture and of the built docs, with what each doc says it holds, for
 * scripts/check-musicxml-music21.py to compare against music21. Does nothing unless MUSICXML_DUMP_DIR is set:
 *
 *   MUSICXML_DUMP_DIR=/some/dir npx vitest run tests/musicxml-oracle-dump.test.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "vitest";
import { drumForKey } from "../src/score/drums";
import { INSTRUMENTS, writtenKey } from "../src/score/instruments";
import { exportMusicXml, importMusicXml, parseChordSymbol, type ScoreDoc } from "../src/score/musicxml";
import { playbackOrder } from "../src/score/repeats";
import { appRegistry } from "../src/app-marks";
import { readScoreDoc, syncScore } from "../src/binding";
import { TEMPLATES, createScore } from "../src/templates";
import { rockBand } from "./drum-song";
import { doc, FIXTURES, loadFixture, note, part, randomDoc, richDoc, tripletCases } from "./musicxml-export-helpers";

const dir = process.env.MUSICXML_DUMP_DIR;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const M21_ROOT = (root: string) => root.replace("b", "-");

/** What music21 cannot be asked: its repeat expander gives up on, or plays differently, some combinations. */
type Expansion = { check: boolean; note?: string };

function expectation(name: string, d: ScoreDoc, expansion: Expansion) {
  const order = playbackOrder(d.measureCount, d.repeats);
  // music21 takes repeats and endings again after a D.C. or D.S.; the app, like MuseScore's default, does not
  const afterJump = playbackOrder(d.measureCount, d.repeats, { repeatsAfterJump: true });
  return {
    name,
    measureCount: d.measureCount,
    tempo: d.tempo,
    timeSignatures: d.timeSignatures.map((t) => [t.measure + 1, t.numerator, t.denominator]),
    playedMeasures: order.order.length,
    order: order.order.map((m) => m + 1),
    orderRepeatsAfterJump: afterJump.order.map((m) => m + 1),
    hasJump: Object.values(d.repeats).some((v) => v.jump),
    expansion,
    parts: d.parts.map((p) => {
      const inst = INSTRUMENTS[p.instrument];
      const keys = new Map(p.notes.map((n) => [n.key, n]));
      const own = (id: string) => keys.has(id);
      const lyrics: unknown[] = [];
      const dynamics: unknown[] = [];
      const chords: unknown[] = [];
      for (const [k, marks] of Object.entries(d.marks.notes)) {
        const n = keys.get(k);
        if (!n) continue;
        const lines = (marks.lyric as { lines?: ({ text: string; syllabic?: string } | null)[] } | undefined)?.lines ?? [];
        lines.forEach((l, i) => l && lyrics.push([r6(n.start), i + 1, l.text, l.syllabic ?? null]));
        if (marks.dynamic) dynamics.push([r6(n.start), (marks.dynamic as { level: string }).level]);
        const symbol = (marks["app.chord"] as { symbol?: string } | undefined)?.symbol;
        const c = symbol ? parseChordSymbol(symbol) : undefined;
        if (c) chords.push([r6(n.start), M21_ROOT(c.root), c.kind, c.bass ? M21_ROOT(c.bass) : null]);
      }
      const ranges = d.marks.ranges.filter((r) => own(r.from) && own(r.to));
      return {
        id: p.id,
        instrument: p.instrument,
        plainStaves: Math.max(1, Math.min(p.staves, inst.staves.length) - (inst.staves.filter((s) => s.tab).length ? 1 : 0)),
        writtenFifths: writtenKey(d.key.fifths, p.transpose % 12 === 0 ? 0 : p.transpose),
        transpose: p.transpose,
        notes: p.notes.map((n) => [r6(n.start), n.pitch, r6(n.duration)]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]),
        // A drum hit is its place on the staff: start, where it sits and its notehead, which is what the unpitched note says.
        drums:
          p.instrument === "drums"
            ? p.notes
                .map((n) => [r6(n.start), drumForKey(n.pitch)?.position ?? "b/4", drumForKey(n.pitch)?.notehead ?? "normal", n.pitch] as const)
                .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]))
            : undefined,
        lyrics: lyrics.sort(),
        dynamics: dynamics.sort(),
        chords: chords.sort(),
        slurs: ranges.filter((r) => r.mark === "slur").map((r) => [r6(keys.get(r.from)!.start), r6(keys.get(r.to)!.start)]),
        hairpins: ranges.filter((r) => r.mark === "hairpin").map((r) => [r.data.direction, r6(keys.get(r.from)!.start), r6(keys.get(r.to)!.start)]),
      };
    }),
  };
}

describe.skipIf(!dir)("oracle dump", () => {
  it("writes the exports and what they should contain", () => {
    mkdirSync(dir!, { recursive: true });
    const cases: [string, ScoreDoc, object, Expansion?][] = FIXTURES.map((n) => [
      n,
      loadFixture(n).doc,
      {},
      n === "repeats"
        ? {
            check: false,
            note: "repeats.musicxml: music21 plays the first ending again on the second pass and takes the endings again after the D.S.; we play ending 2 on the second pass and, after the jump, only the last ending",
          }
        : undefined,
    ]);
    const withoutJumps = (d: ScoreDoc): ScoreDoc => ({
      ...d,
      repeats: Object.fromEntries(
        Object.entries(d.repeats)
          .map(([m, v]) => [
            m,
            {
              ...(v.startRepeat ? { startRepeat: true } : {}),
              ...(v.endRepeat ? { endRepeat: v.endRepeat } : {}),
              ...(v.volta ? { volta: v.volta } : {}),
            },
          ])
          .filter(([, v]) => Object.keys(v as object).length),
      ),
    });
    cases.push(["rich", richDoc(), {}, { check: false, note: "rich: Fine and To Coda on one measure, a three-ending volta group and D.S. al Coda" }]);
    cases.push(["repeats-without-jumps", withoutJumps(loadFixture("repeats").doc), {}]);
    cases.push(["rich-without-jumps", withoutJumps(richDoc()), {}]);
    for (let seed = 1; seed <= 24; seed++) cases.push([`random-${seed}`, randomDoc(seed), {}]);
    // Every template as the app exports it: Project, then ScoreDoc, then XML.
    for (const t of TEMPLATES) {
      const { project } = createScore(t.id);
      syncScore(project, { registry: appRegistry(), beatsPerSecond: project.tempoMap.initialBpm / 60 });
      cases.push([`template-${t.id}`, readScoreDoc(project), {}]);
    }
    // The rock band with its drum part: unpitched notes, chords, two voices, a fill of sixteenths.
    const band = rockBand();
    syncScore(band, { registry: appRegistry(), beatsPerSecond: band.tempoMap.initialBpm / 60 });
    cases.push(["rock-with-drums", readScoreDoc(band), {}]);
    const bar = (i: number) => note(`n${i}`, 60 + i, i * 4, 4);
    const jumps = (marks: ScoreDoc["repeats"]) =>
      doc({ measureCount: 5, parts: [part("P1", "Violin", "violin", [0, 1, 2, 3, 4].map(bar))], repeats: marks });
    cases.push(["jump-dc-al-fine", jumps({ 1: { fine: true }, 3: { jump: "dcAlFine" } }), {}]);
    cases.push(["jump-dc", jumps({ 3: { jump: "dc" } }), {}]);
    cases.push(["jump-ds-al-fine", jumps({ 0: { segno: true }, 2: { fine: true }, 3: { jump: "dsAlFine" } }), {}]);
    cases.push(["jump-ds-al-coda", jumps({ 0: { segno: true }, 1: { toCoda: true }, 2: { jump: "dsAlCoda" }, 3: { coda: true } }), {}]);
    // a repeat before the jump: after the D.C. / D.S. we do not take it again (MuseScore's default), music21 does
    cases.push(["jump-dc-after-repeat", jumps({ 0: { startRepeat: true }, 1: { endRepeat: {} }, 3: { jump: "dc" } }), {}]);
    cases.push([
      "jump-ds-al-fine-after-repeat",
      jumps({ 0: { startRepeat: true }, 1: { endRepeat: {} }, 2: { segno: true }, 3: { fine: true }, 4: { jump: "dsAlFine" } }),
      {},
    ]);
    cases.push(["jump-ds-over-repeat", jumps({ 0: { segno: true }, 1: { startRepeat: true }, 2: { endRepeat: {} }, 4: { jump: "ds" } }), {}]);
    cases.push([
      "jump-dc-al-fine-over-repeat",
      jumps({ 0: { startRepeat: true }, 1: { endRepeat: {} }, 2: { fine: true }, 4: { jump: "dcAlFine" } }),
      {},
    ]);
    cases.push(["jump-dc-al-coda", jumps({ 1: { toCoda: true }, 2: { jump: "dcAlCoda" }, 3: { coda: true } }), {}]);
    for (const [name, d] of tripletCases) cases.push([`triplets-${name.replace(/ /g, "-")}`, d, {}]);
    for (const [name, d, options, expansion = { check: true }] of cases) {
      const xml = exportMusicXml(d, options);
      importMusicXml(xml); // must read back
      writeFileSync(join(dir!, `${name}.musicxml`), xml);
      writeFileSync(join(dir!, `${name}.expect.json`), JSON.stringify(expectation(name, d, expansion), null, 1));
    }
  });
});
