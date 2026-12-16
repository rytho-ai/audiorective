// (r) 試聽選區 with MIDI only: the demo song with its audio tracks removed, a loop range over a few bars, then the browser's 試聽選區 button.
// The range sounds through the MIDI tracks' instruments while the transport stays stopped at its position; the button stops it again.
import { assert, peakFor, run } from "./lib.mjs";

await run("range-audition", async ({ newStudio }) => {
  const page = await newStudio();
  await page.evaluate(async () => {
    const { project, ws } = window.app;
    project.edit("smoke: MIDI only", () => {
      for (const track of [...project.tracks]) if (track.kind === "audio") project.removeTrack(track.id);
    });
    await ws.seek(1);
  });
  assert.ok(
    await page.evaluate(() => !window.app.project.tracks.some((t) => t.kind === "audio") && window.app.project.tracks.some((t) => t.kind === "midi")),
    "no audio track is left, MIDI tracks are",
  );
  // 試聽選區 reads the song's saved loop range: the demo has one; the transport's loop command sets bars 17-25 when a song has none.
  if (!(await page.evaluate(() => window.app.ws.loop.cells.region.value))) await page.evaluate(() => window.app.commands.run("transport.loop"));
  await page.waitForFunction(() => window.app.ws.loop.cells.region.value !== null);
  // The button lives in the sample browser (the side panel).
  await page.locator('[data-side="browser"]').click();
  const button = page.locator('[data-role="audition-range"]');
  await button.waitFor();

  const before = await page.evaluate(() => ({ playing: window.app.ws.player.isPlaying.value, position: window.app.ws.position }));
  await button.click();
  await page.waitForFunction(() => window.app.ws.cells.auditioningRange.value !== null, null, { timeout: 10_000 });
  const peak = await peakFor(page, 1500);
  const during = await page.evaluate(() => ({
    playing: window.app.ws.player.isPlaying.value,
    position: window.app.ws.position,
    range: window.app.ws.cells.auditioningRange.value,
  }));
  assert.ok(peak > -60, `the MIDI-only range sounds (master peak ${peak} dB)`);
  assert.equal(during.playing, false, "the transport is not started");
  assert.equal(during.position, before.position, "the playhead stays where it was");
  assert.ok(during.range.trackIds.length > 0, "the audition lists the MIDI tracks");

  await button.click();
  await page.waitForFunction(() => window.app.ws.cells.auditioningRange.value === null);
  return `MIDI-only 試聽選區 sounds (peak ${peak.toFixed(1)} dB) with the transport stopped at ${before.position.toFixed(2)} s; the button stops it`;
});
