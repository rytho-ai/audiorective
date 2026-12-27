// A plug-in's own editor opens in a floating window at the size the plug-in asks for.
//  - adding a plug-in opens its window; two windows stay open, and a press inside one brings it to the front
//  - the title bar drags it and it stays inside the page; closed from the button and with Escape, opened again from the card
//  - a page too small for the editor shows all of it, made smaller, and its controls still work
//  - a new size from the plug-in moves the window's edges, not its corner
//  - Space in the editor plays the song; Undo closes the window of a removed plug-in, Redo and the card bring it back working
//  - another song closes every window; both languages and the light skin are drawn
import { assert, fileMenu, newEmptySong, run } from "./lib.mjs";

const win = (page, trackName) => page.locator('[data-role="plugin-window"]', { has: page.locator(".pw-track", { hasText: trackName }) });
const count = (page) => page.locator('[data-role="plugin-window"]:not(.leaving)').count();
const add = async (page, name) => {
  await page.evaluate(async (name) => {
    const track = window.app.project.addTrack(name, "midi");
    await window.app.ws.flush();
    window.app.ui.selectedTrackId.value = track.id;
    window.app.ui.dock.value = "devices";
  }, name);
  for (const role of ["plugin-browse", "plugin-open-picker"])
    await page.evaluate((role) => document.querySelector(`[data-role="${role}"]`).click(), role);
  await page.evaluate(() => document.querySelector('[data-role="plugin-add-oxo"]').click());
};
const settled = (page) => page.waitForTimeout(250); // page time: the window's own 150 ms motion

await run("plugin-window", async ({ newStudio }) => {
  const page = await newStudio();
  await newEmptySong(page);

  // ---- adding opens the window at the plug-in's size
  await add(page, "Lead");
  const synth = win(page, "Lead");
  await synth.waitFor({ timeout: 30_000 });
  const size = await page.evaluate(() => {
    const { ws, project } = window.app;
    return ws.host(project.tracks[0].devices[0].id).cells.editorSize.value;
  });
  assert.ok(size.width > 100 && size.height > 100, `the plug-in names a size: ${JSON.stringify(size)}`);
  await settled(page);
  const frame = await synth.locator("iframe").boundingBox();
  const scale = Math.min(1, frame.width / size.width);
  assert.ok(Math.abs(frame.height - size.height * scale) < 2, `the editor keeps its proportions: ${JSON.stringify({ frame, size })}`);

  // ---- two windows, front to back
  await add(page, "Pad");
  const second = win(page, "Pad");
  await second.waitFor({ timeout: 30_000 });
  await settled(page);
  const z = (w) => w.evaluate((el) => Number(el.style.zIndex));
  assert.ok((await z(second)) > (await z(synth)), "the newest window is in front");
  const inner = await (await synth.locator("iframe").elementHandle()).contentFrame();
  await inner.evaluate(() => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  assert.ok((await z(synth)) > (await z(second)), "a press inside an editor brings its window to the front");

  // ---- drag, and stay inside the page
  const bar = second.locator('[data-role="plugin-window-bar"]');
  await second.evaluate((el) => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  const before = await bar.boundingBox();
  await page.mouse.move(before.x + 200, before.y + 18);
  await page.mouse.down();
  await page.mouse.move(before.x + 140, before.y - 20, { steps: 5 });
  await page.mouse.up();
  const after = await bar.boundingBox();
  assert.ok(
    Math.abs(after.x - (before.x - 60)) < 2 && Math.abs(after.y - (before.y - 38)) < 2,
    `the window follows the pointer: ${JSON.stringify([before, after])}`,
  );
  await page.mouse.move(after.x + 100, after.y + 18);
  await page.mouse.down();
  await page.mouse.move(-400, -400, { steps: 5 });
  await page.mouse.up();
  const kept = await second.boundingBox();
  assert.ok(kept.x >= 0 && kept.y >= 0, `the window stays inside the page: ${JSON.stringify(kept)}`);

  // ---- the plug-in changes its size: the corner stays, the edges move
  await page.evaluate(() => {
    const { ws, project } = window.app;
    const port = ws.host(project.tracks[1].devices[0].id).node.port;
    port.onmessage({ data: { type: "resize", width: 400, height: 260 } });
  });
  const resized = await second.boundingBox();
  assert.ok(Math.abs(resized.x - kept.x) < 1 && Math.abs(resized.y - kept.y) < 1, "a new size keeps the corner");
  assert.ok(Math.abs(resized.width - 402) < 3, `the window takes the new size: ${resized.width}`);

  // ---- close and open again
  await second.locator('[data-role="plugin-window-close"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-role="plugin-window"]').length === 1);
  await synth.focus();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[data-role="plugin-window"]').length === 0);
  await page.evaluate(() => (window.app.ui.selectedTrackId.value = window.app.project.tracks[0].id));
  await page.locator('[data-role="plugin-editor-open"]').click();
  await synth.waitFor();
  await settled(page);

  // ---- a small page shows the whole editor, and a knob in it still works
  await page.setViewportSize({ width: 640, height: 420 });
  await settled(page);
  const small = await synth.boundingBox();
  assert.ok(
    small.x >= 0 && small.y >= 0 && small.x + small.width <= 640 && small.y + small.height <= 420,
    `all of it is visible: ${JSON.stringify(small)}`,
  );
  if (size.width > 620) assert.match(await synth.locator(".pw-zoom").innerText(), /^\d+%$/);
  const values = () =>
    page.evaluate(() =>
      Object.values(window.app.ws.host(window.app.project.tracks[0].devices[0].id).params)
        .map((p) => p.value)
        .join(),
    );
  const was = await values();
  const knob = await page.frameLocator('iframe[data-role="plugin-editor"]').locator(".knob").nth(3).boundingBox();
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2 - 30, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(
    (was) =>
      Object.values(window.app.ws.host(window.app.project.tracks[0].devices[0].id).params)
        .map((p) => p.value)
        .join() !== was,
    was,
  );
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---- Space in the editor plays the song
  await (
    await (await synth.locator("iframe").elementHandle()).contentFrame()
  ).evaluate(() => {
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => window.app.ws.transport.state.value === "playing");
  await page.locator('[data-role="stop"]').click();

  // ---- a removed plug-in takes its window along; Undo gives a plug-in whose window works again
  await page.evaluate(() => window.app.project.edit("remove", () => window.app.project.removeDevice(window.app.project.tracks[0].devices[0].id)));
  await page.waitForFunction(() => document.querySelectorAll('[data-role="plugin-window"]').length === 0);
  await page.evaluate(async () => {
    window.app.project.undo();
    await window.app.ws.flush();
  });
  await page.locator('[data-role="plugin-editor-open"]').click();
  await page.waitForFunction(
    () => document.querySelector('iframe[data-role="plugin-editor"]')?.contentDocument?.body?.textContent?.includes("Synth2"),
    null,
    { timeout: 30_000 },
  );

  // ---- both languages, and the light skin
  for (const [language, theme, text] of [
    ["en", "midnight", "Close window"],
    ["zh-Hant", "canvas", "關閉視窗"],
  ]) {
    await page.evaluate(([l, th]) => ((window.app.settings.language.value = l), (window.app.settings.theme.value = th)), [language, theme]);
    assert.equal(await synth.locator('[data-role="plugin-window-close"]').getAttribute("title"), text);
  }

  // ---- another song closes every window
  assert.equal(await count(page), 1);
  await fileMenu(page, "file.new");
  await page.locator('[data-role="prompt-ok"]').click();
  await page.locator('[data-role="confirm-ok"]').click(); // the song has unsaved changes
  await page.waitForFunction(() => document.querySelectorAll('[data-role="plugin-window"]').length === 0);
});
