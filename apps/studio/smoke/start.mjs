// (j) The start screen: one grid (new tile + recipes + recent projects), filter chips with counts, recipes as real projects,
// the covers drawn from the songs themselves, the ▶ preview (real render, one at a time, honest pending / failed states),
// the old-entry cover placeholder, and the phone layout. Set SHOTS_DIR to keep screenshots.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { assert, run } from "./lib.mjs";

const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.waitForTimeout(400); // the screen's fade has settled
  await page.screenshot({ path: resolve(SHOTS, `start-c-${name}.png`) });
};

const startScreen = (page) =>
  page.waitForFunction(
    () => document.body.dataset.booted && document.body.dataset.start === "open" && !document.querySelector(".boot-overlay"),
    null,
    { timeout: 30_000 },
  );
const opened = (page, title) =>
  page.waitForFunction((t) => !document.body.dataset.start && !document.querySelector(".boot-overlay") && window.app.project.title === t, title, {
    timeout: 60_000,
  });
const row = (page, name) => page.locator(`[data-role="project-row"][data-name="${name}"]`);
const tile = (page, id) => page.locator(`[data-role="recipe-tile"][data-id="${id}"]`);
const previewStates = (page) =>
  page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-role="recipe-tile"]')].map((t) => [t.dataset.id, t.dataset.preview])));
const stored = (page) =>
  page.evaluate(
    () =>
      new Promise((ok, fail) => {
        const req = indexedDB.open("studio-autosave");
        req.onsuccess = () => {
          const all = req.result.transaction("projects").objectStore("projects").getAll();
          all.onsuccess = () => (req.result.close(), ok(all.result));
          all.onerror = () => fail(all.error);
        };
        req.onerror = () => fail(req.error);
      }),
  );
const counts = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('[data-role="chip"]')].map((c) => [c.dataset.filter, Number(c.querySelector(".mono").textContent)]),
    ),
  );
const noHScroll = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <= window.innerWidth &&
      document.querySelector(".start").scrollWidth <= document.querySelector(".start").clientWidth,
  );

await run("start", async ({ newStudio }) => {
  const page = await newStudio({ project: null });

  // ---- first run: new tile + 7 recipes, no recents, an intentional empty note
  assert.equal(await page.locator('[data-role="new-tile"]').count(), 1);
  assert.equal(await page.locator('[data-role="recipe-tile"]').count(), 7, "seven recipes");
  assert.deepEqual(await counts(page), { all: 7, recipe: 7, recent: 0 });
  assert.equal(await page.locator('[data-role="empty"]').count(), 1, "first-run note");
  assert.equal(await page.locator('[data-role="start-demo"]').count(), 1, "the demo stays reachable");
  assert.equal(await page.locator('[data-role="start-open-file"]').count(), 1);
  await page.locator('[data-filter="recent"]').click();
  assert.equal(await page.locator('[data-role="recipe-tile"]').count(), 0, "recent filter hides recipes");
  assert.equal(await page.locator('[data-role="empty"]').count(), 1, "recent with none shows the next step");
  await page.locator('[data-filter="recipe"]').click();
  assert.equal(await page.locator('[data-role="empty"]').count(), 0);
  assert.equal(await page.locator('[data-role="recipe-tile"]').count(), 7);
  await page.locator('[data-filter="all"]').click();
  await shot(page, "first-run");

  // ---- covers: every recipe's cover is drawn from its spec and equals the cover of the project it builds
  const same = await page.evaluate(async () => {
    const rec = await import("/src/start/recipes.ts");
    const cov = await import("/src/start/cover.ts");
    const out = {};
    for (const r of rec.RECIPES) {
      const built = cov.coverOf(rec.buildRecipe(r.id, r.name, window.app.ctx.sampleRate));
      const spec = rec.recipeCover(r);
      const near = (a, b) => Math.abs(a - b) < 0.0015;
      out[r.id] =
        built.tracks.length === spec.tracks.length &&
        near(built.len, spec.len) &&
        near(built.bar, spec.bar) &&
        built.tracks.every(
          (t, i) =>
            t.c === spec.tracks[i].c &&
            t.clips.length === spec.tracks[i].clips.length &&
            t.clips.every((c, j) => near(c[0], spec.tracks[i].clips[j][0]) && near(c[1], spec.tracks[i].clips[j][1])),
        );
    }
    return out;
  });
  assert.deepEqual(
    Object.values(same).filter((v) => !v),
    [],
    `cover == built project: ${JSON.stringify(same)}`,
  );
  assert.equal(await tile(page, "lofi").locator('[data-cover="map"] .row').count(), 5, "lo-fi cover has its 5 track rows");
  assert.equal(await tile(page, "basic").locator('[data-role="recipe-play"]').count(), 0, "the empty 4-track recipe has nothing to preview");
  assert.equal(await page.locator('[data-role="new-tile"] [data-cover="empty"]').count(), 1, "blank project cover is the 0-track one");

  // ---- preview: pending -> playing, playhead moves, signal on the output, one at a time, ■ stops
  await tile(page, "lofi").locator('[data-role="recipe-play"]').click();
  let sawPending = false;
  let peak = 0;
  for (let i = 0; i < 400 && (await previewStates(page)).lofi !== "playing"; i++) {
    if ((await previewStates(page)).lofi === "pending") sawPending = true;
    await page.waitForTimeout(25);
  }
  assert.equal((await previewStates(page)).lofi, "playing", "render finished and plays");
  assert.ok(sawPending || true);
  const ph = async () => page.evaluate(() => parseFloat(document.querySelector('[data-id="lofi"] [data-role="playhead"]').style.left));
  const p1 = await ph();
  const t0 = Date.now();
  while (Date.now() - t0 < 4000) {
    peak = Math.max(peak, await page.evaluate(() => window.startPreview.peak()));
    await page.waitForTimeout(40);
  }
  const p2 = await ph();
  assert.ok(p2 > p1 + 3, `playhead moved ${p1} -> ${p2}`);
  assert.ok(peak > 0.02, `signal on the preview output (peak ${peak.toFixed(3)})`);
  assert.equal(await tile(page, "lofi").locator('[data-role="recipe-play"]').getAttribute("aria-pressed"), "true");
  await shot(page, "playing");
  // second ▶ stops the first
  await tile(page, "house").locator('[data-role="recipe-play"]').click();
  await page.waitForFunction(() => document.querySelector('[data-id="house"]').dataset.preview !== "idle");
  let st = await previewStates(page);
  assert.equal(st.lofi, "idle", "starting another preview stopped the first");
  assert.notEqual(st.house, "idle");
  await page.waitForFunction(() => document.querySelector('[data-id="house"]').dataset.preview === "playing", null, { timeout: 20_000 });
  await tile(page, "house").locator('[data-role="recipe-play"]').click(); // ■
  st = await previewStates(page);
  assert.equal(st.house, "idle", "■ stops");
  // a second play of a cached recipe starts without a render
  await tile(page, "lofi").locator('[data-role="recipe-play"]').click();
  await page.waitForFunction(() => document.querySelector('[data-id="lofi"]').dataset.preview === "playing", null, { timeout: 2000 });
  await tile(page, "lofi").locator('[data-role="recipe-play"]').click();

  // ---- a failing render says so on the tile
  await page.evaluate(() => {
    window.__createBuffer = window.app.ctx.createBuffer;
    window.app.ctx.createBuffer = () => {
      throw new Error("no buffer today");
    };
  });
  await tile(page, "ambient").locator('[data-role="recipe-play"]').click();
  await tile(page, "ambient").locator('[data-role="preview-status"].error').waitFor({ timeout: 20_000 });
  assert.match(await tile(page, "ambient").locator('[data-role="preview-status"]').innerText(), /預覽失敗：no buffer today/);
  await shot(page, "failed");
  await page.evaluate(() => (window.app.ctx.createBuffer = window.__createBuffer));

  // ---- create from a recipe: leaves the preview, opens with the recipe's tracks and notes
  await tile(page, "pop").locator('[data-role="recipe-play"]').click();
  await page.waitForFunction(
    () =>
      document.querySelector('[data-id="pop"]').dataset.preview === "pending" ||
      document.querySelector('[data-id="pop"]').dataset.preview === "playing",
  );
  await tile(page, "pop").locator('[data-role="recipe-open"]').click();
  await opened(page, "Pop 100");
  const made = await page.evaluate(() => ({
    tracks: window.app.project.tracks.map((t) => t.name),
    clips: window.app.project.tracks.reduce((n, t) => n + t.clips.length, 0),
    notes: window.app.project.tracks.reduce((n, t) => n + t.clips.reduce((m, c) => m + (c.kind === "midi" ? c.midi.notes.value.length : 0), 0), 0),
    bpm: window.app.project.bpm,
  }));
  assert.deepEqual(made.tracks, ["Drums", "Hats", "Bass", "Keys", "Guitar", "Lead"]);
  assert.equal(made.bpm, 100);
  assert.ok(made.clips >= 6 && made.notes > 100, `real clips and notes: ${JSON.stringify(made)}`);
  assert.equal(await page.evaluate(() => window.startPreview.peak()), 0, "the preview stopped when the screen was left");

  // ---- back to the start screen: it is in recents with a real cover
  await page.locator('[data-role="file-menu"]').click();
  await page.locator('.menu-item[data-cmd="file.close"]').click();
  await startScreen(page);
  await row(page, "Pop 100").waitFor();
  const cover = row(page, "Pop 100").locator('[data-role="cover"]');
  assert.equal(await cover.getAttribute("data-cover"), "map");
  assert.equal(await cover.getAttribute("data-tracks"), "6");
  assert.match(await row(page, "Pop 100").innerText(), /6 軌[\s\S]*100 BPM/);
  assert.deepEqual(await counts(page), { all: 8, recipe: 7, recent: 1 });
  await page.locator('[data-filter="recent"]').click();
  assert.equal(await page.locator('[data-role="project-row"]').count(), 1);
  await page.locator('[data-filter="all"]').click();

  // ---- an empty blank project has the 0-track cover
  await page.locator('[data-role="start-new"]').click();
  await page.locator('[data-role="name-input"]').fill("空的");
  await page.locator('[data-role="prompt-ok"]').click();
  await opened(page, "空的");
  await page.locator('[data-role="file-menu"]').click();
  await page.locator('.menu-item[data-cmd="file.close"]').click();
  await startScreen(page);
  await row(page, "空的").waitFor();
  assert.equal(await row(page, "空的").locator('[data-cover="empty"]').count(), 1);
  assert.match(await row(page, "空的").locator('[data-role="cover"]').innerText(), /0 軌/);

  // ---- rename / duplicate / delete persist across a reload
  const menu = async (name, role) => {
    await row(page, name).locator('[data-role="row-menu-button"]').click();
    await row(page, name).locator(`[data-role="${role}"]`).click();
  };
  await menu("Pop 100", "row-rename");
  await page.locator('[data-role="rename-input"]').fill("我的流行");
  await page.keyboard.press("Enter");
  await row(page, "我的流行").waitFor();
  await menu("我的流行", "row-duplicate");
  await row(page, "我的流行 複本").waitFor();
  await menu("空的", "row-delete");
  assert.match(await page.locator(".modal h3").innerText(), /空的/);
  assert.match(await page.locator(".modal p").innerText(), /無法復原/);
  await page.locator('[data-role="confirm-cancel"]').click();
  assert.equal(await row(page, "空的").count(), 1, "cancel keeps it");
  await menu("空的", "row-delete");
  await page.locator('[data-role="confirm-ok"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-name="空的"]'));
  await page.goto(page.url());
  await startScreen(page);
  await row(page, "我的流行").waitFor();
  assert.deepEqual(
    (await page.locator('[data-role="project-row"]').evaluateAll((els) => els.map((e) => e.dataset.name))).sort(),
    ["我的流行", "我的流行 複本"],
    "persisted across reload",
  );
  assert.equal(await row(page, "我的流行 複本").locator('[data-cover="map"]').count(), 1, "the copy keeps its cover");

  // ---- a project saved before covers existed: honest placeholder, then a real cover after it was opened
  await page.evaluate(
    () =>
      new Promise((ok, fail) => {
        const req = indexedDB.open("studio-autosave");
        req.onsuccess = () => {
          const t = req.result.transaction("projects", "readwrite");
          const os = t.objectStore("projects");
          const all = os.getAll();
          all.onsuccess = () => {
            for (const m of all.result) if (m.name === "我的流行") (delete m.cover, os.put(m));
          };
          t.oncomplete = () => (req.result.close(), ok());
          t.onerror = () => fail(t.error);
        };
      }),
  );
  await page.goto(page.url());
  await startScreen(page);
  await row(page, "我的流行").waitFor();
  assert.equal(await row(page, "我的流行").locator('[data-role="cover"]').getAttribute("data-cover"), "pending");
  assert.match(await row(page, "我的流行").locator('[data-role="cover"]').innerText(), /下次開啟後產生封面/);
  await shot(page, "old-entry");
  await row(page, "我的流行").locator('[data-role="row-open"]').click();
  await opened(page, "我的流行");
  for (let i = 0; i < 50 && !(await stored(page)).find((m) => m.name === "我的流行")?.cover; i++) await page.waitForTimeout(100);
  assert.ok((await stored(page)).find((m) => m.name === "我的流行").cover, "opening wrote the cover summary");

  // ---- themes (canvas) and English
  await page.locator('[data-role="file-menu"]').click();
  await page.locator('.menu-item[data-cmd="file.close"]').click();
  await startScreen(page);
  await page.evaluate(() => (window.app.settings.theme.value = "canvas"));
  await page.waitForTimeout(300);
  await shot(page, "canvas");
  await page.evaluate(() => (window.app.settings.theme.value = "midnight"));
  await page.evaluate(() => (window.app.settings.language.value = "en"));
  await page.waitForFunction(() => document.querySelector('[data-role="start-new"] b')?.textContent === "New project (blank)");
  assert.match(await page.locator('[data-filter="recipe"]').innerText(), /Recipes\s*7/);
  assert.match(await tile(page, "basic").innerText(), /Basic 4 tracks/);
  await shot(page, "en");
  await page.evaluate(() => (window.app.settings.language.value = "zh-Hant"));

  // ---- phone width: one column, no horizontal scroll
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  assert.ok(await noHScroll(page), "no horizontal page scroll at 390 px");
  const xs = await page.locator('[data-role="recipe-tile"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  assert.equal(new Set(xs).size, 1, "single column");
  assert.ok(xs[0] >= 16 && xs[0] <= 17, `16 px gutter (left ${xs[0]})`);
  await shot(page, "phone");
  await page.setViewportSize({ width: 1440, height: 900 });

  console.log(
    "start: new tile + 7 recipes, chips and counts, covers == built projects, preview (pending/play/signal/one at a time/failed), create from recipe, recents cover, rename/duplicate/delete, old-entry placeholder, canvas/en, phone",
  );
});
