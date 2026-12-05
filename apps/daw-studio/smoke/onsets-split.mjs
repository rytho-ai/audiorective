// Split at a transient marker on an imported audio file: a WAV (or the file named by SPLIT_AUDIO, e.g. an mp3) goes through the Samples browser's
// file import and is placed on an audio track; DDC finds the transients; Split at the selected marker must cut the clip exactly at the marker (in the
// project's seconds and in source frames, both pieces still playing the right samples), undo must give back one clip, and the pieces must still work after the
// project is saved and reopened (the reopened clip is backed by the saved media, not by in-memory PCM). Models answer from local files, as in onsets.mjs:
//   DDC_MODEL=/abs/path/ddc.onnx  (without it the check prints SKIP and exits 0)
//   SPLIT_SHOTS=/abs/dir  optional: screenshots before and after the split are written there
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { assert, fileMenu, reloadStudio, run, studioRoot, waitToast } from "./lib.mjs";

const model = process.env.DDC_MODEL ?? "";
if (!model || !existsSync(model)) {
  console.log("SKIP onsets-split: set DDC_MODEL to ddc.onnx (see smoke/onsets.mjs)");
  process.exit(0);
}
const frontend = resolve(studioRoot, "../../packages/analysis/tests/fixtures/ddc-frontend.json");
const shots = process.env.SPLIT_SHOTS;

const RATE = 44100;
const SECONDS = 24;
/** A 100 BPM kick-and-snare loop as a 16-bit mono WAV file (what a person would drop in), deterministic. */
function loopWav() {
  const frames = RATE * SECONDS;
  const pcm = new Float32Array(frames);
  let state = 7;
  const noise = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 2147483648 - 1) * 0.5;
  const beat = 0.6;
  for (let k = 0; 0.5 + k * beat < SECONDS - 0.5; k++) {
    const at = Math.round((0.5 + k * beat) * RATE);
    let phase = 0;
    for (let i = 0; i < RATE * 0.3; i++) {
      const t = i / RATE;
      phase += (2 * Math.PI * (45 + 105 * Math.exp(-t / 0.04))) / RATE;
      pcm[at + i] += 0.9 * Math.sin(phase) * Math.exp(-t / 0.09);
      if (k % 2 === 1 && i < RATE * 0.2) pcm[at + i] += 0.6 * noise() * Math.exp(-t / 0.05);
    }
  }
  const data = Buffer.alloc(44 + frames * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), 44 + i * 2);
  return data;
}
const file = process.env.SPLIT_AUDIO
  ? { name: process.env.SPLIT_AUDIO.split("/").pop(), mimeType: "audio/mpeg", buffer: readFileSync(process.env.SPLIT_AUDIO) }
  : { name: "loop.wav", mimeType: "audio/wav", buffer: loopWav() };

await run("onsets-split", async ({ browser, newStudio }) => {
  const context = await browser.newContext({ acceptDownloads: true, permissions: ["microphone"], viewport: { width: 1440, height: 900 } });
  await context.route(/huggingface\.co\/openmirlab\/ddc-onset-onnx\//, (route) => {
    const url = route.request().url();
    return route.fulfill({
      body: readFileSync(url.endsWith("frontend.json") ? frontend : model),
      contentType: url.endsWith(".json") ? "application/json" : "application/octet-stream",
      headers: { "access-control-allow-origin": "*" },
    });
  });
  const page = await newStudio({ context, project: "new" });
  page.setDefaultTimeout(120_000);
  const clips = (p) =>
    p.evaluate(() => window.app.project.tracks.flatMap((t) => t.clips).map((c) => ({ id: c.id, time: c.time, duration: c.duration })));

  // ---- import the file through the Samples browser, place it at 2 s on a new audio track
  await page.locator('[data-role="add-audio"]').click();
  await page.waitForFunction(() => window.app.project.tracks[0]?.kind === "audio");
  await page.locator('[data-side="browser"]').click();
  await page.locator('[data-tab="smp"]').click();
  await page.locator('[data-role="sample-file"]').setInputFiles(file);
  await page.evaluate(async () => {
    const { sampleLibrary } = await import("/src/views/audition/library.ts");
    for (let i = 0; i < 600; i++) {
      const rows = sampleLibrary(window.app).state.value.rows;
      if (rows.length === 1 && rows[0].status === "ready") return;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error("the imported file never became ready");
  });
  const START = 2;
  const clipId = await page.evaluate(async (start) => {
    const { sampleLibrary, placeSample } = await import("/src/views/audition/library.ts");
    const row = sampleLibrary(window.app).state.value.rows[0];
    return placeSample(window.app, row.id, window.app.project.tracks[0].id, window.app.project.tempoMap.secondsToBeat(start));
  }, START);
  assert.ok(clipId, "the imported file became a clip");
  const first = (await clips(page))[0];
  assert.ok(Math.abs(first.time - START) < 1e-6, `placed at ${START} s (${first.time})`);

  /** File > Projects saves the open song first (a large file takes a while) and goes back to the start screen; reloadStudio then continues it. */
  const saveAndLeave = async (p) => {
    await fileMenu(p, "file.projects");
    await p.waitForFunction(() => document.body.dataset.start === "open", null, { timeout: 120_000 });
  };

  /** Find transients on the selected clip, select the marker nearest `target` seconds into it, split; returns what the app shows. */
  async function findAndSplit(p, id, target, tag) {
    await p.locator(`.arr-clip.audio[data-clip-id="${id}"]`).click();
    if (!(await p.locator(".wv").count())) await p.locator('[data-dock-tab="wave"]').click();
    await p.locator('[data-role="onset-analyze"]').click();
    await p.locator('[data-role="onset-strip"]:not([hidden])').waitFor({ timeout: 120_000 });
    await p.waitForFunction(() => document.querySelectorAll(".wv-onset-strip .wv-onset-tick").length > 5);
    // the markers in clip seconds, as the strip draws them (the session store the strip also reads)
    const times = await p.evaluate(async (cid) => {
      const { recalledOnsets } = await import("/src/views/wave/onset-analysis.ts");
      const clip = window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === cid);
      return recalledOnsets(clip, 0.2);
    }, id);
    const marker = times.reduce((best, m) => (Math.abs(m - target) < Math.abs(best - target) ? m : best));
    // select it the way a keyboard user does: the arrow keys step through the markers from the first one
    const steps = times.indexOf(marker) + 1;
    await p.evaluate(() => document.querySelector(".wv-onset-strip").focus());
    for (let i = 0; i < steps; i++) await p.keyboard.press("ArrowRight");
    await p.locator(".wv-onset-strip .wv-onset-tick.sel").waitFor();
    if (shots) await p.screenshot({ path: `${shots}/${tag}-before-split.png` });
    const before = await p.evaluate(() => window.app.project.tracks.flatMap((t) => t.clips).length);
    await p.locator('[data-role="onset-split"]').click();
    await p.waitForFunction((c) => window.app.project.tracks.flatMap((t) => t.clips).length === c + 1, before);
    // the markers go with the audio: the tab now shows a piece, and it shows that piece's share without a new run
    await p
      .waitForFunction(() => document.querySelector(".wv") && document.querySelectorAll(".wv-onset-strip .wv-onset-tick").length > 0, null, {
        timeout: 30_000,
      })
      .catch(() => undefined);
    const shown = await p
      .locator('[data-role="onset-count"]:not([hidden])')
      .innerText()
      .catch(() => "");
    if (shots) await p.screenshot({ path: `${shots}/${tag}-after-split.png` });
    return { marker, markers: times, shown };
  }
  const describeClips = (p) =>
    p.evaluate(() =>
      window.app.project.tracks
        .flatMap((t) => t.clips)
        .map((c) => ({
          id: c.id,
          time: c.time,
          duration: c.duration,
          sourceOffset: c.sourceOffset,
          sourceLength: c.sourceLength,
          rate: c.sampleRate,
          startFrame: c.media ? c.startFrame : null,
          frameCount: c.media ? c.frameCount : null,
          frames: c.media ? c.frameCount : c.channels[0].length,
          media: !!c.media,
          head: c.media ? null : Array.from(c.channels[0].slice(0, 32)),
        }))
        .sort((a, b) => a.time - b.time),
    );
  const sampleAt = (p, id, frame) =>
    p.evaluate((a) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === a.id).channels[0][a.frame], { id, frame });

  // ===== 1. the clip as imported (PCM in memory)
  const orig = (await describeClips(page))[0];
  const origFrames = orig.frames;
  const pcm = await page.evaluate(
    (id) =>
      Array.from(
        window.app.project.tracks
          .flatMap((t) => t.clips)
          .find((c) => c.id === id)
          .channels[0].slice(0, 2_000_000),
      ),
    clipId,
  );
  const r1 = await findAndSplit(page, clipId, 5.0, "imported");
  const [a, b] = await describeClips(page);
  const rate = orig.rate; // the project's sample rate: the import resamples the file to it
  const eps = 1.5 / rate;
  console.log(
    `imported clip: ${orig.time}+${orig.duration.toFixed(4)} s, ${origFrames} frames; marker ${r1.marker.toFixed(5)} s of ${r1.markers.length}`,
  );
  console.log(`  left  ${a.time.toFixed(5)} + ${a.duration.toFixed(5)}  (${a.frames} frames, source offset ${a.sourceOffset})`);
  console.log(`  right ${b.time.toFixed(5)} + ${b.duration.toFixed(5)}  (${b.frames} frames, source offset ${b.sourceOffset})`);
  assert.ok(Math.abs(a.time - orig.time) < 1e-9, "left piece starts where the clip started");
  assert.ok(Math.abs(a.time + a.duration - (orig.time + r1.marker)) < eps, "left piece ends at the marker");
  assert.ok(Math.abs(b.time - (orig.time + r1.marker)) < eps, "right piece starts at the marker");
  assert.ok(Math.abs(b.time + b.duration - (orig.time + orig.duration)) < eps, "right piece ends where the clip ended");
  assert.equal(a.frames + b.frames, origFrames, "no source frame lost or doubled");
  assert.ok(Math.abs(b.sourceOffset - a.duration) < eps && Math.abs(a.sourceOffset) < 1e-9, "source offsets: left 0, right at the cut");
  const cutFrame = a.frames;
  assert.ok(Math.abs(cutFrame / rate - r1.marker) < eps, "the cut frame is the marker frame");
  assert.equal(await sampleAt(page, b.id, 0), pcm[cutFrame], "the right piece's first sample is the source sample at the cut");
  assert.equal(await sampleAt(page, b.id, 100), pcm[cutFrame + 100], "and it keeps playing the source from there");
  assert.equal(await sampleAt(page, a.id, cutFrame - 1), pcm[cutFrame - 1], "the left piece's last sample is the one before the cut");
  // the pieces show the right markers without a new run: the tab shows one piece right after the split, then the other
  const inside = (piece, from) => r1.markers.filter((m) => m >= from - 1e-6 && m < from + piece.duration - 1e-6).length;
  const shownFor = async (piece) => {
    await page.locator(`.arr-clip.audio[data-clip-id="${piece.id}"]`).click();
    await page.waitForFunction((id) => document.querySelector(".wv") && document.querySelector('[data-role="onset-count"]:not([hidden])'), piece.id, {
      timeout: 30_000,
    });
    return page.locator('[data-role="onset-count"]').innerText();
  };
  assert.equal(await shownFor(a), `${inside(a, 0)} 個瞬態`, "the left piece shows its markers without a new run");
  assert.equal(await shownFor(b), `${inside(b, r1.marker)} 個瞬態`, "the right piece shows its markers without a new run");

  // ---- undo: one clip again, identical to the import
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks.flatMap((t) => t.clips).length === 1);
  const undone = (await describeClips(page))[0];
  assert.equal(undone.frames, origFrames, "undo gives back the whole clip");
  assert.ok(Math.abs(undone.time - orig.time) < 1e-9 && Math.abs(undone.duration - orig.duration) < 1e-9);
  console.log("  undo: one clip again,", undone.duration.toFixed(4), "s");

  // ===== 2. save, reload: the clip is now backed by the saved media
  await saveAndLeave(page);
  await reloadStudio(page);
  const reopened = (await describeClips(page))[0];
  console.log(`reopened clip: media-backed ${reopened.media}, startFrame ${reopened.startFrame}, frameCount ${reopened.frameCount}`);
  const r2 = await findAndSplit(page, reopened.id, 9.5, "reopened");
  assert.match(r2.shown, /^\d+ 個瞬態$/, "the piece shown after the split has its markers without a new run");
  const [c, d] = await describeClips(page);
  console.log(
    `  marker ${r2.marker.toFixed(5)} s: left ${c.time.toFixed(5)} + ${c.duration.toFixed(5)} (startFrame ${c.startFrame}, ${c.frameCount} frames), right ${d.time.toFixed(5)} + ${d.duration.toFixed(5)} (startFrame ${d.startFrame}, ${d.frameCount} frames)`,
  );
  assert.ok(Math.abs(c.time + c.duration - (reopened.time + r2.marker)) < eps, "left piece ends at the marker");
  assert.ok(Math.abs(d.time - (reopened.time + r2.marker)) < eps, "right piece starts at the marker");
  if (reopened.media) {
    assert.equal(c.startFrame, reopened.startFrame, "left piece reads from the same first source frame");
    assert.equal(c.frameCount + d.frameCount, reopened.frameCount, "no source frame lost or doubled");
    assert.equal(d.startFrame, reopened.startFrame + c.frameCount, "right piece reads from the frame after the left");
    assert.ok(Math.abs(c.frameCount / rate - r2.marker) < eps, "the cut frame is the marker frame");
  }
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks.flatMap((t) => t.clips).length === 1);

  // ===== 3. split again, save, reload: both pieces survive and show markers again
  const r3 = await findAndSplit(page, reopened.id, 9.5, "persist");
  await saveAndLeave(page);
  await reloadStudio(page);
  const after = await describeClips(page);
  assert.equal(after.length, 2, "both pieces survive a reload");
  assert.ok(Math.abs(after[0].time + after[0].duration - after[1].time) < eps, "the pieces still meet at the marker");
  assert.ok(Math.abs(after[1].time - (reopened.time + r3.marker)) < eps);
  for (const piece of after) {
    await page.locator(`.arr-clip.audio[data-clip-id="${piece.id}"]`).click();
    if (!(await page.locator(".wv").count())) await page.locator('[data-dock-tab="wave"]').click();
    await page.locator('[data-role="onset-analyze"]').click();
    await page.locator('[data-role="onset-strip"]:not([hidden])').waitFor({ timeout: 120_000 });
    await page.waitForFunction(() => document.querySelectorAll(".wv-onset-strip .wv-onset-tick").length > 2);
    const found = await page.evaluate(async (cid) => {
      const { recalledOnsets } = await import("/src/views/wave/onset-analysis.ts");
      const clip = window.app.project.tracks.flatMap((t) => t.clips).find((x) => x.id === cid);
      return { n: recalledOnsets(clip, 0.2)?.length ?? 0, first: recalledOnsets(clip, 0.2)?.[0], duration: clip.duration };
    }, piece.id);
    console.log(`  after reload, piece ${piece.id}: ${found.n} markers on ${found.duration.toFixed(2)} s (first at ${found.first?.toFixed(3)})`);
    assert.ok(found.n > 2, "re-analysis of a piece finds its markers");
  }

  // ===== 4. save as a .dawproject file and open it: now the audio is a saved file (media), not in-memory PCM
  const saved = page.waitForEvent("download");
  await fileMenu(page, "file.save");
  const dir = await mkdtemp(resolve(tmpdir(), "split-"));
  const projectFile = resolve(dir, "split.dawproject"); // by path: a real file's project can be over Playwright's 50 MB buffer limit
  await (await saved).saveAs(projectFile);
  const opened = await newStudio({
    context: await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }),
    project: "new",
  });
  opened.setDefaultTimeout(120_000);
  await opened.locator('[data-role="file-input"]').setInputFiles(projectFile);
  await waitToast(opened, /已開啟 split\.dawproject/, 60_000);
  await opened.waitForFunction(() => window.app.project.tracks.flatMap((t) => t.clips).length === 2);
  const [e, f] = await describeClips(opened);
  console.log(
    `opened file: left media ${e.media} startFrame ${e.startFrame} frames ${e.frames}; right media ${f.media} startFrame ${f.startFrame} frames ${f.frames}`,
  );
  assert.equal(e.frames + f.frames, origFrames, "the saved pieces still hold every source frame");
  assert.ok(Math.abs(e.time + e.duration - f.time) < eps, "the pieces still meet at the marker");
  // split the (media-backed) right piece at one of its markers
  const r4 = await findAndSplit(opened, f.id, 6, "file-backed");
  assert.match(r4.shown, /^\d+ 個瞬態$/, "a piece of a saved file shows its markers without a new run");
  const [g, h, i] = await describeClips(opened);
  console.log(
    `  marker ${r4.marker.toFixed(5)} s of the right piece: ${h.time.toFixed(5)} + ${h.duration.toFixed(5)} (startFrame ${h.startFrame}, ${h.frames} frames) | ${i.time.toFixed(5)} + ${i.duration.toFixed(5)} (startFrame ${i.startFrame}, ${i.frames} frames)`,
  );
  assert.ok(Math.abs(h.time + h.duration - (f.time + r4.marker)) < eps, "left of the new cut ends at the marker");
  assert.ok(Math.abs(i.time - (f.time + r4.marker)) < eps, "right of the new cut starts at the marker");
  assert.equal(h.frames + i.frames, f.frames, "no source frame lost or doubled");
  if (f.media) {
    assert.equal(h.startFrame, f.startFrame);
    assert.equal(i.startFrame, f.startFrame + h.frames, "the second piece reads from the frame after the first");
  }
  assert.ok(g.id === e.id);
  await opened.locator('[data-role="undo"]').click();
  await opened.waitForFunction(() => window.app.project.tracks.flatMap((t) => t.clips).length === 2);
  await rm(dir, { recursive: true, force: true });
});
