#!/usr/bin/env node
/**
 * Checks of the Download menu in the REAL Staffroom page (headless Chrome on the running dev server): the menu opens and answers the keyboard,
 * each of the five items downloads a file (Playwright's download event), and the file is what it says it is: a PDF with its header and pages, a PNG
 * (or a zip of them), MusicXML, a Standard MIDI File whose note count equals the unrolled playback, and a RIFF/WAVE with sound in it.
 * It runs the piano template, then the Late Garden fixture (24 bars, several pages). The files are kept in DOWNLOAD_DIR (default: a temp folder).
 *
 * The test machine may have no audio device, so the page's AudioContext clock is replaced by a wall clock (no sound is made; the offline render
 * is not affected). Needs the dev server and Chrome as in ui-e2e-app.mjs. STAFFROOM_URL overrides the address (without the query).
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const base = process.env.STAFFROOM_URL ?? "http://127.0.0.1:5431/";
const out = process.env.DOWNLOAD_DIR ?? mkdtempSync(join(tmpdir(), "staffroom-download-"));
const fixture = join(dirname(fileURLToPath(import.meta.url)), "..", "tests", "fixtures", "late-garden.musicxml");
let failed = 0;
async function step(name, run) {
  try {
    await run();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n      ${error instanceof Error ? error.message : error}`);
  }
}
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

try {
  const probe = await fetch(base);
  if (!probe.ok) throw new Error(String(probe.status));
} catch (error) {
  console.error(`The page ${base} is not reachable (${error.message}). Start the dev server: pnpm --filter @audiorective/staffroom dev`);
  process.exit(2);
}

const wallClock = () => {
  const t0 = performance.now();
  Object.defineProperty(AudioContext.prototype, "currentTime", { get: () => (performance.now() - t0) / 1000, configurable: true });
  Object.defineProperty(AudioContext.prototype, "state", { get: () => "running", configurable: true });
  AudioContext.prototype.resume = () => Promise.resolve();
};

/** Note-on count of a Standard MIDI File (format 0 or 1), with its header and tempo events read on the way. */
function readMidi(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at, n) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (text(0, 4) !== "MThd") throw new Error("no MThd header");
  const tracks = view.getUint16(10);
  let at = 14;
  let notes = 0;
  let tempos = 0;
  for (let t = 0; t < tracks; t++) {
    if (text(at, 4) !== "MTrk") throw new Error(`track ${t} has no MTrk`);
    const end = at + 8 + view.getUint32(at + 4);
    at += 8;
    let status = 0;
    const varlen = () => {
      let v = 0;
      for (;;) {
        const b = bytes[at++];
        v = (v << 7) | (b & 0x7f);
        if (!(b & 0x80)) return v;
      }
    };
    while (at < end) {
      varlen();
      if (bytes[at] & 0x80) status = bytes[at++];
      if (status === 0xff) {
        const type = bytes[at++];
        const n = varlen();
        if (type === 0x51) tempos++;
        at += n;
      } else if (status === 0xf0 || status === 0xf7) at += varlen();
      else {
        const kind = status & 0xf0;
        const size = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
        if (kind === 0x90 && bytes[at + 1] > 0) notes++;
        at += size;
      }
    }
    at = end;
  }
  return { tracks, notes, tempos };
}

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? "/usr/bin/google-chrome",
  headless: true,
});
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US", acceptDownloads: true });
  await context.addInitScript(wallClock);
  await context.addInitScript(() => localStorage.setItem("first-play:staffroom", "seen"));
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`      page error: ${e.message}`));
  const h = (fn, arg) => page.evaluate(fn, arg);

  const open = async (query) => {
    await page.goto(`${base}${query}`);
    await page.waitForFunction(() => window.__score?.playback && document.getElementById("loadSt").hidden, null, { timeout: 60000 });
  };
  /** Choose one item of the Download menu and return the saved file. */
  const download = async (kind, folder) => {
    await page.click("#downloadBtn");
    const waiting = page.waitForEvent("download", { timeout: 120000 });
    await page.click(`[data-download="${kind}"]`);
    const file = await waiting;
    mkdirSync(join(out, folder), { recursive: true });
    const path = join(out, folder, file.suggestedFilename());
    await file.saveAs(path);
    return { name: file.suggestedFilename(), bytes: readFileSync(path) };
  };
  const starts = (bytes, text) => String.fromCharCode(...bytes.subarray(0, text.length)) === text;

  const suite = async (folder, query, { pagesAtLeast, load } = {}) => {
    await open(query);
    if (load) await load();
    const title = await h(() => window.__score.project.title);

    await step(`${folder}: the menu opens on the button and Escape returns to it`, async () => {
      await page.focus("#downloadBtn");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(250);
      expect((await h(() => document.activeElement?.dataset.download)) === "pdf", "the focus is not on the first item");
      await page.keyboard.press("ArrowDown");
      expect((await h(() => document.activeElement?.dataset.download)) === "png", "ArrowDown did not move");
      await page.keyboard.press("End");
      expect((await h(() => document.activeElement?.dataset.download)) === "wav", "End did not reach the last item");
      await page.keyboard.press("Escape");
      expect((await page.getAttribute("#downloadBtn", "aria-expanded")) === "false", "Escape did not close the menu");
      expect((await h(() => document.activeElement?.id)) === "downloadBtn", "the focus did not return to the button");
    });
    await step(`${folder}: the template menu no longer holds the export`, async () => {
      expect((await page.locator('#tplMenu [data-file="export"]').count()) === 0, "the export item is still in the template menu");
      expect((await page.locator('#tplMenu [data-file="import"]').count()) === 1, "the import item went missing");
    });

    await step(`${folder}: PDF is a PDF with the page count the print layout makes`, async () => {
      const file = await download("pdf", folder);
      expect(file.name === `${title}.pdf`, `file name ${file.name}`);
      expect(starts(file.bytes, "%PDF-"), "no %PDF header");
      const count = (file.bytes.toString("latin1").match(/\/Type \/Page \//g) ?? []).length;
      expect(count >= (pagesAtLeast ?? 1), `${count} page(s), expected at least ${pagesAtLeast ?? 1}`);
      expect(file.bytes.length > 20000, `only ${file.bytes.length} bytes`);
      console.log(`      ${file.name}: ${count} page(s), ${file.bytes.length} bytes`);
    });
    await step(`${folder}: PNG is one image, or a zip of page images`, async () => {
      const file = await download("png", folder);
      const png = starts(file.bytes, "\x89PNG\r\n\x1a\n");
      if ((pagesAtLeast ?? 1) > 1) {
        expect(file.name === `${title}.zip` && starts(file.bytes, "PK"), `expected a zip, got ${file.name}`);
        expect(file.bytes.toString("latin1").includes("page-2.png"), "the zip has no page-2.png");
      } else {
        expect(file.name === `${title}.png` && png, `expected a PNG, got ${file.name}`);
        expect(file.bytes.readUInt32BE(16) === 2480 && file.bytes.readUInt32BE(20) === 3508, "not A4 at 300 dpi");
      }
      expect(file.bytes.length > 20000, `only ${file.bytes.length} bytes`);
      console.log(`      ${file.name}: ${file.bytes.length} bytes`);
    });
    await step(`${folder}: MusicXML has its root`, async () => {
      const file = await download("xml", folder);
      expect(file.name === `${title}.musicxml`, `file name ${file.name}`);
      expect(file.bytes.toString("utf8").includes("<score-partwise"), "no score-partwise root");
    });
    await step(`${folder}: MIDI holds as many notes as the unrolled playback`, async () => {
      const file = await download("midi", folder);
      expect(file.name === `${title}.mid`, `file name ${file.name}`);
      const midi = readMidi(file.bytes);
      const expected = await h(() =>
        window.__score.playback.project.tracks.reduce((n, t) => n + t.clips.reduce((m, c) => m + (c.midi ? c.midi.notes.value.length : 0), 0), 0),
      );
      expect(midi.notes === expected, `${midi.notes} notes in the file, ${expected} in the playback`);
      console.log(`      ${file.name}: ${midi.tracks} tracks, ${midi.notes} notes, ${midi.tempos} tempo events`);
    });
    await step(`${folder}: WAV is a 16-bit stereo RIFF with sound in it`, async () => {
      const file = await download("wav", folder);
      expect(file.name === `${title}.wav`, `file name ${file.name}`);
      const b = file.bytes;
      expect(b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WAVE", "no RIFF/WAVE header");
      expect(b.readUInt16LE(22) === 2 && b.readUInt16LE(34) === 16, "not 16-bit stereo");
      const rate = b.readUInt32LE(24);
      expect(rate === 44100 || rate === 48000, `sample rate ${rate}`);
      let peak = 0;
      for (let i = 44; i + 1 < b.length; i += 2) peak = Math.max(peak, Math.abs(b.readInt16LE(i)));
      expect(peak > 500, `the audio is silent (peak ${peak})`);
      console.log(`      ${file.name}: ${rate} Hz, ${((b.length - 44) / 4 / rate).toFixed(1)} s, ${b.length} bytes, peak ${peak}`);
    });
  };

  await suite("piano", "?t=piano");
  await suite("late-garden", "?t=piano", {
    pagesAtLeast: 2,
    load: async () => {
      await page.setInputFiles("#xmlFile", fixture);
      await page.waitForSelector("#importModal:not([hidden])", { timeout: 60000 });
      await page.click("#importOk");
      await page.waitForFunction(() => document.getElementById("loadSt").hidden, null, { timeout: 60000 });
      await page.waitForTimeout(1500);
    },
  });
  console.log(`files in ${out}`);
} finally {
  await browser.close().catch(() => {});
}
console.log(failed ? `\n${failed} step(s) failed` : "\nAll steps passed");
process.exit(failed ? 1 : 0);
