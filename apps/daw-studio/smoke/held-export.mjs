// A mix export keeps a note that is held for the whole song: every second of the file sounds, from the first to the last.
import { readFile } from "node:fs/promises";
import { assert, fileMenu, newEmptySong, run, wavPeak } from "./lib.mjs";

await run("held-export", async ({ newStudio }) => {
  const page = await newStudio();
  await newEmptySong(page);
  await page.locator('[data-role="add-midi"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 1);
  await page.locator('[data-dock-tab="devices"]').click();
  await page.locator('[data-role="patch-add-instrument"]').click();
  await page.evaluate(async () => {
    const p = window.app.project;
    p.edit(
      "held note",
      () => p.addMidiClip(p.tracks[0].id, { notes: [{ pitch: 60, velocity: 0.9, start: 0, duration: 40 }], duration: 40 }, 0, { name: "Held" }),
      { author: window.app.author },
    );
    await window.app.ws.flush();
  });
  const live = await page.evaluate(async () => {
    const { renderMixRange } = window.__smoke.runtime;
    const r = await renderMixRange(window.app.ws, { expectedVersion: window.app.project.cells.version.value, range: { startBeat: 0, endBeat: 40 } });
    return { frames: r.audio.channels[0].length, lufs: r.loudnessLUFS };
  });

  await fileMenu(page, "export.open");
  await page.locator('.modal [data-mode="mix"]').click();
  const download = page.waitForEvent("download");
  await page.locator('[data-role="export-go"]').click();
  const wav = await readFile(await (await download).path());
  const shown = await page.locator('[data-role="export-result"]').innerText();

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const rate = view.getUint32(24, true);
  const second = rate * view.getUint16(32, true);
  const peaks = [];
  for (let s = 0; (s + 1) * rate <= live.frames; s++) {
    const part = wav.subarray(44 + s * second, 44 + (s + 1) * second);
    peaks.push(wavPeak(new Uint8Array(Buffer.concat([wav.subarray(0, 44), part]))));
  }
  assert.ok(peaks.length >= 15, `the song is long enough to need a seam: ${peaks.length} s`);
  assert.ok(Math.min(...peaks) > peaks[2] / 4, `the held note sounds in every second: ${peaks.map((p) => p.toFixed(3))}`);
  assert.ok(shown.includes("LUFS"), shown);
  console.log(`held note: peak per second ${peaks.map((p) => p.toFixed(2)).join(" ")}, ${live.lufs?.toFixed(1)} LUFS`);
});
