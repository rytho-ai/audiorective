// (a) boot + demo plays: the studio starts on the demo song, plays, and the master level rises above silence.
import { assert, playAndMeasure, run } from "./lib.mjs";

await run("boot", async ({ newStudio }) => {
  const page = await newStudio();
  const info = await page.evaluate(() => ({
    tracks: window.app.project.tracks.length,
    title: window.app.project.title,
    ready: window.app.ws.transport.state.value,
  }));
  assert.ok(info.tracks >= 4, `demo song should have several tracks, got ${info.tracks}`);
  assert.ok((await page.locator(".arr-clip").count()) > 0, "arrangement shows clips");
  await page.waitForFunction(() => window.app.ctx.state === "running" || window.app.ctx.state === "suspended");
  const peak = await playAndMeasure(page, 3000);
  console.log(`master peak while playing: ${peak.toFixed(1)} dBFS (${info.tracks} tracks, "${info.title}")`);
  assert.ok(peak > -50, `master stayed silent (peak ${peak} dBFS)`);
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "stopped");
});
