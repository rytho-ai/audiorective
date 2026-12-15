// (d) Session: launch scenes (quantized, queued, cancelled), play audibly, one-shot clips return to the arrangement by
// themselves, 回到編曲 returns the rest, and 擷取到編曲 lays scenes on the timeline and renders them.
import { assert, renderRange, run, waitToast } from "./lib.mjs";

const session = (page, expr) => page.evaluate((src) => new Function("session", `return (${src})`)(window.app.ws.cells.session.value), expr);
const playingCount = (page) => session(page, "session.playing.value.length");
const queuedCount = (page) => session(page, "session.queued.value.length");

await run("session", async ({ newStudio }) => {
  const page = await newStudio();
  await page.locator('[data-view="session"]').click();
  await page.locator(".slot[data-clip]").first().waitFor();
  const scenes = await page.evaluate(() => [...document.querySelectorAll(".scene-head")].map((e) => e.dataset.scene));
  assert.equal(scenes.length, 3, "the demo song has three scenes");
  const launch = (i) => page.locator(`.scene-head[data-scene="${scenes[i]}"] [data-role="scene-launch"]`).click();

  // ---- quantized launch: queued first, then playing on the bar line; the master is audible
  await page.locator('[data-quantize="1m"]').click();
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "stopped");
  await launch(0); // plays the transport, then queues the scene for the next bar
  await page.waitForFunction(() => window.app.ws.transport.state.value === "playing");
  await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length > 1, null, { timeout: 15_000 });
  assert.equal((await page.locator('.slot[data-state="playing"]').count()) > 1, true, "slots show their playing state");
  let peak = -Infinity;
  for (let i = 0; i < 12; i++) {
    peak = Math.max(peak, await page.evaluate(() => window.app.ws.cells.levels.value.master));
    await page.waitForTimeout(100);
  }
  console.log(`scene playing, master peak ${peak.toFixed(1)} dBFS, ${await playingCount(page)} clips`);
  assert.ok(peak > -50, `scene is silent (${peak} dBFS)`);

  // ---- queue another scene and withdraw it before its bar line
  let marked = false;
  for (let attempt = 0; attempt < 4 && !marked; attempt++) {
    await launch(2);
    marked = await page
      .waitForFunction(
        () => window.app.ws.cells.session.value.queued.value.length > 0 && document.querySelector('.slot[data-state="queued"]'),
        null,
        { timeout: 700 },
      )
      .then(
        () => true,
        () => false,
      );
    if (!marked) await page.waitForTimeout(600); // the launch landed on a bar line and started at once: try again
  }
  assert.ok(marked, "a scene launched mid-bar waits in the queue and its slots are marked");
  await page.locator('[data-role="cancel-queued"]').click();
  assert.equal(await queuedCount(page), 0);
  await page.waitForFunction(() => !document.querySelector('.slot[data-state="queued"]'), null, { timeout: 2000 }); // slot marks follow the launcher once per frame

  // ---- 回到編曲 returns every playing track to the arrangement
  await page.locator('[data-role="return-arrangement"]').click();
  await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length === 0, null, { timeout: 15_000 });
  await page.waitForFunction(() => !document.querySelector('.slot[data-state="playing"]'), null, { timeout: 2000 });

  // ---- one-shot: clips play once and return to the arrangement by themselves
  await page.locator('[data-play-mode="once"]').click();
  await launch(0);
  await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length > 1, null, { timeout: 15_000 });
  const loops = await session(page, "session.playing.value.map((c) => c.options.value.loop)");
  assert.ok(loops.length > 1 && loops.every((l) => l === false), `one-shot clips must not loop: ${JSON.stringify(loops)}`);
  await page.waitForFunction(
    () => window.app.ws.cells.session.value.playing.value.length === 0 && window.app.ws.cells.session.value.queued.value.length === 0,
    null,
    { timeout: 30_000 },
  );
  await page.waitForFunction(() => !document.querySelector('.slot[data-state="playing"]'), null, { timeout: 2000 }); // one-shot clips handed their tracks back
  await page.locator('[data-role="stop"]').click();
  await page.locator('[data-play-mode="loop"]').click();

  // ---- capture to arrangement: lay Intro then Verse after the end of the song, one Undo step, and render it
  const barBeats = 4;
  const from = 37; // well past the last bar of the 32-bar song, so the region holds only what the capture adds
  const region = { startBeat: (from - 1) * barBeats, endBeat: (from - 1 + 4) * barBeats }; // the first four bars of the capture
  const silent = await renderRange(page, region);
  assert.ok(silent.peak < 0.001, `the region must be empty before the capture (peak ${silent.peak})`);
  const clipsBefore = await page.evaluate(() => window.app.project.tracks.reduce((n, t) => n + t.clips.length, 0));
  await page.locator('[data-role="capture-toggle"]').click();
  await page.locator(`[data-scene-add="${scenes[0]}"]`).click();
  await page.locator(`[data-scene-add="${scenes[1]}"]`).click();
  await page.locator('[data-role="capture-start"]').fill(String(from));
  await page.locator('[data-role="capture-start"]').press("Tab");
  await page.locator('[data-role="capture-run"]').click();
  await waitToast(page, /已擷取 Intro → Verse/);
  const clipsAfter = await page.evaluate(() => window.app.project.tracks.reduce((n, t) => n + t.clips.length, 0));
  assert.ok(clipsAfter > clipsBefore, `capture added clips (${clipsBefore} -> ${clipsAfter})`);
  const rendered = await renderRange(page, region);
  console.log(
    `captured region render: peak ${rendered.peak.toFixed(3)}, rms ${rendered.rms.toFixed(4)} over ${rendered.seconds.toFixed(1)} s (${clipsAfter - clipsBefore} clips added)`,
  );
  assert.ok(rendered.peak > 0.01 && rendered.rms > 0.001, "the captured scenes render audibly");
  await page.locator('[data-role="undo"]').click();
  assert.equal(
    await page.evaluate(() => window.app.project.tracks.reduce((n, t) => n + t.clips.length, 0)),
    clipsBefore,
    "one Undo removes the whole capture",
  );
  await page.locator('[data-role="redo"]').click();
  assert.equal(await page.evaluate(() => window.app.project.tracks.reduce((n, t) => n + t.clips.length, 0)), clipsAfter);
});
