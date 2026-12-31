// While the song plays, a knob of an automated effect parameter shows the lane's value, also where the parameter's ID differs from the processor's name (Filter Q, EQ bands).
// An edit during playback (key, drag, MIDI CC) starts from the saved value and is one Undo step. Stopping shows the saved value again.
import { assert, run } from "./lib.mjs";

await run("knob-follow", async ({ newStudio }) => {
  const page = await newStudio({ fakeMidi: true });
  await page.evaluate(async () => {
    const p = window.app.project;
    p.edit("effects", () =>
      p.setTrackEffects("pad", [
        { id: "flt", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 4000, q: 1 },
        { id: "eq", type: "eq", enabled: true, wet: 1, bands: [{ type: "peaking", frequency: 1000, gain: 0, q: 1 }] },
      ]),
    );
    await window.app.ws.flush();
    window.app.ui.selectedTrackId.value = "pad";
  });
  await page.locator('[data-dock-tab="devices"]').click();
  const targets = await page.evaluate(() => {
    const p = window.app.project;
    const out = [
      { slot: "flt", parameter: "q" },
      { slot: "eq", parameter: "band0.gain" },
    ];
    p.edit("lanes", () => {
      for (const { slot, parameter } of out)
        p.setParameterAutomation(`pad:${slot}`, parameter, [
          { time: 0, value: 2, shape: "linear" },
          { time: 20, value: 10, shape: "linear" },
        ]);
    });
    return out;
  });
  const shown = ({ slot, parameter }) =>
    page.locator(`.dv-knob[data-slot="${slot}"][data-param="${parameter}"] .ar-parameter-value`).innerText().then(parseFloat);
  const before = await Promise.all(targets.map(shown));
  await page.evaluate(async () => {
    window.app.ws.seek(0);
    await window.app.ws.play();
  });
  await page.waitForFunction(() => window.app.ws.position > 6, null, { timeout: 30_000 });
  const first = await Promise.all(targets.map(shown));
  await page.waitForFunction(() => window.app.ws.position > 12, null, { timeout: 30_000 });
  const later = await Promise.all(targets.map(shown));

  const savedQ = () => page.evaluate(() => window.app.project.tracks.find((t) => t.id === "pad").effects.find((e) => e.id === "flt").q);
  const undoTo1 = async (name) => {
    await page.evaluate(() => window.app.project.undo());
    assert.equal(await savedQ(), 1, `one Undo restores the value from before the ${name}`);
  };
  const knob = page.locator('.dv-knob[data-slot="flt"][data-param="q"] .ar-parameter-input');
  await knob.press("ArrowUp");
  const key = await savedQ();
  assert.ok(key > 1 && key < 1.5, `a key press starts from the saved value: ${key}`);
  await undoTo1("key press");
  await knob.focus();
  await page.keyboard.down("ArrowUp");
  await page.keyboard.press("Tab");
  await page.keyboard.up("ArrowUp");
  await page.waitForTimeout(100);
  assert.ok((await shown(targets[0])) > 4, "the knob follows the lane again when focus leaves before the key is released");
  await undoTo1("key press that lost focus");
  const box = await knob.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.keyboard.down("Shift");
  await page.mouse.move(x, y - 2);
  await page.keyboard.up("Shift");
  await page.mouse.move(x, y - 3);
  await page.waitForTimeout(200);
  const [drag, whileDragging] = [await savedQ(), await shown(targets[0])];
  await page.mouse.up();
  assert.ok(drag > 1 && drag < 2, `a drag starts from the saved value: ${drag}`);
  assert.ok(Math.abs(whileDragging - drag) < 0.01, `the knob shows the edited value during the drag: ${whileDragging}`);
  await undoTo1("drag");
  await page.evaluate(() => window.__fakeMidi.plug("input", "in", "Fake Knobs"));
  await knob.click({ button: "right" });
  await page.getByText("MIDI Learn", { exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".midi-learning"));
  await page.evaluate(() => window.__fakeMidi.send("in", [0xb0, 12, 80]));
  await page.waitForFunction(() => document.querySelector(".midi-bound"));
  // Pickup, the default, takes over once the hardware has crossed the control's value.
  await page.evaluate(() => [0, 80].forEach((value) => window.__fakeMidi.send("in", [0xb0, 12, value])));
  const cc = await savedQ();
  await page.waitForTimeout(700);
  assert.ok(cc > 1, `the CC moves the saved value: ${cc}`);
  assert.equal(await savedQ(), cc, "the CC's value stays after the gesture ends");
  await undoTo1("CC");
  assert.ok((await shown(targets[0])) > 4, "the knob follows the lane again after the edits");
  await page.evaluate(() => window.app.ws.pause());
  await page.waitForTimeout(400);
  const after = await Promise.all(targets.map(shown));
  targets.forEach(({ parameter }, i) => {
    assert.ok(first[i] > 3.5, `${parameter} follows its lane: ${first[i]}`);
    assert.ok(later[i] > first[i] + 0.5, `${parameter} keeps moving: ${first[i]} -> ${later[i]}`);
    assert.equal(after[i], before[i], `${parameter} shows the saved value when stopped`);
  });
  console.log("knobs", JSON.stringify({ before, first, later, after, key, drag, cc }));
});
