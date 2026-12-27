// The studio's own plug-ins in the browser panel (瀏覽 > 外掛), added by click, by drag and with Undo.
//  - always: every plug-in of the catalogue has its picture, group and text in both languages; without the files the panel says how to get them
//  - an instrument makes a track of its own on an empty song, takes the place of a MIDI track's plug-in, and leaves its effects alone
//  - an effect goes to the end of the chain, by button and by drag; an instrument dropped on an audio track does nothing
//  - a MIDI track that plays its built-in instrument refuses an effect, which would make it silent; it takes one once a plug-in plays it
//  - a slow download counts in the button without drawing the rows again; a song opened meanwhile stays as it is
//  - search, groups, the about popover, the licence page; a saved song loads its plug-ins again without asking
//   node smoke/catalogue.mjs            needs the bundles mno, tapa and signalsmith-basics: node plugins/fetch.mjs [names]
//   node smoke/catalogue.mjs all 1/4    adds every installed plug-in once, here the first quarter of them, on a large and a small page
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assert, loadCatalogue, newEmptySong, reloadStudio, run, studioRoot, waitToast } from "./lib.mjs";

const read = (file) => JSON.parse(readFileSync(resolve(studioRoot, file), "utf8"));
const { plugins, bundles } = read("plugins/catalog.json");
const list = resolve(studioRoot, "public/plugin-catalogue/installed.json");
const installed = existsSync(list) ? Object.keys(read(list)) : [];
const [mode, share = "1/1"] = process.argv.slice(2);

const openPanel = async (page) => {
  await page.evaluate(() => (window.app.ui.side.value = "browser"));
  await page.locator('[data-tab="plug"]').click();
};
const row = (page, slug) => page.locator(`[data-plugin="${slug}"]`);
const devices = (page, track = 0) => page.evaluate((i) => window.app.project.tracks[i]?.devices.map((device) => device.name) ?? null, track);
const ready = (page) =>
  page.waitForFunction(
    () =>
      !document.querySelector('.br-item:not(.incompat) [data-role="add-plugin"]:disabled') &&
      window.app.project.tracks.every((t) => t.devices.every((x) => window.app.ws.host(x.id))),
    null,
    { timeout: 30_000 },
  );
/** Presses the plug-in's button and waits for its device, its host and its window. */
const add = async (page, slug) => {
  await row(page, slug).locator('[data-role="add-plugin"]').click();
  const { clapId } = plugins.find((plugin) => plugin.slug === slug);
  await page.waitForFunction(
    (id) => {
      const device = window.app.project.tracks.flatMap((track) => track.devices).find((x) => x.pluginId === id);
      return (
        device &&
        window.app.ws.host(device.id) &&
        document.querySelector(`[data-role="plugin-window"][data-device="${device.id}"]`)?.style.visibility === ""
      );
    },
    clapId,
    { timeout: 45_000 },
  );
};
/** Closes every plug-in window and waits until they no longer lie over the page. */
const closeWindows = async (page) => {
  await page.evaluate(() => document.querySelectorAll('[data-role="plugin-window-close"]').forEach((button) => button.click()));
  await page.waitForFunction(() => !document.querySelector('[data-role="plugin-window"]'));
};

async function everyPlugin({ newStudio, errors }) {
  const [part, parts] = share.split("/").map(Number);
  const mine = plugins.filter((plugin) => installed.includes(plugin.bundle)).filter((_, i) => i % parts === part - 1);
  const page = await newStudio();
  page.setDefaultTimeout(10_000);
  await newEmptySong(page);
  await page.locator('[data-role="add-midi"]').click();
  await page.locator('[data-role="add-audio"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 2);
  await openPanel(page);
  for (const plugin of mine) {
    const seen = [];
    await page.evaluate((i) => (window.app.ui.selectedTrackId.value = window.app.project.tracks[i].id), plugin.kind === "instrument" ? 0 : 1);
    await add(page, plugin.slug);
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(250); // page time: the window's own 150 ms motion
      const box = await page.locator('[data-role="plugin-window"]:not(.leaving)').boundingBox();
      const inside = box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height;
      assert.ok(inside, `${plugin.name} is inside ${viewport.width} x ${viewport.height}: ${JSON.stringify(box)}`);
      seen.push(`${Math.round(box.width)}x${Math.round(box.height)} ${await page.locator(".pw-zoom").last().innerText()}`.trim());
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${plugin.slug}-${viewport.width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.deepEqual(errors.splice(0), [], `${plugin.name}: console / page errors`);
    console.log(`${plugin.name}: ${seen.join(" | ")}`);
    await closeWindows(page); // a large one covers the Undo button
    await page.locator('[data-role="undo"]').click();
    await page.waitForFunction(() => !window.app.project.tracks.some((track) => track.devices.length));
  }
  assert.ok(mine.length, "plug-ins to add");
  console.log(`${mine.length} plug-ins added from the list`);
}

async function catalogue({ newStudio, server, url }) {
  // ---- the data: nothing in the list lacks a picture, a group or a text
  const { zh, en } = await loadCatalogue(server);
  for (const plugin of plugins) {
    assert.ok(bundles[plugin.bundle], `${plugin.slug} has a download`);
    assert.ok(existsSync(resolve(studioRoot, `plugins/shots/${plugin.slug}.webp`)), `${plugin.slug} has a picture`);
    for (const words of [zh, en])
      for (const id of [`plugins.about.${plugin.slug}`, `plugins.group.${plugin.group}`]) assert.ok(words[id], `a text for ${id}`);
    assert.match(`${plugin.homepage} ${plugin.source}`, /^https:\S+ https:\S+$/, `${plugin.slug} names its source`);
    assert.ok(plugin.licence && plugin.author, `${plugin.slug} names its licence and author`);
  }

  // ---- a studio without the files says so
  const bare = await newStudio();
  const answers = [(route) => route.abort(), (route) => route.fulfill({ status: 404 })];
  await bare.route("**/plugin-catalogue/installed.json", (route) => answers.shift()(route));
  await openPanel(bare);
  const says = (id) => bare.waitForFunction((text) => document.querySelector('.br-list [data-role="empty"]')?.textContent === text, zh[id]);
  await says("plugins.unreachable");
  await bare.locator('[data-tab="fx"]').click();
  await bare.locator('[data-tab="plug"]').click(); // opening it again asks again
  await says("plugins.missing");
  assert.match(zh["plugins.missing"], /plugins\/fetch\.mjs/);
  await bare.context().close();

  const needed = ["mno", "tapa", "signalsmith-basics"].filter((name) => !installed.includes(name));
  if (needed.length) return console.log(`SKIP adding plug-ins: run node plugins/fetch.mjs ${needed.join(" ")}`);

  const page = await newStudio();
  page.setDefaultTimeout(8_000);
  await newEmptySong(page);
  await openPanel(page);

  // ---- an empty song: an effect needs a track, an instrument brings one; both in one Undo step
  const shown = plugins.filter((plugin) => installed.includes(plugin.bundle));
  await page.waitForFunction((n) => document.querySelectorAll("[data-plugin]").length === n, shown.length);
  assert.equal(await row(page, "basics-crunch").locator('[data-role="add-plugin"]').isDisabled(), true, "an effect waits for a track");
  await add(page, "mno");
  assert.deepEqual(await page.evaluate(() => window.app.project.tracks.map(({ name, kind }) => [name, kind])), [["MNO", "midi"]]);
  await waitToast(page, /MNO/);
  await page.evaluate(() => void window.app.ws.playNote(window.app.project.tracks[0].id, { pitch: 48, velocity: 1, duration: 1 }));
  await page.waitForFunction(() => (window.app.ws.cells.levels.value.tracks[window.app.project.tracks[0].id] ?? -Infinity) > -50, null, {
    timeout: 5000,
  });
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 0 && !document.querySelector('[data-role="plugin-window"]'));
  await page.locator('[data-role="redo"]').click();
  await ready(page);

  // ---- on a MIDI track: effects line up behind the instrument, another instrument takes its place
  await add(page, "basics-crunch");
  await add(page, "basics-chorus");
  await closeWindows(page);
  await add(page, "tapa");
  const chain = await devices(page);
  assert.equal(chain.length, 3, chain.join());
  assert.match(chain.join(), /Tapa.*Crunch.*Chorus/i, "the new instrument is first and the effects stay");
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => /MNO/i.test(window.app.project.tracks[0].devices[0].name));
  assert.equal((await devices(page)).length, 3, "one Undo step brings the old instrument back");
  await closeWindows(page);

  // ---- a track that plays its built-in instrument: an effect would silence it, so it is refused until a plug-in plays the track
  await page.locator('[data-role="add-midi"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 2);
  await page.locator('[data-tab="inst"]').click();
  await page.locator('[data-role="swap"]').first().click();
  await page.waitForFunction(() => window.app.project.tracks[1].sampler);
  await page.locator('[data-tab="plug"]').click();
  assert.equal(await row(page, "basics-crunch").locator('[data-role="add-plugin"]').isDisabled(), true, "no effect over a built-in instrument");
  assert.equal(await page.locator('[data-role="plugin-why"]').innerText(), zh["plugins.needInstrument"], "and the panel says why");
  const midi = page.locator(`.arr-lane[data-track-id="${await page.evaluate(() => window.app.project.tracks[1].id)}"]`);
  await row(page, "basics-crunch").dragTo(midi);
  assert.equal((await devices(page, 1)).length, 0, "nor by drag");
  await row(page, "tapa").dragTo(midi);
  await page.waitForFunction(() => window.app.project.tracks[1].devices.length === 1, null, { timeout: 30_000 });
  await ready(page);
  assert.equal(await row(page, "basics-crunch").locator('[data-role="add-plugin"]').isDisabled(), false, "a plug-in instrument takes effects");
  await closeWindows(page);
  for (const left of [1, 0]) {
    await page.locator('[data-role="undo"]').click(); // the plug-in, then the built-in instrument
    await page.waitForFunction(
      (n) => !window.app.project.tracks[1].devices.length && (n ? 1 : 0) === (window.app.project.tracks[1].sampler ? 1 : 0),
      left,
    );
  }
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 1);

  // ---- drag: an effect onto an audio track; an instrument there does nothing
  await page.locator('[data-role="add-audio"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 2);
  const audio = page.locator(`.arr-lane[data-track-id="${await page.evaluate(() => window.app.project.tracks[1].id)}"]`);
  await row(page, "basics-reverb").dragTo(audio);
  await page.waitForFunction(() => window.app.project.tracks[1].devices.length === 1, null, { timeout: 30_000 });
  await ready(page);
  await closeWindows(page);
  await row(page, "tapa").dragTo(audio);
  assert.equal(await page.evaluate(() => document.querySelectorAll(".br-drop-ok, .br-drop-bad").length), 0, "the marks go away");
  assert.deepEqual([(await devices(page, 1)).length, await page.evaluate(() => window.app.project.tracks.length)], [1, 2]);

  // ---- search, groups, and nothing found
  const rows = () => page.locator("[data-plugin]").evaluateAll((all) => all.map((el) => el.dataset.plugin));
  await page.locator(".br-search").fill("signalsmith");
  assert.deepEqual(
    await rows(),
    shown.filter((plugin) => /signalsmith/i.test(`${plugin.name} ${plugin.author}`)).map((plugin) => plugin.slug),
  );
  await page.locator('[data-group="space"]').click();
  assert.deepEqual(await rows(), ["basics-reverb"], "search and group work together");
  await page.locator(".br-search").fill("no such plug-in");
  assert.equal(await page.locator('.br-list [data-role="empty"]').innerText(), zh["plugins.none"]);
  await page.locator(".br-search").fill("");
  await page.locator('[data-group="all"]').click();

  // ---- who made it, under which licence, from which source
  const about = page.locator('[data-role="plugin-about"]');
  const mno = plugins.find((plugin) => plugin.slug === "mno");
  const last = page.locator("[data-plugin]").last();
  await last.click();
  const box = await about.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 900, `the last row's popover is inside the page: ${JSON.stringify(box)}`);
  await page.keyboard.press("Escape");
  await row(page, "mno").focus();
  await page.keyboard.press("Enter");
  assert.ok((await about.innerText()).includes(mno.licence) && (await about.innerText()).includes(mno.author));
  assert.deepEqual(await about.locator("a").evaluateAll((all) => all.map((a) => a.getAttribute("href"))), [
    "plugin-catalogue/licences.html",
    mno.source,
  ]);
  await page.keyboard.press("Escape");

  // ---- the form for an address closes again
  await page.locator('[data-role="plugin-open-picker"]').click();
  await page.locator('[data-role="plugin-picker-close"]').click();
  await page.locator('[data-role="plugin-picker"]').waitFor({ state: "detached" });
  const page2 = await page.context().newPage();
  await page2.goto(`${url}plugin-catalogue/licences.html`);
  assert.equal(await page2.locator("tr").count(), shown.length + 1, "one row for each plug-in");
  const local = await page2.locator('a:not([href^="https:"])').evaluateAll((all) => [...new Set(all.map((a) => a.href))]);
  for (const href of local) assert.ok((await page2.request.get(href)).ok(), href);
  await page2.close();

  // ---- a saved song finds its plug-ins again
  await page.waitForTimeout(1500); // the autosave runs a moment after the last edit
  await reloadStudio(page);
  await ready(page);
  assert.equal((await devices(page)).length, 3);
  assert.deepEqual(await page.evaluate(() => window.app.ws.cells.warnings.value), []);

  // ---- English
  await page.evaluate(() => (window.app.settings.language.value = "en"));
  await openPanel(page);
  assert.equal(await page.locator('[data-tab="plug"]').innerText(), en["plugins.tab"]);
  assert.ok((await row(page, "mno").innerText()).includes(en["plugins.about.mno"]));

  // ---- a slow download: the rows stay, the others wait, a second press stops it, and a song opened meanwhile gets nothing
  let go;
  const held = new Promise((ok) => (go = ok));
  await page.route("**/mno.wclap/module.wasm", async (route) => (await held, route.continue()));
  const button = await row(page, "mno").locator('[data-role="add-plugin"]').elementHandle();
  const label = await button.textContent();
  await button.dblclick(); // counts as one press
  await page.waitForFunction((el) => el.isConnected && el.textContent === "0% ×", button);
  await button.click();
  await page.waitForFunction(([el, label]) => el.isConnected && el.textContent === label && document.activeElement === el, [button, label]);
  await button.click();
  await page.waitForFunction((el) => el.isConnected && el.textContent === "0% ×", button);
  assert.equal(await row(page, "tapa").locator('[data-role="add-plugin"]').isDisabled(), true);
  await page.evaluate(() => (window.app.settings.language.value = "zh-Hant"));
  await newEmptySong(page);
  await openPanel(page);
  await page.waitForFunction(() => !document.querySelector('[data-plugin="mno"] [data-role="add-plugin"]').disabled);
  go();
  await page.waitForTimeout(500); // page time: what a download that went on would need
  assert.equal(await page.evaluate(() => window.app.project.tracks.length), 0, "the new song stays empty");
}

await run("catalogue", mode === "all" ? everyPlugin : catalogue, { budget: 300_000 });
