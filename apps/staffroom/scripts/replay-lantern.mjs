#!/usr/bin/env node
/**
 * Acceptance run without a model: replays the operations a real model used to compose a 24-bar piano piece (a JSON list of
 * `{ name, args, ok }` operations, and `{ tool: "apply_edits" }` entries for the title and tempo steps) in the REAL Staffroom page,
 * as author "agent", then writes the C-flat spellings, a pedal over bars 1 and 2 and a fermata on the last chord, takes full-page
 * screenshots at 1440 px, exports MusicXML, reads it back into the page and compares what the score says before and after.
 *
 *   node scripts/replay-lantern.mjs [lantern.json] [outDir]     (default fixture: scripts/fixtures/lantern.json; `pnpm test:replay`)
 *
 * Needs the dev server (`pnpm --filter @audiorective/staffroom dev`, port 5431) and Chrome (PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, default
 * /usr/bin/google-chrome). STAFFROOM_URL overrides the page address. Writes `before.png`, `after-import.png`, `tempo.png`, `piece.musicxml`
 * and `report.json` to outDir (default: the system temp folder). Exit code 1 when a comparison differs.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const [listArg, outArg] = process.argv.slice(2);
const listPath = listArg ?? fileURLToPath(new URL("./fixtures/lantern.json", import.meta.url));
const out = outArg ?? process.env.SHOT_DIR ?? join(tmpdir(), "staffroom-replay");
mkdirSync(out, { recursive: true });
const recorded = JSON.parse(readFileSync(listPath, "utf8"));
const pageUrl = process.env.STAFFROOM_URL ?? "http://127.0.0.1:5431/?t=piano";

const wallClock = () => {
  const t0 = performance.now();
  Object.defineProperty(AudioContext.prototype, "currentTime", { get: () => (performance.now() - t0) / 1000, configurable: true });
  Object.defineProperty(AudioContext.prototype, "state", { get: () => "running", configurable: true });
  AudioContext.prototype.resume = () => Promise.resolve();
};

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? "/usr/bin/google-chrome",
  headless: true,
});
const report = { checks: [] };
const check = (name, pass, detail) => {
  report.checks.push({ name, pass, ...(detail === undefined ? {} : { detail }) });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail)}`}`);
};
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // The guided first play starts on a first visit; these scripts drive the page without it (scripts/first-play-e2e.mjs covers the guide).
  await context.addInitScript(() => localStorage.setItem("first-play:staffroom", "seen"));
  await context.addInitScript(wallClock);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`      page error: ${e.message}`));
  await page.goto(pageUrl);
  await page.waitForFunction(() => window.__score?.playback && document.getElementById("loadSt").hidden, null, { timeout: 30000 });

  // ---- a 24-bar empty piano score
  await page.evaluate(() => {
    const s = window.__score;
    const clip = s.parts()[0].clipId;
    s.project.operations.call("score.writeRange", { clipId: clip, from: 0, to: 32, notes: [] }, { author: "agent" });
    s.project.operations.call("score.setMeasureCount", { count: 24 }, { author: "agent" });
  });

  // ---- the recorded operations, in order, as author "agent"
  const applied = await page.evaluate((ops) => {
    const s = window.__score;
    const clipId = s.parts()[0].clipId;
    let offset; // recorded note-36 is the first note the piece adds
    const idOf = (id) => (offset === undefined ? id : `note-${Number(id.slice(5)) + offset}`);
    const results = [];
    for (const op of ops) {
      if (op.ok === false) continue; // the three hairpin calls the app refused
      if (op.tool === "apply_edits") {
        for (const e of op.args.ops) {
          if (e.type === "setTitle") s.project.operations.call("score.setTitle", { title: e.title }, { author: "agent" });
          if (e.type === "setTempoChanges") {
            const changes = e.changes.map((c) => {
              const bar = Math.floor(c.beat / 4);
              return { measure: bar + 1, ...(c.beat % 4 ? { beat: c.beat % 4 } : {}), bpm: c.bpm };
            });
            s.project.operations.call("score.setTempo", { changes }, { author: "agent" });
          }
        }
        continue;
      }
      const args = JSON.parse(JSON.stringify(op.args));
      if (args.clipId) args.clipId = clipId;
      if (op.name === "score.writeRange") {
        const r = s.project.operations.call(op.name, args, { author: "agent" });
        if (offset === undefined) {
          const first = Math.min(...r.touched.map((id) => Number(id.slice(5))));
          offset = first - 36;
        }
        results.push(r.added);
        continue;
      }
      if (args.noteIds) args.noteIds = args.noteIds.map(idOf);
      if (args.range) args.range = { from: idOf(args.range.from), to: idOf(args.range.to) };
      s.project.operations.call(op.name, args, { author: "agent" });
    }
    return { offset, added: results };
  }, recorded.ops);
  const readOf = () => page.evaluate(() => window.__score.project.operations.call("score.read", {}));
  const read1 = await readOf();
  check("the replay wrote 24 measures of music", /Score: 24 measures/.test(read1) && /piano-right m24( v1)?:/.test(read1), {
    noteIdOffset: applied.offset,
  });

  // ---- what the recorded session could not do: C flat, pedal, fermata
  const extra = await page.evaluate(() => {
    const s = window.__score;
    const clip = s.project.tracks[0].clips[0];
    const notes = clip.midi.notes.value;
    const bar = (n) => Math.floor(n.start / 4) + 1;
    const spellings = {};
    for (const n of notes) if (n.pitch % 12 === 11 && (bar(n) === 15 || bar(n) === 22)) spellings[n.id] = "Cb";
    s.project.operations.call("score.setSpelling", { spellings }, { author: "agent" });
    const inBar = (b) => notes.filter((n) => bar(n) === b).sort((a, c) => a.start - c.start);
    s.project.operations.call("score.setMark", { mark: "pedal", range: { from: inBar(1)[0].id, to: inBar(2).at(-1).id } }, { author: "agent" });
    const lastStart = Math.max(...notes.map((n) => n.start));
    const chord = notes.filter((n) => n.start === lastStart).map((n) => n.id);
    s.project.operations.call("score.setMark", { mark: "fermata", noteIds: chord }, { author: "agent" });
    return { cb: Object.keys(spellings).length, fermataNotes: chord.length };
  });
  const read2 = await readOf();
  const cbPrinted = (read2.match(/Cb\d/g) ?? []).length;
  check("score.read prints C-flat for the notes set as C-flat", cbPrinted >= 1 && extra.cb >= 1, { setAsCb: extra.cb, printed: cbPrinted });
  check("read lists every tempo step", /Tempo: 66 bpm\. Changes: 60 at m16, 66 at m17, 60 at m23, 54 at m23 \(beat \+2\), 50 at m24\./.test(read2));

  // ---- screenshots
  await page.evaluate(() => window.__score.project.operations.call("score.read", {}));
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, "before.png"), fullPage: true });
  const layout = await page.evaluate(() => ({
    systems: window.__score.layout.systems.length,
    perSystem: window.__score.layout.systems.map((x) => x.last - x.first + 1),
  }));
  check("no line holds a single measure at 1440 px", layout.systems <= 14 && layout.perSystem.every((n) => n >= 2), layout);
  // the tempo field: select a measure inside a changed stretch and show it
  await page.evaluate(() => window.scrollTo(0, 0));
  const tempoShown = await page.evaluate(() => ({
    text: document.getElementById("tempoBtn").textContent.replace(/\s+/g, " ").trim(),
    more: !document.getElementById("tempoMore").hidden,
  }));
  check("the tempo field shows that changes exist", tempoShown.more, tempoShown);
  await page.locator(".transport").screenshot({ path: join(out, "tempo.png") });

  // ---- MusicXML out, and back in
  const expectation = await page.evaluate(() => {
    const s = window.__score;
    const notes = s.project.tracks[0].clips[0].midi.notes.value;
    const cb = s.project.operations.call("score.read", {}).match(/Cb\d@?/g) ?? [];
    return {
      notes: notes.map((n) => ({ start: n.start, pitch: n.pitch, duration: n.duration })),
      tempo: [{ beat: 0, bpm: s.project.tempoMap.initialBpm }, ...s.project.tempoMap.changes],
      // the notes set as C-flat are the B naturals of bars 15 and 22
      cflat: notes
        .filter((n) => n.pitch % 12 === 11 && [15, 22].includes(Math.floor(n.start / 4) + 1))
        .map((n) => ({ start: n.start, pitch: n.pitch })),
      cflatPrinted: cb.length,
    };
  });
  writeFileSync(join(out, "expect.json"), JSON.stringify(expectation));
  const xml = await page.evaluate(() => window.__score.exportXml());
  writeFileSync(join(out, "piece.musicxml"), xml);
  const before = await page.evaluate(() => {
    const s = window.__score;
    return { tempo: [s.project.tempoMap.initialBpm, ...s.project.tempoMap.changes.map((c) => [c.beat, c.bpm])], title: s.project.title };
  });
  const dropped = await page.evaluate((text) => window.__score.importXml(text), xml);
  const read3 = await readOf();
  const after = await page.evaluate(() => {
    const s = window.__score;
    return { tempo: [s.project.tempoMap.initialBpm, ...s.project.tempoMap.changes.map((c) => [c.beat, c.bpm])], title: s.project.title };
  });
  const strip = (t) => t.replace(/ @[\w,~.-]+/g, "").replace(/\{([^}]*)\}/g, (_, x) => `{${x.split(", ").sort().join(", ")}}`);
  const norm = (t) =>
    strip(t)
      .split("\n")
      .filter((l) => !l.startsWith("Part "))
      .join("\n");
  const a = norm(read2).split("\n");
  const b = norm(read3).split("\n");
  const diff = a.flatMap((line, i) => (line === b[i] ? [] : [{ before: line, after: b[i] }]));
  check("export then import keeps every note, spelling and mark (score.read, ids aside)", diff.length === 0, diff.slice(0, 3));
  check("export then import keeps the tempo steps", JSON.stringify(before.tempo) === JSON.stringify(after.tempo) && before.tempo.length === 6, {
    before: before.tempo,
    after: after.tempo,
  });
  check("export then import keeps the title", before.title === after.title, after.title);
  report.dropped = dropped;
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, "after-import.png"), fullPage: true });
  const playback = await page.evaluate(() => {
    const p = window.__score.playback.project;
    return {
      tempo: [p.tempoMap.initialBpm, ...(p.tempoMap.changes.length ? [p.tempoMap.changes.length] : [])],
      lanes: p.tracks.map((t) => t.controllerLanes.length),
    };
  });
  report.playback = playback;
  check("the playback Project has the pedal lane and a shaped tempo map", playback.lanes[0] === 1 && playback.tempo[1] > 5, playback);
} finally {
  await browser.close();
}
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
console.log(`\nOutput in ${out}`);
process.exit(report.checks.every((c) => c.pass) ? 0 : 1);
