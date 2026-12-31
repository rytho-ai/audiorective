// While the song plays, a knob of an automated effect parameter shows the lane's value, also where the parameter's ID differs from the processor's name (Filter Q, EQ bands).
// Stopping shows the saved value again.
import { assert, run } from "./lib.mjs";

await run("knob-follow", async ({ newStudio }) => {
  const page = await newStudio();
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
  await page.waitForTimeout(3000);
  const later = await Promise.all(targets.map(shown));
  await page.evaluate(() => window.app.ws.pause());
  await page.waitForTimeout(400);
  const after = await Promise.all(targets.map(shown));
  targets.forEach(({ parameter }, i) => {
    assert.ok(first[i] > 3.5, `${parameter} follows its lane: ${first[i]}`);
    assert.ok(later[i] > first[i] + 0.5, `${parameter} keeps moving: ${first[i]} -> ${later[i]}`);
    assert.equal(after[i], before[i], `${parameter} shows the saved value when stopped`);
  });
  console.log("knobs", JSON.stringify({ before, first, later, after }));
});
