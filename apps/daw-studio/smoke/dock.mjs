// Dock (new in the studio, ported from daw-demo's lower-panel handle and its status / log):
//  - the resize handle above the dock tabs: drag with the mouse, nudge with the keys, limits, remembered across a reload and tabs
//  - the status line and the activity log: toasts still appear, every one is also listed with its time and kind, warnings and
//    errors raise the badge, the panel opens upward, clears to an empty state that names the next step, closes on Escape
// Run twice: in Traditional Chinese and in English.
import { assert, reloadStudio, run, settledBox } from "./lib.mjs";

const lang = process.argv[2] === "en" ? "en" : "zh-Hant";
const L =
  lang === "en"
    ? { activity: "Activity", clear: "Clear", ready: "Ready", warn: "Warning", error: "Error" }
    : { activity: "活動紀錄", clear: "清除", ready: "就緒", warn: "警告", error: "錯誤" };

await run(`dock (${lang})`, async ({ newStudio }) => {
  const page = await newStudio({ lang });
  const body = () => settledBox(page, page.locator(".dock-content"));
  const handle = page.locator('[data-role="dock-resize"]');
  const stored = () => page.evaluate(() => window.app.settings.dockHeight.value);

  // ---- the handle only exists while a tab is open
  assert.equal(await handle.isVisible(), false, "no handle while the dock is closed");
  await page.locator('[data-dock-tab="steps"]').click();
  const base = await body();
  assert.equal(Math.round(base.height), 300, "the step tab opens at its own height");
  assert.equal(await handle.getAttribute("role"), "separator");
  assert.equal(await handle.getAttribute("aria-valuenow"), "300");
  assert.equal(await stored(), 0, "nothing is remembered until the handle is used");

  // ---- drag: up grows the panel one pixel per pixel
  const hb = await settledBox(page, handle);
  const x = hb.x + hb.width / 2;
  const y = hb.y + hb.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 80, { steps: 6 });
  await page.mouse.up();
  const grown = await body();
  assert.ok(Math.abs(grown.height - 380) <= 1, `dragged 80 px up: ${grown.height}`);
  assert.equal(await stored(), 380);
  assert.equal(await handle.getAttribute("aria-valuenow"), "380");

  // ---- limits: the dock never goes below 160 px, and the arrangement keeps 160 px
  const hb2 = await settledBox(page, handle);
  await page.mouse.move(hb2.x + hb2.width / 2, hb2.y + hb2.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb2.x + hb2.width / 2, hb2.y - 900, { steps: 6 });
  await page.mouse.up();
  const tallest = await body();
  const main = await settledBox(page, page.locator(".shell-main"));
  assert.ok(main.height >= 158, `the arrangement keeps room: ${main.height}`);
  assert.equal(Number(await handle.getAttribute("aria-valuenow")), Number(await handle.getAttribute("aria-valuemax")));
  const hb3 = await settledBox(page, handle);
  await page.mouse.move(hb3.x + hb3.width / 2, hb3.y + hb3.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb3.x + hb3.width / 2, hb3.y + 1200, { steps: 6 });
  await page.mouse.up();
  assert.equal(Math.round((await body()).height), 160, "the dock stops at its minimum");

  // ---- keys: arrows move 24 px, End = tallest, Home = the tab's own height
  await handle.focus();
  await page.keyboard.press("ArrowUp");
  assert.equal(await stored(), 184);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await stored(), 160, "ArrowDown stops at the minimum");
  await page.keyboard.press("End");
  assert.equal(Math.round((await body()).height), Math.round(tallest.height));
  await page.keyboard.press("Home");
  assert.equal(await stored(), 0);
  assert.equal(Math.round((await body()).height), 300);
  await page.keyboard.press("ArrowUp");
  assert.equal(await stored(), 324);

  // ---- the height is one setting for every tab, and survives a reload
  await page.locator('[data-dock-tab="piano"]').click();
  assert.equal(Math.round((await body()).height), 324);
  await reloadStudio(page);
  await page.locator('[data-dock-tab="pads"]').click();
  assert.equal(Math.round((await body()).height), 324, "remembered across a reload");
  await page.locator('[data-role="dock-resize"]').dblclick(); // a double click gives the tab its own height back
  assert.equal(Math.round((await body()).height), 440);
  assert.equal(await stored(), 0);
  await page.locator('[data-dock-tab="pads"]').click(); // close

  // ---- status line: starts idle, follows the newest message
  const line = page.locator('[data-role="status-line"]');
  await page.waitForFunction(() => document.querySelector('[data-role="status-line"]'));
  assert.equal(await line.innerText(), L.ready);
  const button = page.locator('[data-role="activity-open"]');
  assert.equal((await button.innerText()).replace(/\d+$/, "").trim(), L.activity);

  // ---- activity log: toasts still show, and are listed
  await page.evaluate(async () => {
    const { toast } = await import("/src/io/toast.ts");
    toast("first note", "info", 4000);
    toast("second note", "ok", 4000);
    toast("something odd", "warn", 4000);
    toast("it broke", "error", 4000);
  });
  assert.equal(await page.locator(".toast-host .toast").count(), 4, "toasts still appear");
  assert.deepEqual(
    await page.evaluate(() =>
      [...document.querySelectorAll(".toast-host .toast")].map((el) => {
        for (const a of el.getAnimations()) a.finish();
        return getComputedStyle(el).opacity;
      }),
    ),
    ["1", "1", "1", "1"],
    "and can be seen",
  );
  assert.equal(await line.innerText(), "it broke");
  assert.equal(await line.getAttribute("data-kind"), "error");
  assert.equal(await page.locator('[data-role="activity-badge"]').innerText(), "2", "a warning and an error are unread");
  await button.click();
  const panel = page.locator('[data-role="activity-panel"]');
  await panel.waitFor();
  assert.equal(await button.getAttribute("aria-expanded"), "true");
  const rows = await panel.locator(".act-row").allInnerTexts();
  assert.equal(rows.length, 4);
  assert.match(rows[0], /\d\d:\d\d:\d\d/, "each row carries its time");
  assert.ok(rows[0].includes("it broke") && rows[0].includes(L.error), rows[0]);
  assert.ok(rows[1].includes("something odd") && rows[1].includes(L.warn), rows[1]);
  assert.ok(rows[3].includes("first note"), "newest first");
  assert.equal(await page.locator('[data-role="activity-badge"]').isVisible(), false, "opening the log reads it");
  const pb = await panel.boundingBox();
  const bb = await button.boundingBox();
  assert.ok(pb.y + pb.height <= bb.y, "the panel opens above the button");
  // a duplicate line within a second is dropped; a later new line joins the open list
  await page.evaluate(async () => {
    const { toast } = await import("/src/io/toast.ts");
    toast("it broke", "error", 1000);
    toast("a fifth line", "info", 1000);
  });
  assert.equal(await panel.locator(".act-row").count(), 5);
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(await button.getAttribute("aria-expanded"), "false");
  // clear -> empty state that says what to do
  await button.click();
  await panel.locator('[data-role="activity-clear"]').click();
  assert.equal(await panel.locator(".act-row").count(), 0);
  assert.ok((await panel.locator(".act-empty").innerText()).length > 20, "the empty log says what to try");
  await page.locator("body").click({ position: { x: 5, y: 5 } }); // an outside click closes it
  await panel.waitFor({ state: "detached" });

  // a workspace warning joins the log from `cells.warningEntries`: its code is kept, an "error" severity is listed as an error, and its own time is used
  const entry = await page.evaluate(async () => {
    const p = window.app.project;
    p.edit(
      "ghost plug-in",
      () => p.addDevice(p.tracks[0].id, { kind: "webclap", pluginId: "x.y", name: "Ghost", vendor: "v", version: "1", bundleUrl: "" }),
      { author: "smoke" },
    );
    await window.app.ws.flush().catch(() => undefined);
    return window.app.ws.cells.warningEntries.value[0];
  });
  assert.equal(entry.code, "device.no-bundle");
  await button.click();
  const row = panel.locator('.act-row[data-code="device.no-bundle"]');
  await row.waitFor();
  assert.equal(await row.getAttribute("data-kind"), "error");
  assert.ok((await row.innerText()).includes(L.error) && (await row.innerText()).includes("Ghost"), await row.innerText());
  assert.equal(await line.getAttribute("data-kind"), "error");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  console.log(`dock (${lang}): resize drag / keys / limits / reload and the activity log passed`);
});
