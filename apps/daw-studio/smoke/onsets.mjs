// Transient markers in the Waveform tab (DDC in a Worker): a rendered 100 BPM drum loop is analysed, the strip and the lines over the waveform show where the hits
// are, the toggle hides and shows them, finding them writes nothing to the song, Split at the selected marker is one undo step, and a second run uses the cache.
// The model downloads come from Hugging Face in the app; this check answers them from local files so it runs offline. It needs ddc.onnx; without it the check prints SKIP and exits 0:
//   DDC_MODEL=/abs/path/ddc.onnx  (the pinned model of huggingface.co/openmirlab/ddc-onset-onnx, sha256 083c62ab98d0...)
// The front-end table (frontend.json, pinned by its SHA-256 in the vendored entry) is the committed packages/analysis/tests/fixtures/ddc-frontend.json.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assert, run, studioRoot } from "./lib.mjs";

const model = process.env.DDC_MODEL ?? "";
if (!model || !existsSync(model)) {
  console.log("SKIP onsets: set DDC_MODEL to ddc.onnx (the pinned model of huggingface.co/openmirlab/ddc-onset-onnx, see public/models/NOTICES.md)");
  process.exit(0);
}
const frontend = resolve(studioRoot, "../../packages/analysis/tests/fixtures/ddc-frontend.json");

const BPM = 100;
const OFFSET = 0.5;
const SECONDS = 24;
const RATE = 44100;

await run("onsets", async ({ browser, newStudio }) => {
  const context = await browser.newContext({ acceptDownloads: true, permissions: ["microphone"], viewport: { width: 1440, height: 900 } });
  const served = [];
  await context.route(/huggingface\.co\/openmirlab\/ddc-onset-onnx\//, (route) => {
    const url = route.request().url();
    served.push(url.slice(url.lastIndexOf("/") + 1));
    return route.fulfill({
      body: readFileSync(url.endsWith("frontend.json") ? frontend : model),
      contentType: url.endsWith(".json") ? "application/json" : "application/octet-stream",
      headers: { "access-control-allow-origin": "*" },
    });
  });
  const page = await newStudio({ context });
  page.setDefaultTimeout(60_000);

  const clipId = await page.evaluate(
    async ({ bpm, offset, seconds, rate }) => {
      const ctx = new OfflineAudioContext(1, rate * seconds, rate);
      const noise = ctx.createBuffer(1, rate, rate);
      const n = noise.getChannelData(0);
      let state = 7;
      for (let i = 0; i < n.length; i++) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        n[i] = state / 2147483648 - 1;
      }
      const env = (at, len, level) => {
        const g = ctx.createGain();
        g.gain.setValueAtTime(level, at);
        g.gain.exponentialRampToValueAtTime(0.001, at + len);
        g.connect(ctx.destination);
        return g;
      };
      const beat = 60 / bpm;
      for (let k = 0; offset + k * beat < seconds - 0.5; k++) {
        const at = offset + k * beat;
        const o = ctx.createOscillator();
        o.frequency.setValueAtTime(150, at);
        o.frequency.exponentialRampToValueAtTime(45, at + 0.12);
        o.connect(env(at, 0.28, 0.9));
        o.start(at);
        o.stop(at + 0.3);
        if (k % 2 === 1) {
          const s = ctx.createBufferSource();
          s.buffer = noise;
          const f = ctx.createBiquadFilter();
          f.type = "bandpass";
          f.frequency.value = 1800;
          s.connect(f).connect(env(at, 0.18, 0.8));
          s.start(at);
          s.stop(at + 0.25);
        }
      }
      const data = (await ctx.startRendering()).getChannelData(0);
      const { project } = window.app;
      const track = project.addTrack("Loop", "audio");
      return project.addAudioClip(track.id, { sampleRate: rate, channels: [data] }, 0).id;
    },
    { bpm: BPM, offset: OFFSET, seconds: SECONDS, rate: RATE },
  );
  await page.locator(`.arr-clip.audio[data-clip-id="${clipId}"]`).click();
  if (!(await page.locator(".wv").count())) await page.locator('[data-dock-tab="wave"]').click();

  const revision = () => page.evaluate(() => window.app.project.cells.revision.value);
  const loopClips = () =>
    page.evaluate(() => window.app.project.tracks.find((t) => t.name === "Loop").clips.map((c) => ({ time: c.time, duration: c.duration })));
  const status = () => page.locator('[data-role="onset-status"]').innerText();

  // ---- nothing is shown before an analysis
  assert.equal(await page.locator('[data-role="onset-strip"]:not([hidden])').count(), 0, "no strip before the analysis");
  assert.equal(await page.locator('[data-role="onset-show"]:not([hidden])').count(), 0, "no toggle before the analysis");

  // ---- analyse in the Worker; the song is not touched
  const before = await revision();
  const t0 = Date.now();
  await page.locator('[data-role="onset-analyze"]').click();
  await page.locator('[data-role="onset-strip"]:not([hidden])').waitFor({ timeout: 90_000 });
  const seconds1 = (Date.now() - t0) / 1000;
  assert.ok(page.workers().length >= 1, "the analysis ran in a Worker");
  assert.deepEqual([...new Set(served)].sort(), ["ddc.onnx", "frontend.json"], "the model and its front-end table were requested");
  assert.equal(await revision(), before, "finding transients writes nothing to the song");
  await page.waitForFunction(() => document.querySelectorAll(".wv-onset-strip .wv-onset-tick").length > 10);
  const ticks = await page.locator(".wv-onset-strip .wv-onset-tick").count();
  const lines = await page.locator(".wv-onset-lines .wv-onset-line").count();
  const truth = Math.floor((SECONDS - 0.5 - OFFSET) / (60 / BPM));
  console.log(
    `analysis ${seconds1.toFixed(1)} s: ${ticks} markers drawn, ${lines} lines, count "${await page.locator('[data-role="onset-count"]').innerText()}" (${truth} kicks)`,
  );
  assert.ok(lines >= ticks - 1 && lines <= ticks + 1, "a line through the waveform for every marker");
  assert.match(await page.locator('[data-role="onset-count"]').innerText(), /^\d+ 個瞬態$/);
  const found = await page.evaluate(() => document.querySelectorAll(".wv-onset-strip .wv-onset-tick").length);
  assert.ok(found >= truth * 0.8 && found <= truth * 1.6, `about one marker per kick (${found} for ${truth})`);

  // ---- the toggle hides and shows the markers, and is remembered as a setting
  await page.locator('[data-role="onset-show"]').click();
  await page.waitForFunction(() => document.querySelector('[data-role="onset-strip"]').hidden && !document.querySelector(".wv-onset-line"));
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("studio-settings-v1")).showOnsets), false);
  assert.equal(await page.locator('[data-role="onset-show"]').getAttribute("aria-pressed"), "false");
  await page.locator('[data-role="onset-show"]').click();
  await page.waitForFunction(
    () => !document.querySelector('[data-role="onset-strip"]').hidden && document.querySelectorAll(".wv-onset-line").length > 10,
  );
  assert.equal(await page.locator('[data-role="onset-show"]').getAttribute("aria-pressed"), "true");

  // ---- a second run answers from the cache
  const t1 = Date.now();
  await page.locator('[data-role="onset-analyze"]').click();
  await page.waitForFunction(() => /快取/.test(document.querySelector('[data-role="onset-status"]')?.textContent ?? ""));
  const seconds2 = (Date.now() - t1) / 1000;
  console.log(`cached analyze ${seconds2.toFixed(2)} s (first ${seconds1.toFixed(1)} s)`);
  assert.ok(seconds2 < 3, `cached analysis is fast (${seconds2} s)`);
  assert.match(await status(), /快取/);

  // ---- select a marker on the strip, split there: one undo step, two clips
  assert.equal(await page.locator('[data-role="onset-split"]').isDisabled(), true, "no split without a selected marker");
  const tick = page.locator(".wv-onset-strip .wv-onset-tick").nth(3);
  const box = await tick.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + 2);
  await page.locator(".wv-onset-strip .wv-onset-tick.sel").waitFor();
  assert.equal(await page.locator('[data-role="onset-split"]').isDisabled(), false);
  assert.equal((await loopClips()).length, 1);
  await page.locator('[data-role="onset-split"]').click();
  await page.waitForFunction(() => window.app.project.tracks.find((t) => t.name === "Loop").clips.length === 2);
  const pieces = await loopClips();
  assert.ok(
    pieces.every((p) => p.duration > 0),
    "both pieces have length",
  );
  assert.ok(Math.abs(pieces[0].duration + pieces[1].duration - SECONDS) < 0.01, "the pieces add up to the loop");

  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks.find((t) => t.name === "Loop").clips.length === 1);
  console.log(`split at marker #4: pieces ${pieces.map((p) => `${p.time.toFixed(2)}+${p.duration.toFixed(2)}`).join(" | ")}, undone`);

  // ---- the session remembers what was found per recording: a clip cut from a file-backed recording shows its share of the markers without a new run
  const recall = await page.evaluate(async () => {
    const { rememberOnsets, recalledOnsets } = await import("/src/views/wave/onset-analysis.ts");
    const media = {};
    const clip = (startFrame, frameCount) => ({ sampleRate: 1000, media, startFrame, frameCount });
    rememberOnsets(clip(0, 10000), 0.2, [1, 2, 3, 8]);
    return {
      whole: recalledOnsets(clip(0, 10000), 0.2),
      piece: recalledOnsets(clip(2500, 5000), 0.2),
      outside: recalledOnsets(clip(0, 12000), 0.2),
      otherThreshold: recalledOnsets(clip(0, 10000), 0.3),
    };
  });
  assert.deepEqual(recall.whole, [1, 2, 3, 8]);
  assert.deepEqual(recall.piece, [0.5]);
  assert.equal(recall.outside, undefined, "a span that was not analysed is not recalled");
  assert.equal(recall.otherThreshold, undefined, "another threshold is not recalled");
});
