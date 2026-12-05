// Chord lane in the Waveform tab (LV-Chordia in a Worker): a rendered C - Am - F - G progression is analysed, the lane names each stretch in its display form and the lines
// through the waveform mark the changes, the toggle hides and shows them, finding chords writes nothing to the song, and a second run uses the cache.
// The model downloads come from Hugging Face in the app; this check answers them from local files so it runs offline (a tuning plan that is not among the committed fixtures
// is the one request it lets through). It needs lv_chordia.onnx; without it the check prints SKIP and exits 0:
//   LV_MODEL=/abs/path/lv_chordia.onnx  (the pinned model of huggingface.co/openmirlab/lv-chordia-onnx, sha256 3ab5f4ca5c2a...)
// The chord table, the tuning index and the tuning plans are the committed packages/analysis/tests/fixtures/lv-chordia-*.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assert, run, studioRoot } from "./lib.mjs";

const model = process.env.LV_MODEL ?? "";
if (!model || !existsSync(model)) {
  console.log(
    "SKIP chords: set LV_MODEL to lv_chordia.onnx (the pinned model of huggingface.co/openmirlab/lv-chordia-onnx, see public/models/NOTICES.md)",
  );
  process.exit(0);
}
const fixtures = resolve(studioRoot, "../../packages/analysis/tests/fixtures");

const SECONDS = 3;
const RATE = 44100;
const CHORDS = ["C", "Am", "F", "G"];

await run("chords", async ({ browser, newStudio }) => {
  const context = await browser.newContext({ acceptDownloads: true, permissions: ["microphone"], viewport: { width: 1440, height: 900 } });
  const served = [];
  await context.route(/huggingface\.co\/openmirlab\/lv-chordia-onnx\//, (route) => {
    const url = route.request().url();
    const file = url
      .slice(url.indexOf("/resolve/") + "/resolve/".length)
      .split("/")
      .slice(1)
      .join("/");
    const local = file.endsWith("lv_chordia.onnx")
      ? model
      : file === "chords.json"
        ? resolve(fixtures, "lv-chordia-chords.json")
        : file === "dsp/manifest.json"
          ? resolve(fixtures, "lv-chordia-dsp-manifest.json")
          : resolve(fixtures, "lv-chordia-dsp", file.replace(/^dsp\//, ""));
    served.push(file);
    if (!existsSync(local)) return route.continue();
    return route.fulfill({
      body: readFileSync(local),
      contentType: file.endsWith(".json") ? "application/json" : "application/octet-stream",
      headers: { "access-control-allow-origin": "*" },
    });
  });
  const page = await newStudio({ context });
  page.setDefaultTimeout(90_000);

  // C - Am - F - G, a pad of sawtooth triads over a triangle bass, three seconds each
  const clipId = await page.evaluate(
    async ({ seconds, rate }) => {
      const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
      const voicings = [
        { bass: 36, notes: [48, 52, 55] },
        { bass: 45, notes: [57, 60, 64] },
        { bass: 41, notes: [53, 57, 60] },
        { bass: 43, notes: [55, 59, 62] },
      ];
      const ctx = new OfflineAudioContext(1, rate * seconds * voicings.length, rate);
      const master = ctx.createGain();
      master.gain.value = 0.25;
      master.connect(ctx.destination);
      voicings.forEach((chord, index) => {
        const at = index * seconds;
        const pad = ctx.createGain();
        pad.gain.setValueAtTime(0, at);
        pad.gain.linearRampToValueAtTime(1, at + 0.03);
        pad.gain.setValueAtTime(1, at + seconds - 0.05);
        pad.gain.linearRampToValueAtTime(0, at + seconds);
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 2400;
        filter.connect(pad).connect(master);
        for (const note of chord.notes) {
          const o = ctx.createOscillator();
          o.type = "sawtooth";
          o.frequency.value = hz(note);
          o.connect(filter);
          o.start(at);
          o.stop(at + seconds);
        }
        const bass = ctx.createOscillator();
        bass.type = "triangle";
        bass.frequency.value = hz(chord.bass);
        const g = ctx.createGain();
        g.gain.setValueAtTime(1.2, at);
        g.gain.exponentialRampToValueAtTime(0.4, at + seconds);
        bass.connect(g).connect(master);
        bass.start(at);
        bass.stop(at + seconds);
      });
      const data = (await ctx.startRendering()).getChannelData(0);
      const { project } = window.app;
      const track = project.addTrack("Pad", "audio");
      return project.addAudioClip(track.id, { sampleRate: rate, channels: [data] }, 0).id;
    },
    { seconds: SECONDS, rate: RATE },
  );
  await page.locator(`.arr-clip.audio[data-clip-id="${clipId}"]`).click();
  if (!(await page.locator(".wv").count())) await page.locator('[data-dock-tab="wave"]').click();

  const revision = () => page.evaluate(() => window.app.project.cells.revision.value);
  const status = () => page.locator('[data-role="chord-status"]').innerText();

  // ---- nothing is shown before an analysis
  assert.equal(await page.locator('[data-role="chord-strip"]:not([hidden])').count(), 0, "no lane before the analysis");
  assert.equal(await page.locator('[data-role="chord-show"]:not([hidden])').count(), 0, "no toggle before the analysis");

  // ---- analyse in the Worker; the song is not touched
  const before = await revision();
  const t0 = Date.now();
  await page.locator('[data-role="chord-analyze"]').click();
  await page.locator('[data-role="chord-strip"]:not([hidden])').waitFor({ timeout: 180_000 });
  const seconds1 = (Date.now() - t0) / 1000;
  assert.ok(page.workers().length >= 1, "the analysis ran in a Worker");
  for (const need of ["lv_chordia.onnx", "chords.json", "dsp/manifest.json"]) assert.ok(served.includes(need), `${need} was requested`);
  assert.ok(
    served.some((f) => /^dsp\/plan-\d+\.json$/.test(f)),
    "a tuning plan was requested",
  );
  assert.equal(await revision(), before, "finding chords writes nothing to the song");
  await page.waitForFunction(() => document.querySelectorAll(".wv-chord-strip .wv-chord").length >= 4);
  const names = await page.evaluate(() => [...document.querySelectorAll(".wv-chord-strip .wv-chord")].map((b) => b.textContent));
  const lines = await page.locator(".wv-chord-lines .wv-chord-line").count();
  console.log(
    `analysis ${seconds1.toFixed(1)} s: lane ${JSON.stringify(names)}, ${lines} lines, count "${await page.locator('[data-role="chord-count"]').innerText()}", requested ${[...new Set(served)].join(", ")}`,
  );
  // the chords come back in order and in display form (C, Am, F, G): a no-chord stretch (N.C.) may come first
  const real = names.filter((n) => n && n !== "N.C.");
  assert.deepEqual(real.slice(0, 4), CHORDS, "the rendered progression is named C, Am, F, G");
  assert.ok(lines >= real.length - 1 && lines <= names.length, "a line through the waveform where the chord changes");
  assert.match(await page.locator('[data-role="chord-count"]').innerText(), /^\d+ 段和弦$/);
  const title = await page.locator(".wv-chord-strip .wv-chord", { hasText: "Am" }).first().getAttribute("title");
  assert.equal(title, "Am (A:min)", "a block's tooltip has the Harte label");

  // ---- the toggle hides and shows the lane, and is remembered as a setting
  await page.locator('[data-role="chord-show"]').click();
  await page.waitForFunction(() => document.querySelector('[data-role="chord-strip"]').hidden && !document.querySelector(".wv-chord-line"));
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("studio-settings-v1")).showChords), false);
  assert.equal(await page.locator('[data-role="chord-show"]').getAttribute("aria-pressed"), "false");
  await page.locator('[data-role="chord-show"]').click();
  await page.waitForFunction(
    () => !document.querySelector('[data-role="chord-strip"]').hidden && document.querySelectorAll(".wv-chord-line").length >= 3,
  );
  assert.equal(await page.locator('[data-role="chord-show"]').getAttribute("aria-pressed"), "true");

  // ---- a second run answers from the cache
  const t1 = Date.now();
  await page.locator('[data-role="chord-analyze"]').click();
  await page.waitForFunction(() => /快取/.test(document.querySelector('[data-role="chord-status"]')?.textContent ?? ""));
  const seconds2 = (Date.now() - t1) / 1000;
  console.log(`cached analyze ${seconds2.toFixed(2)} s (first ${seconds1.toFixed(1)} s)`);
  assert.ok(seconds2 < 3, `cached analysis is fast (${seconds2} s)`);
  assert.match(await status(), /快取/);
  assert.equal(await revision(), before, "still nothing written to the song");

  // ---- the session remembers what was found per recording: a clip cut from a file-backed recording shows its share of the chords without a new run
  const recall = await page.evaluate(async () => {
    const { rememberChords, recalledChords } = await import("/src/views/wave/chord-analysis.ts");
    const media = {};
    const clip = (startFrame, frameCount) => ({ sampleRate: 1000, media, startFrame, frameCount });
    rememberChords(clip(0, 10000), [
      [0, 4, "C:maj"],
      [4, 7, "A:min"],
      [7, 10, "N"],
    ]);
    return { whole: recalledChords(clip(0, 10000)), piece: recalledChords(clip(2500, 5000)), outside: recalledChords(clip(0, 12000)) };
  });
  assert.deepEqual(recall.whole, [
    [0, 4, "C:maj"],
    [4, 7, "A:min"],
    [7, 10, "N"],
  ]);
  assert.deepEqual(recall.piece, [
    [0, 1.5, "C:maj"],
    [1.5, 4.5, "A:min"],
    [4.5, 5, "N"],
  ]);
  assert.equal(recall.outside, undefined, "a span that was not analysed is not recalled");
});
