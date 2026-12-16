// (s) 試聽片段 in the editors: a MIDI clip in the piano roll and an audio clip in the Waveform editor each play on their own while the
// arrangement playhead stays where it is; the button stops it, and opening another clip ends the MIDI one.
import { assert, peakFor, run } from "./lib.mjs";

const transport = (page) => page.evaluate(() => ({ playing: window.app.ws.player.isPlaying.value, position: window.app.ws.position }));
const openClip = async (page, kind) => {
  const id = await page.evaluate((k) => window.app.project.tracks.find((t) => t.kind === k && t.clips.length)?.clips[0].id, kind);
  assert.ok(id, `the demo has a ${kind} clip`);
  await page.locator(`[data-clip-id="${id}"]`).first().dblclick();
  return id;
};

await run("clip-audition", async ({ newStudio }) => {
  const page = await newStudio();
  await page.evaluate(() => window.app.ws.seek(2));
  const before = await transport(page);

  // ---- a MIDI clip in the piano roll
  await openClip(page, "midi");
  const midiButton = page.locator('[data-role="audition-midi-clip"]').first();
  await midiButton.click();
  await page.waitForFunction(() => window.app.ws.cells.auditioningRange.value !== null, null, { timeout: 10_000 });
  const midiPeak = await peakFor(page, 1500);
  const midi = await page.evaluate(() => window.app.ws.cells.auditioningRange.value);
  assert.equal(midi.trackIds.length, 1, "only the clip's track is auditioned");
  assert.ok(midiPeak > -60, `the MIDI clip sounds (peak ${midiPeak} dB)`);
  assert.deepEqual(await transport(page), before, "the playhead does not move and the transport stays stopped");
  assert.equal(await midiButton.getAttribute("aria-pressed"), "true");
  await midiButton.click();
  await page.waitForFunction(() => window.app.ws.cells.auditioningRange.value === null);

  // the step sequencer shows the same button for the open MIDI clip
  await page.locator('[data-dock-tab="steps"]').click();
  await page.locator('.sg-header [data-role="audition-midi-clip"]').waitFor();
  await page.locator('[data-dock-tab="piano"]').click();

  // opening another clip ends a running MIDI clip audition
  await midiButton.click();
  await page.waitForFunction(() => window.app.ws.cells.auditioningRange.value !== null, null, { timeout: 10_000 });
  await openClip(page, "audio");
  await page.waitForFunction(() => window.app.ws.cells.auditioningRange.value === null, null, { timeout: 5_000 });

  // ---- an audio clip in the Waveform editor
  const audioButton = page.locator('[data-role="audition-clip"]').first();
  await audioButton.waitFor();
  await audioButton.click();
  await page.waitForFunction(() => window.app.ws.cells.auditioningClip.value !== null, null, { timeout: 10_000 });
  const audioPeak = await peakFor(page, 1200);
  assert.ok(audioPeak > -60, `the audio clip sounds (peak ${audioPeak} dB)`);
  assert.deepEqual(await transport(page), before, "the playhead does not move for the audio clip either");
  await audioButton.click();
  await page.waitForFunction(() => window.app.ws.cells.auditioningClip.value === null);

  return `MIDI clip (peak ${midiPeak.toFixed(1)} dB) and audio clip (peak ${audioPeak.toFixed(1)} dB) audition with the playhead at ${before.position.toFixed(2)} s; another clip ends the MIDI one`;
});
