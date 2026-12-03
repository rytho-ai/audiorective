// Per-pitch mute / solo (transient, playback only): the step grid's lane M / S, the piano-roll key menu and the arrangement header indicator,
// with real clicks, in both languages. Proves the drums track's rendered output follows the filters (compared sample for sample against a render of
// a clip that really lacks those notes), that nothing enters Undo or bumps the version, and that a reload / new project starts clean.
import { assert, fileMenu, reloadStudio, run } from "./lib.mjs";

const filters = (page) => page.evaluate(() => JSON.stringify(window.app.ws.cells.pitchFilters.value));
const hist = (page) =>
  page.evaluate(() =>
    JSON.stringify([window.app.project.cells.history.value, window.app.project.cells.version.value, window.app.project.cells.revision.value]),
  );

/** Renders the drums track over the clip range in the page and keeps the samples under `window.__r[key]`. */
const renderDrums = (page, key, range) =>
  page.evaluate(
    async ({ key, range }) => {
      const { renderMixRange } = window.__smoke.runtime;
      const r = await renderMixRange(window.app.ws, {
        expectedVersion: window.app.project.cells.version.value,
        range,
        trackIds: ["drums"],
        prerollSeconds: 4,
      });
      if (r.status !== "rendered") throw new Error(`render ${r.status}`);
      (window.__r ??= {})[key] = r.audio.channels.map((c) => Float32Array.from(c));
      let sum = 0;
      for (const c of r.audio.channels) for (const v of c) sum += v * v;
      return Math.sqrt(sum);
    },
    { key, range },
  );
/** Largest sample difference between two kept renders. */
const diff = (page, a, b) =>
  page.evaluate(
    ({ a, b }) => {
      const x = window.__r[a];
      const y = window.__r[b];
      let m = 0;
      for (let c = 0; c < x.length; c++)
        for (let i = 0; i < Math.max(x[c].length, y[c].length); i++) m = Math.max(m, Math.abs((x[c][i] ?? 0) - (y[c][i] ?? 0)));
      return m;
    },
    { a, b },
  );
/** Renders the clip as if it only had the notes `keep(pitch)` allows (a throwaway edit, undone afterwards). */
async function renderWithout(page, key, range, clipId, keep) {
  await page.evaluate(
    ({ clipId, src }) => {
      const keep = new Function("p", `return (${src})(p)`);
      const c = window.app.project.tracks.find((t) => t.id === "drums").clips.find((x) => x.id === clipId);
      window.app.project.edit("smoke reference", () => c.midi.edit((d) => d.splice(0, d.length, ...d.filter((n) => keep(n.pitch)))), {
        author: window.app.author,
      });
    },
    { clipId, src: keep.toString() },
  );
  const rms = await renderDrums(page, key, range);
  await page.evaluate(() => window.app.project.undo());
  return rms;
}

async function pass(lang) {
  await run(`pitch-${lang}`, async ({ newStudio }) => {
    const page = await newStudio({ lang });
    const zh = lang === "zh-Hant";
    const info = await page.evaluate(() => {
      const t = window.app.project.tracks.find((x) => x.id === "drums");
      const c = t.clips.find((x) => x.kind === "midi");
      return { id: c.id, range: { startBeat: c.time, endBeat: c.time + c.duration }, kick: 36, snare: 38 };
    });
    assert.equal(await filters(page), "{}");
    await page.locator(`.arr-clip.midi[data-clip-id="${info.id}"]`).dblclick();
    if ((await page.evaluate(() => window.app.ui.dock.value)) !== "steps") await page.locator('[data-dock-tab="steps"]').click();
    await page.locator(".ar-sg-lane").first().waitFor();
    const lane = (name) => page.locator(`.ar-sg-lane[data-lane="${name}"]`);

    // tooltips: real ones, no "coming soon"
    const tips = await lane("Kick").evaluate((el) => [el.querySelector(".ar-sg-mute").title, el.querySelector(".ar-sg-solo").title]);
    console.log(`[${lang}] M / S tooltips:`, tips.join(" | "));
    assert.ok(tips.every((x) => x.length > 8 && !/即將支援|Coming soon/.test(x)));
    assert.ok(zh ? /靜音/.test(tips[0]) && /只聽/.test(tips[1]) : /Mute/.test(tips[0]) && /only/.test(tips[1]));

    let h0 = await hist(page);
    /** The reference renders edit and undo a throwaway clip, so check "nothing moved" first and then re-base. */
    const same = async (why) => {
      assert.equal(await hist(page), h0, why);
    };
    const full = await renderDrums(page, "full", info.range);

    // ---- solo Kick, pressed while the transport is playing
    await page.locator('[data-role="play"]').click();
    await page.waitForFunction(() => window.app.ws.transport.state.value === "playing");
    await lane("Kick").locator(".ar-sg-solo").click();
    assert.equal(await filters(page), `{"drums":{"muted":[],"solo":[${info.kick}]}}`);
    assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "playing", "playback keeps going");
    assert.equal(await lane("Kick").locator(".ar-sg-solo").getAttribute("aria-pressed"), "true");
    const dim = await page.evaluate(() =>
      [...document.querySelectorAll(".sg .ar-sg-lane")].map((l) => [
        l.dataset.lane,
        l.dataset.solo,
        getComputedStyle(l.querySelector(".ar-sg-cells")).opacity,
      ]),
    );
    console.log(`[${lang}] lanes (name, solo, cells opacity) while Kick is soloed:`, JSON.stringify(dim));
    for (const [name, solo, opacity] of dim) assert.equal(Number(opacity) < 1, name !== "Kick", `${name} ${solo}: only the soloed lane is undimmed`);
    // header indicator on the drums track
    const badge = page.locator('.arr-head[data-track-id="drums"] [data-role="pitch-filters"]');
    assert.equal(await badge.isVisible(), true);
    assert.equal(await page.locator('.arr-head[data-track-id="bass"] [data-role="pitch-filters"]').isVisible(), false);
    await page.locator('[data-role="stop"]').click();
    const kickOnly = await renderDrums(page, "solo", info.range);
    await same("solo / clear add no Undo entry and do not bump version / revision");
    const kickRef = await renderWithout(page, "kickRef", info.range, info.id, (p) => p === 36);
    h0 = await hist(page);
    console.log(
      `[${lang}] drums render energy: full ${full.toFixed(3)}, Kick soloed ${kickOnly.toFixed(3)}, notes-only-kick reference ${kickRef.toFixed(3)}`,
    );
    assert.ok(kickOnly < full * 0.95 && kickOnly > 0.01, "solo Kick renders less than the full pattern but not silence");
    assert.ok((await diff(page, "solo", "kickRef")) < 1e-4, "solo Kick sounds exactly like a clip with only kick notes");
    assert.ok((await diff(page, "full", "solo")) > 0.01, "and differs from the full pattern");

    // ---- clear via the header indicator -> back to full
    await badge.click();
    assert.equal(await filters(page), "{}");
    assert.equal(await badge.isVisible(), false);
    assert.equal(await lane("Kick").locator(".ar-sg-solo").getAttribute("aria-pressed"), "false");
    await renderDrums(page, "cleared", info.range);
    assert.ok((await diff(page, "full", "cleared")) < 1e-4, "clearing restores the full pattern");

    // ---- mute Snare
    await lane("Snare").locator(".ar-sg-mute").click();
    assert.equal(await filters(page), `{"drums":{"muted":[${info.snare}],"solo":[]}}`);
    assert.equal(await lane("Snare").getAttribute("data-muted"), "true");
    await renderDrums(page, "muted", info.range);
    await same("mute adds no Undo entry and does not bump version / revision");
    await renderWithout(page, "snareRef", info.range, info.id, (p) => p !== 38);
    h0 = await hist(page);
    assert.ok((await diff(page, "muted", "snareRef")) < 1e-4, "muting Snare sounds exactly like a clip without snare notes");
    assert.ok((await diff(page, "full", "muted")) > 0.01);
    await lane("Snare").locator(".ar-sg-mute").click();
    assert.equal(await filters(page), "{}");

    // ---- the state survives switching track / clip (it is the Workspace's, not the grid's)
    await lane("Kick").locator(".ar-sg-solo").click();
    await lane("Snare").locator(".ar-sg-mute").click();
    const bassClip = await page.evaluate(() => window.app.project.tracks.find((t) => t.id === "bass").clips.find((c) => c.kind === "midi").id);
    await page.locator(`.arr-clip.midi[data-clip-id="${bassClip}"]`).dblclick();
    await page.waitForTimeout(300);
    await page.locator(`.arr-clip.midi[data-clip-id="${info.id}"]`).dblclick();
    await page.locator(".ar-sg-lane").first().waitFor();
    assert.equal(await lane("Kick").locator(".ar-sg-solo").getAttribute("aria-pressed"), "true", "a grid made later starts from the stored filters");
    assert.equal(await lane("Snare").locator(".ar-sg-mute").getAttribute("aria-pressed"), "true");
    await page.locator('.arr-head[data-track-id="drums"] [data-role="pitch-filters"]').click();

    // ---- piano roll: right-click a key
    await page.locator(`.arr-clip.midi[data-clip-id="${bassClip}"]`).dblclick();
    if ((await page.evaluate(() => window.app.ui.dock.value)) !== "piano") await page.locator('[data-dock-tab="piano"]').click();
    await page.waitForFunction(() => window.app.ui.dock.value === "piano");
    await page.locator(".pr-key").first().waitFor();
    const pitch = await page.evaluate(() => {
      const c = window.app.project.tracks.find((t) => t.id === "bass").clips.find((x) => x.kind === "midi");
      return c.midi.notes.value[0].pitch;
    });
    const key = page.locator(`.pr-key[data-pitch="${pitch}"]`);
    await key.click({ button: "right" });
    await page.locator(".arr-menu .item", { hasText: zh ? "靜音這個音高" : "Mute this pitch" }).click();
    assert.equal(await filters(page), `{"bass":{"muted":[${pitch}],"solo":[]}}`);
    assert.ok(await key.evaluate((e) => e.classList.contains("pf-muted")));
    await key.click({ button: "right" });
    await page.locator(".arr-menu .item", { hasText: zh ? "只聽這個音高" : "Hear only this pitch" }).click();
    assert.equal(await filters(page), `{"bass":{"muted":[${pitch}],"solo":[${pitch}]}}`);
    assert.ok(await key.evaluate((e) => e.classList.contains("pf-solo")));
    assert.equal(await page.locator('.arr-head[data-track-id="bass"] [data-role="pitch-filters"]').isVisible(), true);
    await key.click({ button: "right" });
    await page.locator(".arr-menu .item", { hasText: zh ? "清除音高靜音／獨奏" : "Clear pitch mute / solo" }).click();
    assert.equal(await filters(page), "{}");
    assert.ok(!(await key.evaluate((e) => e.classList.contains("pf-muted") || e.classList.contains("pf-solo"))));
    assert.equal(await hist(page), h0, "piano-roll menu adds no Undo entry");

    // ---- reload and New project start clean
    await page.evaluate(() => window.app.ws.setPitchSolo("drums", 36, true));
    await reloadStudio(page, "demo");
    assert.equal(await filters(page), "{}", "reload: filters are gone");
    await page.evaluate(() => window.app.ws.setPitchMute("drums", 38, true));
    await fileMenu(page, "file.new");
    await page.locator('[data-role="prompt-ok"]').click();
    const ok = page.locator('[data-role="confirm-ok"]');
    if (await ok.isVisible({ timeout: 1000 }).catch(() => false)) await ok.click();
    await page.waitForFunction(
      () => window.app.project.tracks.length === 0 && !document.body.dataset.start && !document.querySelector(".boot-overlay"),
    );
    assert.equal(await filters(page), "{}", "new project: filters are gone");
  });
}
const lang = process.argv[2] ?? "zh-Hant";
await pass(lang);
