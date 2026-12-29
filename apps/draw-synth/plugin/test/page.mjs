// The page in a browser: draws, turns, undoes, and checks that sound and settings follow. usage: node plugin/test/page.mjs <url> <folder for pictures>
import { chromium } from "playwright";
const [, , url, out] = process.argv;
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: 576, height: 751 } });
let bad = 0;
page.on("pageerror", (e) => (bad++, console.log("PAGE ERROR", e.message)));
await page.goto(url);
const ok = (c, m) => (c || bad++, console.log(c ? "ok    " : "FAILED", m));
const at = (x, y) => [x * 0.9, y * 0.9]; // the chassis is 640 x 834, the window nine tenths of that
const state = () =>
  page.evaluate(() => {
    const { synth, drawing } = window.drawSynth;
    return {
      ...Object.fromEntries(Object.entries(synth.params).map(([k, p]) => [k, p.value])),
      level: synth.level.value,
      notes: synth.notes.value,
      name: drawing.presetName(),
      kept: synth.saved.value,
      wave: Array.from(synth.data.wave.value.samples),
      undo: drawing.undoStack.length,
    };
  });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const drag = async (...points) => {
  await page.mouse.move(...at(...points[0]));
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...at(...p), { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(80);
};
const first = await state();
await page.waitForTimeout(200);
await page.screenshot({ path: out + "/d0.png" });
ok(first.name === "Saw" && first.undo === 0 && first.kept.drawn === null, "opens on the saw, with nothing of its own");
await page.click("[data-r=play]");
await page.waitForTimeout(500);
ok((await state()).level > 0.05, "▶ is heard");
await page.click('[data-tool="pencil"]');
await drag([320, 236], [470, 330], [480, 460], [330, 560]);
const drawn = await state();
await page.screenshot({ path: out + "/d1.png" });
ok(drawn.name === "Saw *" && !same(drawn.wave, first.wave) && drawn.kept.drawn.length === 256, "a stroke changes the wave and is kept");
await page.click('[data-act="undo"]');
const back = await state();
ok(same(back.wave, first.wave) && back.name === "Saw", "undo gives the saw back");
await page.click('[data-act="redo"]');
ok(same((await state()).wave, drawn.wave), "redo gives the drawing back");
await page.click('[data-act="pnext"]');
ok((await state()).name === "Triangle", "the next preset");
await page.click('[data-mode="harm"]');
await drag([420, 330], [450, 290]);
ok((await state()).name === "Triangle *", "a harmonic is pulled");
await drag([111, 756], [150, 756]);
await drag([530, 706], [570, 706]);
await page.click("[data-r=fmr]");
const turned = await state();
await page.waitForTimeout(100);
await page.screenshot({ path: out + "/d2.png" });
ok(
  turned.drive !== first.drive && turned.fmDepth > first.fmDepth && turned.fmRatio === 1.5,
  `faders and FM: warp ${turned.drive.toFixed(2)}, depth ${turned.fmDepth.toFixed(1)}, ratio ${turned.fmRatio}`,
);
await page.evaluate(() => window.drawSynth.synth.set({ morph: 0.5, decay: 1.16, release: 1.16, echo: 0.8, fmRatio: 2.2 }));
await page.waitForTimeout(100);
const shown = await page.evaluate(() => [window.drawSynth.shell.getState(), document.querySelector("[data-r=fmr]").textContent]);
ok(
  Math.abs(shown[0].knobs.morph - 0.5) < 1e-6 && Math.abs(shown[0].knobs.release - 1) < 1e-6 && shown[0].faders.echo === 0.8 && shown[1] === "×2.2",
  "the panel follows what others turn",
);
await page.click("[data-r=fmr]");
ok((await state()).fmRatio === 3, "the ratio goes on from in between");
await page.click("[data-r=play]");
await page.waitForTimeout(2600);
await page.mouse.move(...at(320, 185)); // the ring's top: B and C meet there, so a little to the right is C
await page.mouse.move(...at(380, 193));
await page.mouse.down();
await page.waitForTimeout(150);
await page.screenshot({ path: out + "/d3.png" });
ok(same((await state()).notes, [48]), "a key of the ring sounds");
await page.mouse.up();
await page.waitForTimeout(60);
ok((await state()).notes.length === 0, "and ends");
// a project comes in: what it kept replaces the drawing
await page.evaluate((k) => window.drawSynth.drawing.take(k), drawn.kept);
ok(
  await page.evaluate(
    (k) => window.drawSynth.drawing.presetName() === "Saw *" && window.drawSynth.drawing.drawn.every((v, i) => Math.abs(v - k.drawn[i]) < 1e-4),
    drawn.kept,
  ),
  "a project's drawing comes back",
);
await browser.close();
process.exitCode = bad ? 1 : 0;
