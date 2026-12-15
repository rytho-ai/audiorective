// (e) Mixer: a send knob into the Reverb return bus and an output route into the Drum bus group, both changed with the real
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

  // ---- bus: turn the Drum bus group almost off, then route Keys into it; the dry signal now passes the quiet bus
  const groupFader = strip("bus-drums").locator('[data-role="volume"] input[type="range"]');
  await groupFader.scrollIntoViewIfNeeded(); // the group strip sits past the right edge of the strip row
  const gb = await settledBox(page, groupFader);
  await page.mouse.click(gb.x + gb.width / 2, gb.y + gb.height * 0.95); // bottom of the fader
  await page.waitForFunction(() => window.app.project.tracks.find((t) => t.id === "bus-drums").volume < 0.2);
  await strip("keys").locator("select.mx-out").selectOption({ label: "Drum bus" });
  await page.waitForFunction(() => window.app.project.tracks.find((t) => t.id === "keys").routing.outputBusId === "bus-drums");
  const routed = await renderRange(page, region, ["keys"]);
  console.log(`keys into the quiet group: rms ${routed.rms.toFixed(4)} (was ${sent.rms.toFixed(4)})`);
  assert.ok(routed.rms < sent.rms * 0.6, "routing through a quiet bus lowers the render");
  await page.locator('[data-role="undo"]').click(); // the output route
  await page.waitForFunction(() => window.app.project.tracks.find((t) => t.id === "keys").routing.outputBusId === "bus-main");
  const back = await renderRange(page, region, ["keys"]);
  assert.ok(Math.abs(back.rms - sent.rms) < sent.rms * 0.05, `undo restores the render (${back.rms} vs ${sent.rms})`);
});
