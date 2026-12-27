// (b) Reference song from an empty project, through the real UI: a MIDI take played on a virtual Web MIDI input into the
// bundled Oxo Synth2 (WebCLAP), an audio take from Chromium's fake microphone, note edit, clip split, mixer, volume
// automation, undo / redo, save .dawproject, reopen in a fresh browser context, export mix + stems and check audio.
import { readFile } from "node:fs/promises";
import {
  assert,
  fileMenu,
  installVirtualMidi,
  midiSend,
  newEmptySong,
  openPluginPicker,
  run,
  settledBox,
  waitToast,
  wavPeak,
  zipEntries,
} from "./lib.mjs";

const SNAPSHOT = () => ({
  title: window.app.project.title,
  bpm: window.app.project.bpm,
  masterVolume: window.app.project.masterVolume,
  tracks: window.app.project.tracks.map((t) => ({
    id: t.id,
    kind: t.kind,
    name: t.name,
    clips: t.clips.length,
    volume: t.volume,
    pan: t.pan,
    automation: t.volumeAutomation,
    devices: t.devices.map((d) => d.name),
    notes: t.kind === "midi" ? t.clips.flatMap((c) => c.midi.notes.value.map(({ pitch, velocity }) => ({ pitch, velocity }))) : [],
    frames: t.kind === "audio" ? t.clips.reduce((n, c) => n + c.frameCount, 0) : 0,
  })),
});

/** Drag a number of pixels with the real mouse from the centre of an element. */
async function dragBy(page, locator, dx, dy, steps = 8) {
  const box = await settledBox(page, locator);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps });
  await page.mouse.up();
}

await run("reference", async ({ newStudio }) => {
  const page = await newStudio();
  await installVirtualMidi(page);
  await newEmptySong(page);
  assert.equal(await page.locator(".arr-row[data-track-row]").count(), 0, "empty song has no track rows");

  // ---- MIDI track with the bundled Oxo Synth2 as its instrument
  await page.locator('[data-role="add-midi"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 1);
  await page.locator('[data-dock-tab="devices"]').click();
  await openPluginPicker(page);
  await page.locator('[data-role="plugin-add-oxo"]').click();
  await page.waitForFunction(
    () => {
      const t = window.app.project.tracks[0];
      return t.devices.length === 1 && window.app.ws.host(t.devices[0].id);
    },
    null,
    { timeout: 30_000 },
  );
  await page.locator('[data-role="plugin-window-close"]').click(); // adding a plug-in opens its window over the page
  assert.equal(await page.locator('[data-role="sampler-replaced"]').count(), 0, "no sampler card note on a sampler-less track");
  await page.locator('[data-dock-tab="devices"]').click(); // close the dock again

  // ---- record one MIDI note (virtual Web MIDI input -> keyboard -> recorder)
  await page.locator('[data-role="record"]').click();
  await page.waitForFunction(
    () => /錄音中 [1-9]\d*\.\d? 秒|錄音中 0\.[5-9]/.test(document.querySelector('[data-role="record-status"]')?.textContent ?? ""),
    null,
    { timeout: 20_000 },
  );
  await midiSend(page, [0x90, 60, 115]);
  // the monitored sound is the track's own live note (workspace.playNote): the track meter moves while the key is down
  await page.waitForFunction(() => (window.app.ws.cells.levels.value.tracks[window.app.project.tracks[0].id] ?? -Infinity) > -50, null, {
    timeout: 3000,
  });
  await page.waitForTimeout(300);
  await midiSend(page, [0x80, 60, 0]);
  await page.locator('[data-role="record"]').click();
  await waitToast(page, /已錄 1 個音符/);
  assert.equal(await page.locator(".arr-clip.midi").count(), 1);
  assert.equal(await page.evaluate(() => window.app.project.tracks[0].clips[0].midi.notes.value[0].pitch), 60);

  // ---- edit the note: drag it up 4 semitones in the piano roll
  await page.locator(".arr-clip.midi").dblclick();
  await page.locator(".ar-pr-note").first().waitFor();
  const keyY = async (pitch) => {
    const b = await settledBox(page, page.locator(`.pr-key[data-pitch="${pitch}"]`));
    assert.ok(b, `no piano key ${pitch} in view`);
    return b.y + b.height / 2;
  };
  const dy = (await keyY(64)) - (await keyY(60));
  await dragBy(page, page.locator(".ar-pr-note").first(), 0, dy);
  await page.waitForFunction(() => window.app.project.tracks[0].clips[0].midi.notes.value[0].pitch === 64);
  await page.locator('[data-dock-tab="piano"]').click(); // close the dock

  // the on-screen keyboard (opened by the MIDI take) owns the letter keys; close it so S means "split"
  await page.locator('[data-role="keyboard"] button[title="收起鍵盤"]').click();

  // ---- audio track and an audio take from the fake microphone
  await page.locator('[data-role="add-audio"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 2);
  await page.locator('[data-role="record"]').click();
  await page.waitForFunction(
    () => /錄音中 0\.[5-9]|錄音中 [1-9]/.test(document.querySelector('[data-role="record-status"]')?.textContent ?? ""),
    null,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(1000);
  await page.locator('[data-role="record"]').click();
  await waitToast(page, /已錄到「音訊 1」/);
  assert.equal(await page.locator(".arr-clip.audio").count(), 1);
  const audioFrames = await page.evaluate(() => window.app.project.tracks[1].clips[0].frameCount);
  assert.ok(audioFrames > 24_000, `audio take was too short: ${audioFrames}`);

  // ---- split the audio clip at the playhead with the S key, then undo / redo
  await page.locator(".arr-clip.audio").click();
  await page.evaluate(() => {
    const c = window.app.project.tracks[1].clips[0];
    window.app.ws.seek(c.time + c.duration / 2);
  });
  await page.keyboard.press("s");
  await page.waitForFunction(() => window.app.project.tracks[1].clips.length === 2);
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks[1].clips.length === 1);
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction(() => window.app.project.tracks[1].clips.length === 2);
  assert.equal(await page.locator(".arr-clip.audio").count(), 2);

  // ---- mixer: volume fader, pan knob, master fader, all with the mouse
  await page.locator('[data-view="mixer"]').click();
  const ids = await page.evaluate(() => window.app.project.tracks.map((t) => t.id));
  const strip = (i) => page.locator(`.mx-strip[data-track-id="${ids[i]}"]`);
  const fader = strip(0).locator('[data-role="volume"] input[type="range"]');
  await fader.waitFor();
  const fbox = await fader.boundingBox();
  await page.mouse.click(fbox.x + fbox.width / 2, fbox.y + fbox.height * 0.45);
  await page.waitForFunction((id) => window.app.project.tracks.find((t) => t.id === id).volume < 0.95, ids[0]);
  const pan = strip(1).locator('[data-role="pan"] [role="slider"]');
  await dragBy(page, pan, 0, 36); // dragging down turns the knob left
  await page.waitForFunction((id) => window.app.project.tracks.find((t) => t.id === id).pan < -0.2, ids[1]);
  const masterFader = page.locator('.mx-strip.master [data-role="volume"] input[type="range"]');
  const mbox = await masterFader.boundingBox();
  await page.mouse.click(mbox.x + mbox.width / 2, mbox.y + mbox.height * 0.6);
  await page.waitForFunction(() => window.app.project.masterVolume < 0.95);
  const mixed = await page.evaluate(() => ({
    v: window.app.project.tracks[0].volume,
    p: window.app.project.tracks[1].pan,
    m: window.app.project.masterVolume,
  }));
  console.log("mixer:", JSON.stringify(mixed));
  // one Undo step per gesture: undoing the master move restores 1.0
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.masterVolume === 1);
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction(() => window.app.project.masterVolume < 0.95);

  // ---- volume automation on the audio track, drawn with the mouse
  await page.locator('[data-view="arrange"]').click();
  await page.locator(`.arr-row[data-track-row="${ids[1]}"] [data-role="automation-toggle"]`).click();
  const lane = page.locator(`.auto-lane[data-auto-lane="volume"][data-track-id="${ids[1]}"] svg.auto-svg`);
  await lane.waitFor();
  const readCurve = () => page.evaluate((id) => window.app.project.tracks.find((t) => t.id === id).volumeAutomation, ids[1]);
  assert.deepEqual(await readCurve(), []);
  const g = await settledBox(page, lane); // the lane slides open for ~240 ms; measuring mid-slide put the first press above it
  // the lane spans the whole song: draw inside its first screenful (x offsets in pixels from the lane's left edge)
  // the arrangement may be scrolled sideways (follow mode after a take): measure from the first column that is not under the sticky track header
  const head = await settledBox(page, page.locator(`.auto-head[data-lane="volume"]`).first());
  const left = Math.max(g.x, head.x + head.width);
  const draw = async (px, fy, toFy) => {
    await page.mouse.move(left + px, g.y + g.height * fy);
    await page.mouse.down();
    await page.mouse.move(left + px, g.y + g.height * toFy, { steps: 6 });
    return async () => page.mouse.up();
  };
  const upFirst = await draw(60, 0.2, 0.3); // a point a little below the top
  assert.deepEqual(await readCurve(), [], "drag preview must keep the Project unchanged");
  await upFirst();
  const upSecond = await draw(220, 0.3, 0.9); // a second point dragged down near silence
  await upSecond();
  const curve = await readCurve();
  assert.equal(curve.length, 2, `expected two automation points, got ${JSON.stringify(curve)}`);
  assert.ok(curve[1].value < curve[0].value, "second point is lower");
  await page.locator('[data-role="undo"]').click();
  assert.equal((await readCurve()).length, 1);
  await page.locator('[data-role="redo"]').click();
  assert.deepEqual(await readCurve(), curve);

  // ---- save .dawproject (download fallback), keep the snapshot
  const before = await page.evaluate(SNAPSHOT);
  assert.equal(before.tracks[0].devices[0], "Oxo Synth2");
  assert.equal(before.tracks[0].notes[0].pitch, 64);
  assert.equal(before.tracks[1].clips, 2);
  const saved = page.waitForEvent("download");
  await fileMenu(page, "file.save");
  const download = await saved;
  assert.match(download.suggestedFilename(), /\.dawproject$/);
  const projectBytes = await readFile(await download.path());
  assert.ok(zipEntries(projectBytes).has("project.xml"), "saved file is a DAWproject archive");
  await page.context().close();

  // ---- reopen in a fresh browser context (no autosave, no OPFS carried over)
  const reopened = await newStudio();
  await reopened
    .locator('[data-role="file-input"]')
    .setInputFiles({ name: "reference-song.dawproject", mimeType: "application/octet-stream", buffer: projectBytes });
  await waitToast(reopened, /已開啟 reference-song\.dawproject（2 軌）/, 60_000);
  await reopened.waitForFunction(
    () => {
      const t = window.app.project.tracks[0];
      return t?.devices[0] && window.app.ws.host(t.devices[0].id);
    },
    null,
    { timeout: 30_000 },
  );
  const after = await reopened.evaluate(SNAPSHOT);
  assert.deepEqual(after, before, "the reopened song equals the saved one");
  assert.equal(await reopened.locator('[data-role="undo"]').isDisabled(), true, "history starts empty after opening");

  // ---- export mix + stems and check for audible samples
  await fileMenu(reopened, "export.open");
  const mixDownload = reopened.waitForEvent("download", { timeout: 120_000 });
  await reopened.locator('[data-role="export-go"]').click();
  const mixPeak = wavPeak(await readFile(await (await mixDownload).path()));
  console.log(`mix peak ${mixPeak.toFixed(4)}`);
  assert.ok(mixPeak > 0.001, `silent mix export (${mixPeak})`);
  await reopened.locator('.modal [data-mode="stems"]').click();
  await reopened.locator('[data-role="export-go"]').click();
  await reopened.locator('[data-role="stems-all"]').waitFor({ timeout: 120_000 });
  const files = [];
  reopened.on("download", (d) => files.push(d));
  await reopened.locator('[data-role="stems-all"]').click();
  await reopened.waitForFunction(() => document.querySelectorAll('[data-role="stem-list"] .stem-row').length >= 3);
  const want = await reopened.locator('[data-role="stem-list"] .stem-row').count(); // mix + one per track
  const t0 = Date.now();
  while (files.length < want && Date.now() - t0 < 20_000) await reopened.waitForTimeout(200);
  assert.equal(files.length, want, `expected ${want} stem downloads, got ${files.length}`);
  const peaks = {};
  for (const f of files) peaks[f.suggestedFilename()] = wavPeak(await readFile(await f.path()));
  console.log("stem peaks:", JSON.stringify(peaks));
  const silent = Object.entries(peaks).filter(([, p]) => !(p > 0.001));
  assert.deepEqual(silent, [], "every stem and the mix contain audible samples");

  console.log(
    JSON.stringify({ result: "reference song passed", audioFrames, tracks: after.tracks.length, mixPeak, stems: Object.keys(peaks).length }, null, 2),
  );
});
