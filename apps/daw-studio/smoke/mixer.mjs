// (e) Mixer: a send knob into the Reverb return bus and an output route into the Drum Bus group, both changed with the real
// mouse, then offline renders (library renderMixRange, Keys alone) prove the send adds wet signal and the bus level
// scales the track. Undo restores each change as one step.
import { assert, renderRange, run, settledBox } from "./lib.mjs";

const track = (page, id) =>
  page.evaluate((id) => {
    const t = window.app.project.tracks.find((x) => x.id === id);
    return { out: t.routing.outputBusId, sends: t.routing.sends, volume: t.volume };
  }, id);

await run("mixer", async ({ newStudio }) => {
  const page = await newStudio();
  await page.locator('[data-view="mixer"]').click();
  const strip = (id) => page.locator(`.mx-strip[data-track-id="${id}"]`);
  await strip("keys").waitFor();
  // Drag the actual fader, then verify the gain column, skin switches and undo all agree.
  const fader = strip("keys").locator(".mx-fader");
  const original = (await track(page, "keys")).volume;
  await page.locator('[data-skin="orchid"]').click();
  const box = await settledBox(page, fader.locator("input"));
  await page.mouse.move(box.x + box.width / 2, box.y + 6 + (1 - original / 1.5) * (box.height - 12));
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 4, { steps: 8 });
  await page.mouse.up();
  const changed = (await track(page, "keys")).volume;
  assert.ok(changed > 1 && changed < 1.2);
  for (const skin of ["canvas", "slate", "midnight", "gold", "orchid"]) {
    await page.locator(`[data-skin="${skin}"]`).click();
    assert.equal((await track(page, "keys")).volume, changed);
    assert.equal(await fader.evaluate((el) => Number(el.style.getPropertyValue("--gain"))), changed / 1.5);
  }
  await page.locator('[data-role="undo"]').click();
  assert.equal((await track(page, "keys")).volume, original);
  assert.equal(await fader.evaluate((el) => Number(el.style.getPropertyValue("--gain"))), original / 1.5);
  await page.locator('[data-skin="midnight"]').click();
  const region = { startBeat: 0, endBeat: 16 }; // Keys plays bars 1-8
  const base = await renderRange(page, region, ["keys"]);
  assert.ok(base.rms > 0.001, `Keys alone must be audible (rms ${base.rms})`);

  // ---- send knob Reverb: drag the knob up with the mouse
  const before = await track(page, "keys");
  assert.equal(before.sends.find((s) => s.busId === "bus-reverb").gain, 0.2);
  const knob = strip("keys").locator('[data-send="bus-reverb"] [role="slider"]');
  const kb = await settledBox(page, knob);
  await page.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
  await page.mouse.down();
  await page.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2 - 100, { steps: 10 }); // 100 px = 0.83 of the knob range
  await page.mouse.up();
  await page.waitForFunction(
    () => window.app.project.tracks.find((t) => t.id === "keys").routing.sends.find((s) => s.busId === "bus-reverb").gain > 0.9,
  );
  const sent = await renderRange(page, region, ["keys"]);
  console.log(`keys alone: send 0.2 rms ${base.rms.toFixed(4)}, send ~1 rms ${sent.rms.toFixed(4)}`);
  assert.ok(sent.rms > base.rms * 1.02, "a bigger send adds reverb signal to the render");
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(
    () => window.app.project.tracks.find((t) => t.id === "keys").routing.sends.find((s) => s.busId === "bus-reverb").gain === 0.2,
  );
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction(
    () => window.app.project.tracks.find((t) => t.id === "keys").routing.sends.find((s) => s.busId === "bus-reverb").gain > 0.9,
  );

  // ---- bus: turn the Drum Bus group almost off, then route Keys into it; the dry signal now passes the quiet bus
  const groupFader = strip("bus-drums").locator('[data-role="volume"] input[type="range"]');
  await groupFader.scrollIntoViewIfNeeded(); // the group strip sits past the right edge of the strip row
  const gb = await settledBox(page, groupFader);
  await page.mouse.click(gb.x + gb.width / 2, gb.y + gb.height * 0.95); // bottom of the fader
  await page.waitForFunction(() => window.app.project.tracks.find((t) => t.id === "bus-drums").volume < 0.2);
  await strip("keys").locator("select.mx-out").selectOption({ label: "Drum Bus" });
  await page.waitForFunction(() => window.app.project.tracks.find((t) => t.id === "keys").routing.outputBusId === "bus-drums");
  const routed = await renderRange(page, region, ["keys"]);
  console.log(`keys into the quiet group: rms ${routed.rms.toFixed(4)} (was ${sent.rms.toFixed(4)})`);
  assert.ok(routed.rms < sent.rms * 0.6, "routing through a quiet bus lowers the render");
  await page.locator('[data-role="undo"]').click(); // the output route
  await page.waitForFunction(() => window.app.project.tracks.find((t) => t.id === "keys").routing.outputBusId === "bus-main");
  const back = await renderRange(page, region, ["keys"]);
  assert.ok(Math.abs(back.rms - sent.rms) < sent.rms * 0.05, `undo restores the render (${back.rms} vs ${sent.rms})`);
});
