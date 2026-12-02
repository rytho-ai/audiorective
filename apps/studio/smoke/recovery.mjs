// (c) Recovery: complete an audio take, crash the renderer with Page.crash, then reopen the checkpoint through 復原錄音.
import { assert, newEmptySong, run, waitToast } from "./lib.mjs";

const readTake = (page) =>
  page.evaluate(async () => {
    const track = window.app.project.tracks[0];
    const clip = track.clips[0];
    const [samples] = await clip.media.readFrames(clip.startFrame, 256);
    return { track: track.id, clip: clip.id, position: clip.time, frames: clip.frameCount, samples: [...samples] };
  });

await run("recovery", async ({ newStudio }) => {
  const page = await newStudio();
  const context = page.context();
  await newEmptySong(page);
  await page.locator('[data-role="add-audio"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 1);
  await page.evaluate(() => window.app.ws.seek(0.5)); // the take starts at the next bar line at or after the playhead
  await page.locator('[data-role="record"]').click();
  await page.waitForFunction(
    () => /錄音中 0\.[5-9]|錄音中 [1-9]/.test(document.querySelector('[data-role="record-status"]')?.textContent ?? ""),
    null,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(700);
  await page.locator('[data-role="record"]').click();
  await waitToast(page, /已建立復原點/);
  const before = await readTake(page);
  assert.ok(before.frames > 16_384, `take too short: ${before.frames}`);

  // the autosave would restore the take by itself; drop it so only the checkpoint can bring the take back
  await page.waitForFunction(() => /已自動儲存/.test(document.querySelector('[data-role="autosave-status"]')?.textContent ?? ""), null, {
    timeout: 20_000,
  });
  await page.evaluate(
    () =>
      new Promise((ok, fail) => {
        const req = indexedDB.deleteDatabase("studio-autosave");
        req.onsuccess = () => ok();
        req.onerror = () => fail(req.error);
        req.onblocked = () => ok();
      }),
  );

  const session = await context.newCDPSession(page);
  const crashed = page.waitForEvent("crash");
  void session.send("Page.crash").catch(() => undefined);
  await crashed;

  const reopened = await newStudio({ context });
  assert.notEqual(await reopened.evaluate(() => window.app.project.tracks[0]?.name), "音訊 1", "the reopened page starts on the demo, not the take");
  await reopened.locator('[data-role="record-settings"]').click();
  await reopened.locator('[data-role="recover-take"]').click();
  await reopened.locator('[data-role="checkpoint"]').first().waitFor();
  assert.equal(await reopened.locator('[data-role="checkpoint"]').count(), 1, "one checkpoint is listed");
  await reopened.locator('[data-role="cp-open"]').click();
  await waitToast(reopened, /已開啟 .*（復原）/, 60_000);
  const after = await readTake(reopened);
  assert.deepEqual(after, before, "the recovered take equals the recorded one (clip, position, frames, first samples)");
  console.log(`Recovered ${before.frames} frames at ${before.position}s on ${before.track} after a renderer crash`);
});
