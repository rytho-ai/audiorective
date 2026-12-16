// Modulators on a track's effects, with the real mouse: add an LFO synced 1/4 on Pad, route it to Filter Cutoff by dragging its handle, set the depth by dragging the
// arc on the knob, watch the heard value move while the base stays, let an automation lane move the base, remove the route, Undo / Redo, collapse the strip, reopen.
// Run twice: in Traditional Chinese and in English. SHOTS=<dir> also saves screenshots.
import { mkdirSync } from "node:fs";
import { assert, reloadStudio, run, settledBox } from "./lib.mjs";

const lang = process.argv[2] === "en" ? "en" : "zh-Hant";
const L =
  lang === "en"
    ? { addFx: "+ Effect", filter: "Filter", addMod: "+ Modulator", lfo: "LFO", connect: "Connect…", clock: "Song clock" }
    : { addFx: "＋ 效果", filter: "濾波器", addMod: "＋ 調變器", lfo: "LFO", connect: "連到…", clock: "歌曲時鐘" };
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

await run(`modulation (${lang})`, async ({ newStudio }) => {
  const page = await newStudio({ lang });
  const shot = async (name) => {
    if (shots) await page.screenshot({ path: `${shots}/v2-mod-${name}${lang === "en" ? "-en" : ""}.png` });
  };
  const track = () =>
    page.evaluate(() => {
      const t = window.app.project.tracks.find((x) => x.id === "pad");
      return { effects: t.effects, modulation: t.modulation };
    });
  const reading = () =>
    page.evaluate(() => window.app.ws.effectModulation("pad", window.app.project.tracks.find((x) => x.id === "pad").effects[0].id, "frequency"));

  // ---- the Pad track's devices, with a Filter
  await page.evaluate(() => (window.app.ui.selectedTrackId.value = "pad"));
  await page.locator('[data-dock-tab="devices"]').click();
  await page.locator(".dv").waitFor();
  await page.getByRole("button", { name: L.addFx }).click();
  await page.locator(".dv-menu-item", { hasText: L.filter }).first().click();
  await page.locator('.dv-fx[data-type="filter"]').waitFor();
  const slot = (await track()).effects[0].id;
  const base0 = (await reading()).base;
  await shot("01-filter");

  // ---- add an LFO: synced to a quarter note, with a song clock added for it to follow
  await page.locator('[data-role="mod-add"]').click();
  // the menu offers what can modulate: LFO, ADSR and the song clock; not a note source (MIDI to CV), not an oscillator, filter or amplifier
  const offered = await page.locator(".dv-menu-item").allInnerTexts();
  assert.equal(offered.length, 3, `the modulator menu: ${JSON.stringify(offered)}`);
  assert.ok(!offered.some((x) => /MIDI|Vco|VCO|Filter|VCA|Noise/i.test(x)), `no note source or audio module: ${JSON.stringify(offered)}`);
  await page.locator(".dv-menu-item", { hasText: L.lfo }).first().click();
  await page.locator('.mc[data-mod="LFO-1"]').waitFor();
  let m = (await track()).modulation;
  assert.deepEqual(
    m.patch.modules.map((x) => x.id),
    ["Clock-1", "LFO-1"],
  );
  assert.deepEqual(m.patch.cables, [{ from: "Clock-1.x1", to: "LFO-1.clock" }]);
  assert.equal(m.patch.modules[1].params.sync, 1);
  assert.equal(await page.locator('[data-role="mod-division"]').inputValue(), "1/4");
  await shot("02-lfo-added");

  // ---- drag the handle onto the Cutoff knob
  const knob = page.locator('.dv-fx[data-type="filter"] .dv-knob[data-param="frequency"] .ar-parameter-input');
  const port = page.locator('.mc[data-mod="LFO-1"] [data-role="mod-port"]');
  await port.scrollIntoViewIfNeeded(); // the panel scrolls: the strip sits under the device row
  const pb = await settledBox(page, port);
  const kb = await settledBox(page, knob);
  await page.mouse.move(pb.x + 10, pb.y + pb.height / 2);
  await page.mouse.down();
  await page.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2, { steps: 12 });
  await shot("03-drag");
  await page.mouse.up();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.length === 1);
  m = (await track()).modulation;
  assert.deepEqual(m.routes, [{ from: "LFO-1.sin", to: `${slot}.frequency`, depth: 1 }]);
  await page.locator(".dv-rings .hd").waitFor();
  await shot("04-routed");

  // ---- the depth: drag the arc's handle to the top of the knob
  const k2 = await settledBox(page, knob);
  const hd = await settledBox(page, page.locator(".dv-rings .hd"));
  await page.mouse.move(hd.x + hd.width / 2, hd.y + hd.height / 2);
  await page.mouse.down();
  await page.mouse.move(k2.x + k2.width / 2 + 35, k2.y + k2.height / 2 + 20, { steps: 8 }); // 120 degrees round the dial: near its top end
  await shot("05-depth-drag");
  await page.mouse.up();
  const depth = (await track()).modulation.routes[0].depth;
  assert.ok(depth > 0 && depth < 2 && depth !== 1, `the depth moved: ${depth}`);
  assert.equal(await page.evaluate(() => window.app.project.cells.history.value.undo.length > 0), true);
  const undoLabel = await page.evaluate(() => window.app.project.cells.history.value.undo);
  console.log(`depth ${depth}, undo step "${undoLabel}"`);

  // ---- play: the heard value (gold dot, readout) moves, the base stays put
  await page.locator('[data-role="play"]').click();
  const heard = [];
  const bases = [];
  for (let i = 0; i < 40; i++) {
    const r = await reading();
    heard.push(r.heard);
    bases.push(r.base);
    await page.waitForTimeout(40);
  }
  await shot("06-playing");
  if (shots)
    await page.screenshot({
      path: `${shots}/v2-mod-10-knob-zoom${lang === "en" ? "-en" : ""}.png`,
      clip: { ...(await settledBox(page, page.locator('.dv-fx[data-type="filter"]'))) },
    });
  assert.ok(Math.max(...bases) - Math.min(...bases) < 1e-3, "the base stays while the LFO moves");
  assert.ok(Math.max(...heard) - Math.min(...heard) > 100, `the heard value moves: ${Math.min(...heard)}..${Math.max(...heard)}`);
  const dots = await page.evaluate(() => [...document.querySelectorAll(".dv-rings .dotv")].map((d) => d.getAttribute("cx")));
  assert.ok(dots.length === 1 && dots[0] !== null, "one heard dot");
  const readoutText = await page.locator('.dv-knob[data-param="frequency"] .ar-parameter-value').innerText();
  assert.match(readoutText, /Hz|kHz/);
  assert.equal(await page.locator('.dv-knob[data-param="frequency"] .ar-parameter-value').evaluate((e) => e.classList.contains("dv-heard")), true);

  // ---- an automation lane on the same parameter moves the base; the route still adds to it
  await page.evaluate((s) => {
    const device = `pad:${s}`;
    window.app.project.edit("lane", () =>
      window.app.project.setParameterAutomation(device, "frequency", [
        { time: 0, value: 300, shape: "linear" },
        { time: 30, value: 6000, shape: "linear" },
      ]),
    );
  }, slot);
  await page.evaluate(() => window.app.ws.seek(0));
  await page.waitForTimeout(300);
  const lane = [];
  for (let i = 0; i < 25; i++) {
    lane.push(await reading());
    await page.waitForTimeout(60);
  }
  assert.ok(Math.max(...lane.map((r) => r.base)) - Math.min(...lane.map((r) => r.base)) > 10, "the lane moves the base");
  assert.ok(
    lane.some((r) => Math.abs(r.heard - r.base) > 50),
    "the route still adds to the lane's value",
  );
  const stored = (await track()).effects[0].frequency;
  assert.equal(stored, base0, "the song's own value was not written by the route or the lane");
  await page.locator('[data-role="stop"]').click();
  await page
    .evaluate((s) => window.app.project.edit("lane", () => window.app.project.setParameterAutomation(`pad:${s}`, "frequency", null)), slot)
    .catch(() => undefined);

  // ---- remove the route with the chip's ×, Undo, Redo
  await page.locator('[data-role="route-remove"]').click();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.length === 0);
  assert.equal(await page.locator(".dv-rings").count(), 0, "no rings without a route");
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.length === 1);
  await page.locator(".dv-rings .hd").waitFor();
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.length === 0);
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.length === 1);

  // ---- the connect mode: a second route by the 連到… button and a click on the Reso knob; a choice says why not
  await page.locator('.mc[data-mod="LFO-1"] [data-role="mod-arm"]').click();
  await shot("07-connect-mode");
  await page.locator('.dv-fx[data-type="filter"] .dv-modewrap').click();
  assert.equal((await track()).modulation.routes.length, 1, "a choice refuses the route");
  assert.equal((await track()).effects[0].mode, "lowpass", "and the click that said so did not flip the switch");
  await page.locator('.dv-fx[data-type="filter"] .dv-knob[data-param="q"] .ar-parameter-input').click();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.length === 2);

  // ---- collapse and expand the strip, remembered across a reload
  await page.locator('[data-role="mod-toggle"]').click();
  assert.equal(await page.locator(".dv-strip .sbody").isHidden(), true);
  await shot("08-collapsed");
  await page.waitForTimeout(1500); // the autosave runs a moment after the last edit
  await reloadStudio(page);
  await page.locator('[data-dock-tab="devices"]').click();
  await page.evaluate(() => (window.app.ui.selectedTrackId.value = "pad"));
  await page.locator(".dv-strip").waitFor();
  assert.equal(await page.locator(".dv-strip .sbody").isHidden(), true, "the collapsed state is remembered");
  await page.locator('[data-role="mod-toggle"]').click();
  assert.equal(await page.locator(".dv-strip .sbody").isVisible(), true);
  // the song came back with its modulators and routes
  const again = (await track()).modulation;
  assert.equal(again.routes.length, 2, "the routes survived a reload");
  await page.waitForFunction(() => document.querySelectorAll(".dv-rings").length === 2);
  await shot("09-reopened");

  // ---- a rack insert's knobs take routes too: drag the LFO's handle onto Rack · Cutoff
  await page.getByRole("button", { name: L.addFx }).click();
  // the item that starts with "Rack": a plain "Rack" text match also hits "Ducked by another track" in English (it is case-insensitive)
  await page.locator(".dv-menu-item", { hasText: /^Rack/ }).first().click();
  await page.locator('[data-role="rack-insert"] .dv-knob[data-param]').first().waitFor();
  const rackParam = await page.locator('[data-role="rack-insert"] .dv-knob[data-param]').first().getAttribute("data-param");
  const rackSlot = await page.locator('[data-role="rack-insert"]').getAttribute("data-slot");
  await page.locator('.mc[data-mod="LFO-1"] [data-role="mod-arm"]').click();
  await page.locator('[data-role="rack-insert"] .dv-knob[data-param] .dial').first().scrollIntoViewIfNeeded();
  await page.locator('[data-role="rack-insert"] .dv-knob[data-param] .dial').first().click();
  await page.waitForFunction(
    (to) => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.some((r) => r.to === to),
    `${rackSlot}.${rackParam}`,
  );
  await page.locator('[data-role="rack-insert"] .dv-rings .hd').waitFor();
  assert.equal(await page.locator('[data-role="rack-insert"] .dv-rings .dotv').count(), 1, "the rack knob has its heard dot");
  const rr = await page.evaluate(([s, p]) => window.app.ws.effectModulation("pad", s, p), [rackSlot, rackParam]);
  assert.ok(rr && rr.high > rr.base, "the rack parameter has a modulation range");
  // the arrangement keeps its room: the dock does not take the screen
  const main = await settledBox(page, page.locator(".shell-main"));
  console.log(`arrangement height ${Math.round(main.height)} px`);
  assert.ok(main.height >= 330, `the arrangement keeps room: ${main.height}`);
  await shot("11-rack-routed");
  await page.locator('.dv-patch-card [data-role="route-remove"]').count();

  // ---- rename, then a clock card and remove a modulator (its routes go with it)
  await page.locator('.mc[data-mod="LFO-1"] [data-role="mod-name"]').fill("Wobble");
  await page.locator('.mc[data-mod="LFO-1"] [data-role="mod-name"]').press("Enter");
  await page
    .waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.every((r) => r.from.startsWith("Wobble.")), null, {
      timeout: 5000,
    })
    .catch(async (error) => {
      throw new Error(
        `rename failed; toasts: ${JSON.stringify(await page.locator(".toast-host .toast").allInnerTexts())}; names ${JSON.stringify(await page.evaluate(() => window.app.project.tracks.find((x) => x.id === "pad").modulation))}; ${error.message}`,
      );
    });
  await page.locator('.mc[data-mod="Wobble"] [data-role="mod-remove"]').click();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.length === 0);
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").modulation.routes.length === 3);
  assert.ok(await page.locator(".dv-strip").isVisible());
  // nothing is clipped: the strip and its cards sit inside the panel
  const dock = await settledBox(page, page.locator(".dv"));
  const card = await settledBox(page, page.locator('.mc[data-mod="Wobble"]'));
  assert.ok(card.x >= dock.x && card.x + card.width <= dock.x + dock.width + 1, "the card is inside the panel width");
});
