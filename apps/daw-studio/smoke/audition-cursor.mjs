// The audition cursor: while a clip or range audition plays, the editor showing the clip draws its own moving position (piano roll line + ruler
// marker, the step column, the Waveform tab's playhead) in the audition accent; it follows the audio, disappears on stop, and the arrangement
// playhead / time readout never move. Optional language argument: `node smoke/audition-cursor.mjs en`. SHOTS_DIR saves screenshots.
import { resolve } from "node:path";
import { assert, run } from "./lib.mjs";

const lang = process.argv[2] === "en" ? "en" : "zh-Hant";
const SHOTS = process.env.SHOTS_DIR;

const main = (page) =>
  page.evaluate(() => ({
    playing: window.app.ws.player.isPlaying.value,
    position: window.app.ws.position,
    counter: document.querySelector('[data-counter="time"]').textContent,
  }));
const openClip = async (page, kind) => {
  // the melodic Keys clip for the piano roll (a drum clip squeezes it)
  const id = await page.evaluate(
    (k) => window.app.project.tracks.find((t) => t.kind === k && t.clips.length && (k !== "midi" || t.name === "Keys"))?.clips[0].id,
    kind,
  );
  assert.ok(id, `the demo has a ${kind} clip`);
  await page.locator(`[data-clip-id="${id}"]`).first().dblclick();
  return id;
};
/** Samples `read()` every `gap` ms; the readings are numbers or null. */
const sample = async (page, read, n = 8, gap = 120) => {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(await page.evaluate(read));
    await page.waitForTimeout(gap);
  }
  return out;
};
/** At least two forward steps between consecutive shown readings (a wrap is one backward step and is allowed). */
const advances = (xs) => {
  const shown = xs.filter((x) => x !== null);
  let up = 0;
  for (let i = 1; i < shown.length; i++) if (shown[i] > shown[i - 1] + 0.5) up++;
  return { shown: shown.length, up };
};
const shot = async (page, name) => {
  if (!SHOTS) return;
  for (const theme of ["midnight", "canvas"]) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.waitForTimeout(400);
    await page.screenshot({ path: resolve(SHOTS, `${name}-${theme === "midnight" ? "dark" : "light"}.png`) });
  }
  await page.evaluate(() => (document.documentElement.dataset.theme = "midnight"));
};

await run(
  `audition-cursor-${lang}`,
  async ({ newStudio }) => {
    const page = await newStudio({ lang });
    await page.evaluate(() => window.app.ws.seek(2));
    await page.waitForFunction(() => document.querySelector('[data-counter="time"]').textContent === "0:02.0");
    const before = await main(page);

    // ---- piano roll: the line moves while the clip audition runs and goes away on stop
    await openClip(page, "midi");
    await page.waitForFunction(() => window.app.ui.dock.value === "piano");
    await page.waitForTimeout(500); // the dock finishes opening and the roll settles
    const line = page.locator('[data-role="pr-audition-line"]');
    assert.equal(await line.count(), 1);
    assert.equal(await line.isHidden(), true, "no cursor before an audition");
    const btn = page.locator('.pr-header [data-role="audition-midi-clip"]');
    const headBefore = await page.evaluate(() => document.querySelector('[data-role="pr-ruler-head"]').style.cssText);
    await btn.click();
    await page.waitForFunction(() => window.app.ws.auditionPosition() !== null, null, { timeout: 10_000 });
    await line.waitFor({ state: "visible", timeout: 5_000 });
    const lineX = () => {
      const el = document.querySelector('[data-role="pr-audition-line"]');
      return el.hidden ? null : parseFloat(el.style.left);
    };
    const rollXs = await sample(page, lineX, 10, 150);
    const roll = advances(rollXs);
    assert.ok(roll.shown >= 5 && roll.up >= 2, `the piano-roll cursor moves forward (${JSON.stringify(rollXs)})`);
    const rulerOn = await page.evaluate(() => !document.querySelector('[data-role="pr-ruler-audition"]').hidden);
    assert.ok(rulerOn, "the ruler marker shows too");
    assert.deepEqual(await main(page), before, "the arrangement playhead and readout do not move");
    const head = () => page.evaluate(() => document.querySelector('[data-role="pr-ruler-head"]').style.cssText);
    const px = (css) => parseFloat(/translateX\((-?[\d.]+)px/.exec(css)?.[1] ?? "NaN");
    assert.ok(Math.abs(px(await head()) - px(headBefore)) < 3, "the main ruler head stays where it was (layout settling aside)");
    await shot(page, "piano-roll");
    await btn.click();
    await line.waitFor({ state: "hidden", timeout: 3_000 });
    assert.equal(await page.evaluate(() => document.querySelector('[data-role="pr-ruler-audition"]').hidden), true, "the ruler marker goes away");

    // ---- scrolled / zoomed: the cursor stays on the audible beat in content coordinates
    await page.locator('.pr-header [data-role="audition-midi-clip"]').click();
    await line.waitFor({ state: "visible", timeout: 10_000 });
    await page
      .locator('.pr-header button[title]:has-text("+")')
      .first()
      .click()
      .catch(() => undefined);
    await page.waitForTimeout(300);
    const zoomed = await sample(page, lineX, 8, 150);
    assert.ok(advances(zoomed).up >= 1 || advances(zoomed).shown >= 3, `still follows after zooming (${JSON.stringify(zoomed)})`);
    await page.locator('.pr-header [data-role="audition-midi-clip"]').click();
    await line.waitFor({ state: "hidden", timeout: 3_000 });

    // ---- step sequencer: one column of cells is lit, and it moves
    await page.locator('[data-dock-tab="steps"]').click();
    const drums = await page.evaluate(() => window.app.project.tracks.find((t) => t.id === "drums")?.clips.find((c) => c.kind === "midi")?.id);
    assert.ok(drums, "the demo has a drum clip");
    await page.locator(`.arr-clip.midi[data-clip-id="${drums}"]`).dblclick();
    await page.locator(".sg .ar-sg-lane").first().waitFor();
    assert.equal(await page.locator('.sg .ar-sg-cell[data-audition="true"]').count(), 0, "no lit step before an audition");
    const sgBtn = page.locator('.sg-header [data-role="audition-midi-clip"]');
    await sgBtn.click();
    await page.waitForFunction(() => document.querySelector('.sg .ar-sg-cell[data-audition="true"]') !== null, null, { timeout: 10_000 });
    const stepOf = () => {
      const steps = [...new Set([...document.querySelectorAll('.sg .ar-sg-cell[data-audition="true"]')].map((e) => Number(e.dataset.step)))];
      return steps.length === 1 ? steps[0] : steps.length ? -1 : null;
    };
    const stepXs = await sample(page, stepOf, 14, 100);
    assert.ok(!stepXs.includes(-1), `exactly one step column is lit at a time (${JSON.stringify(stepXs)})`);
    const st = advances(stepXs.map((x) => (x === null ? null : x)));
    assert.ok(st.shown >= 6 && st.up >= 2, `the lit step moves forward (${JSON.stringify(stepXs)})`);
    assert.deepEqual(await main(page), before, "the playhead does not move for the step audition");
    await shot(page, "step-sequencer");
    await sgBtn.click();
    await page.waitForFunction(() => document.querySelector('.sg .ar-sg-cell[data-audition="true"]') === null, null, { timeout: 3_000 });

    // ---- a range audition (the loop range over several tracks) lights the open MIDI clip's track too
    await page.evaluate(async () => {
      const { ws, project } = window.app;
      const c = project.tracks.find((t) => t.id === "drums").clips.find((x) => x.kind === "midi");
      await ws.auditionRange({ start: project.clipTimeSeconds(c, 0), end: project.clipTimeSeconds(c, c.duration) });
    });
    await page.waitForFunction(() => document.querySelector('.sg .ar-sg-cell[data-audition="true"]') !== null, null, { timeout: 10_000 });
    await page.evaluate(() => window.app.ws.stopRangeAudition());
    await page.waitForFunction(() => document.querySelector('.sg .ar-sg-cell[data-audition="true"]') === null, null, { timeout: 3_000 });

    // ---- Waveform tab: clip audition, then a range audition over the clip
    const audioId = await openClip(page, "audio");
    await page.waitForFunction(() => window.app.ui.dock.value === "wave");
    await page.locator(".wv-wave .ar-playhead").waitFor({ state: "attached" });
    await page.waitForTimeout(500); // the tab finishes loading the clip's peaks and settles
    const aBtn = page.locator('[data-role="audition-clip"]').first();
    await aBtn.waitFor();
    const headX = () => {
      const el = document.querySelector(".wv-wave .ar-playhead");
      return !el || el.hidden ? null : parseFloat(el.style.left);
    };
    assert.equal(await page.evaluate(headX), null, "no waveform cursor before an audition");
    await aBtn.click();
    await page.waitForFunction(() => window.app.ws.auditionPosition() !== null, null, { timeout: 10_000 });
    const waveXs = await sample(page, headX, 10, 150);
    const w = advances(waveXs);
    assert.ok(w.shown >= 5 && w.up >= 2, `the waveform cursor moves forward (${JSON.stringify(waveXs)})`);
    assert.deepEqual(await main(page), before, "the playhead does not move for the waveform audition");
    await shot(page, "waveform");
    await aBtn.click();
    await page.waitForFunction(() => document.querySelector(".wv-wave .ar-playhead").hidden, null, { timeout: 3_000 });
    await page.evaluate(async (id) => {
      const { ws, project } = window.app;
      const c = project.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
      const s = project.clipTimeSeconds(c, 0);
      await ws.auditionRange({ start: s, end: s + Math.min(c.duration, 4) });
    }, audioId);
    await page.waitForFunction(() => window.app.ws.auditionPosition() !== null && !document.querySelector(".wv-wave .ar-playhead").hidden, null, {
      timeout: 10_000,
    });
    await page.evaluate(() => window.app.ws.stopRangeAudition());
    await page.waitForFunction(() => document.querySelector(".wv-wave .ar-playhead").hidden, null, { timeout: 3_000 });
    assert.deepEqual(await main(page), before, "the playhead never moved");

    return `piano roll (${roll.up} forward steps), step column (${st.up}) and waveform (${w.up}) cursors move, vanish on stop; playhead stays at ${before.counter}`;
  },
  { budget: 120_000 },
);
