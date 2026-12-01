// Rhythm: the Pads tab is a MIDI track's saved sampler.
//  - a kit of pads is zones (one key each) with a choke group; assigning a sample is one Undo step; all of it is saved in the .dawproject
//  - the pattern is notes in a clip on the same track (edit + Undo), played by the transport like any clip
//  - pads sound by click / computer key / MIDI note through the live path; the closed hat cuts the open hat (live and in an offline render)
import { readFile } from "node:fs/promises";
import { assert, fileMenu, flatWav, newEmptySong, renderRange, run, sampleLibrary, waitToast } from "./lib.mjs";

const zones = (page) =>
  page.evaluate(() =>
    window.app.project.tracks[0].sampler.zones.map((z) => ({
      id: z.id,
      key: z.lowNote,
      choke: z.chokeGroup ?? null,
      frames: z.audio.channels[0].length,
    })),
  );
const notes = (page) => page.evaluate(() => window.app.project.tracks[0].clips[0].midi.notes.value.map((n) => [n.pitch, +n.start.toFixed(3)]));
const sounding = (page, id) =>
  page.waitForFunction((id) => document.querySelector(`.ar-pad-grid [data-pad-id="${id}"]`)?.dataset.sounding === "true", id, { timeout: 3000 });

await run("rhythm", async ({ newStudio }) => {
  const page = await newStudio({ fakeMidi: true });
  await newEmptySong(page);
  await page.locator('[data-role="add-midi"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 1);
  await page.evaluate(() => {
    const ctx = window.app.ctx;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    window.app.ws.output.connect(analyser);
    window.masterPeak = () => {
      const pcm = new Float32Array(256);
      analyser.getFloatTimeDomainData(pcm);
      return Math.max(...pcm.map(Math.abs));
    };
  });

  // ---- a track without a sampler offers the kit; creating it is one Undo step and the pads are zones
  await page.locator('[data-dock-tab="pads"]').click();
  await page.locator('[data-role="pads-create-kit"]').click();
  await page.waitForFunction(() => window.app.project.tracks[0].sampler?.zones.length === 4);
  assert.deepEqual(await zones(page).then((z) => z.map(({ key, choke }) => [key, choke])), [
    [36, null],
    [38, null],
    [42, "hat"],
    [46, "hat"],
  ]);
  assert.equal(await page.locator(".ar-pad-grid [data-pad-id]").count(), 4);
  assert.equal(
    await page
      .locator('[data-role="pads"]')
      .innerText()
      .then((s) => /不會寫進專案|只存在於這次作業/.test(s)),
    false,
    "no 'not saved' notice any more",
  );
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => !window.app.project.tracks[0].sampler);
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction(() => window.app.project.tracks[0].sampler?.zones.length === 4);
  await page.locator('.ar-pad-grid [data-pad-id="kick"]').waitFor();

  // ---- assigning a sample: one Undo step, the zone keeps its key and group, the audio is the sample's
  await page.locator('[data-role="pads-file"]').setInputFiles({ name: "flat.wav", mimeType: "audio/wav", buffer: flatWav(0.4, 0.5) });
  await page.waitForFunction(() => window.app.ctx && document.querySelectorAll('select[data-role="pad-sample"] option').length > 4);
  const sample = await sampleLibrary(page, (lib) => lib.state.value.rows[0].id);
  const h0 = await page.evaluate(() => window.app.project.cells.history.value);
  await page.locator('select[data-role="pad-sample"][data-pad="snare"]').selectOption(sample);
  await page.waitForFunction((h) => window.app.project.cells.history.value !== h, h0);
  const afterAssign = await zones(page);
  assert.equal(afterAssign.find((z) => z.id === "snare").frames, 24_000);
  assert.equal(afterAssign.find((z) => z.id === "snare").key, 38);
  assert.equal(afterAssign.find((z) => z.id === "kick").frames > 0 && afterAssign.find((z) => z.id === "kick").frames !== 24_000, true);
  assert.equal(await page.evaluate(() => window.app.project.cells.history.value !== null), true);

  // ---- the pattern: notes of a clip on this track
  await page.locator('[data-role="pads-create-pattern"]').click();
  await page.waitForFunction(() => window.app.project.tracks[0].clips.length === 1);
  const cell = (lane, step) => page.locator(`.pads-grid .ar-sg-cell[data-lane="${lane}"][data-step="${step}"]`);
  await cell("底鼓", 0).click();
  await cell("底鼓", 8).click();
  await cell("開放 Hi-hat", 0).click();
  await cell("閉合 Hi-hat", 1).click();
  assert.deepEqual(
    (await notes(page)).sort((a, b) => a[1] - b[1] || a[0] - b[0]),
    [
      [36, 0],
      [46, 0],
      [42, 0.25],
      [36, 2],
    ].sort((a, b) => a[1] - b[1] || a[0] - b[0]),
  );
  await page.locator('[data-role="undo"]').click(); // one Undo step per grid edit
  assert.equal((await notes(page)).length, 3);
  await page.locator('[data-role="redo"]').click();
  assert.equal((await notes(page)).length, 4);

  // ---- hits: click, computer key, MIDI note — each lights its pad and reaches the output
  await page.locator('.ar-pad-grid [data-pad-id="kick"]').click();
  await sounding(page, "kick");
  const clickPeak = await page.evaluate(async () => {
    let peak = 0;
    for (let i = 0; i < 20; i++) {
      peak = Math.max(peak, window.masterPeak());
      await new Promise((ok) => setTimeout(ok, 8));
    }
    return peak;
  });
  assert.ok(clickPeak > 0.02, `a pad hit reaches the output (${clickPeak})`);
  await page.locator('.ar-pad-grid [data-pad-id="kick"]').focus();
  await page.keyboard.press("d"); // the third pad's key (closed hat)
  await sounding(page, "closed");
  await page.evaluate(async () => {
    const { midiService } = await import("/src/midi/service.ts");
    window.__fakeMidi.plug("input", "in-pads", "Fake Pads");
    await midiService(window.app).request();
  });
  await page.waitForFunction(() => window.__fakeMidi.state.requests > 0);
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__fakeMidi.send("in-pads", [0x90, 38, 100]));
  await sounding(page, "snare");

  // ---- choke, live: a closed hit cuts a sounding open hat (it ends sooner than the open hat alone)
  const endOf = (hits) =>
    page.evaluate(async (hits) => {
      const { hitPad } = await import("/src/views/editors/rhythm.ts");
      const id = window.app.project.tracks[0].id;
      while (window.masterPeak() > 0.003) await new Promise((ok) => setTimeout(ok, 20));
      const t0 = performance.now();
      for (const [note, delay] of hits) {
        await new Promise((ok) => setTimeout(ok, delay));
        hitPad(window.app, id, note);
      }
      let last = performance.now();
      while (performance.now() - last < 120) {
        if (window.masterPeak() > 0.003) last = performance.now();
        await new Promise((ok) => setTimeout(ok, 8));
        if (performance.now() - t0 > 3000) break;
      }
      return last - t0;
    }, hits);
  const openAlone = await endOf([[46, 0]]);
  const openChoked = await endOf([
    [46, 0],
    [42, 60],
  ]);
  assert.ok(openChoked < openAlone - 60, `closed hat cuts the open one: alone ${openAlone.toFixed(0)} ms, choked ${openChoked.toFixed(0)} ms`);

  // ---- choke, rendered: a long open hat (1 beat) and a closed hat 1/4 beat later, in a clip of their own at beat 4;
  // the window is after the closed hat has ended, while the open hat's sample would still ring
  await page.evaluate(() => {
    const p = window.app.project;
    p.edit(
      "long open hat",
      () =>
        p.addMidiClip(
          p.tracks[0].id,
          {
            duration: 4,
            notes: [
              { pitch: 46, velocity: 1, start: 0, duration: 1 },
              { pitch: 42, velocity: 1, start: 0.25, duration: 0.125 },
            ],
          },
          4,
        ),
      { author: window.app.author },
    );
  });
  const tailRange = { startBeat: 4.6, endBeat: 4.75 };
  const choked = await renderRange(page, tailRange);
  const h1 = await page.evaluate(() => window.app.project.cells.history.value);
  await page.locator('select[data-role="pad-choke"][data-pad="closed"]').selectOption("");
  await page.waitForFunction((h) => window.app.project.cells.history.value !== h, h1);
  assert.equal((await zones(page)).find((z) => z.id === "closed").choke, null);
  await page.evaluate(() => window.app.ws.flush?.());
  const free = await renderRange(page, tailRange);
  assert.ok(
    free.rms > 0.002 && choked.rms < free.rms * 0.2,
    `the group silences the open hat's tail: choked rms ${choked.rms.toExponential(2)} vs free ${free.rms.toExponential(2)}`,
  );
  await page.locator('select[data-role="pad-choke"][data-pad="closed"]').selectOption("hat");
  await page.waitForFunction(() => window.app.project.tracks[0].sampler.zones.find((z) => z.id === "closed").chokeGroup === "hat");

  // ---- save, reopen in a fresh context: pads, samples, groups and pattern persist
  const saved = page.waitForEvent("download");
  await fileMenu(page, "file.save");
  const bytes = await readFile(await (await saved).path());
  await page.context().close();
  const reopened = await newStudio({ fakeMidi: true });
  await reopened.locator('[data-role="file-input"]').setInputFiles({ name: "pads.dawproject", mimeType: "application/octet-stream", buffer: bytes });
  await waitToast(reopened, /已開啟 pads\.dawproject/, 60_000);
  await reopened.waitForFunction(() => window.app.project.tracks[0]?.sampler?.zones.length === 4);
  const back = await zones(reopened);
  assert.deepEqual(
    back.map(({ id, key, choke }) => [id, key, choke]),
    [
      ["kick", 36, null],
      ["snare", 38, null],
      ["closed", 42, "hat"],
      ["open", 46, "hat"],
    ],
  );
  assert.equal(back.find((z) => z.id === "snare").frames, 24_000, "the assigned sample came back");
  assert.equal((await notes(reopened)).length, 4, "the pattern came back");
  assert.equal(await reopened.evaluate(() => window.app.project.tracks[0].clips.length), 2);
  await reopened.locator('[data-dock-tab="pads"]').click();
  await reopened.locator('.ar-pad-grid [data-pad-id="open"]').waitFor();
  assert.equal(await reopened.locator('select[data-role="pad-choke"][data-pad="open"]').inputValue(), "hat");
  const reChoked = await renderRange(reopened, tailRange);
  assert.ok(reChoked.rms < free.rms * 0.2, "the reopened song still chokes the open hat");
  console.log(
    "rhythm: pads as saved zones, assign + undo, pattern notes + undo, hits (click / key / MIDI), choke live and rendered, save + reopen passed",
    {
      clickPeak: +clickPeak.toFixed(3),
      openAlone: Math.round(openAlone),
      openChoked: Math.round(openChoked),
      tailRms: { choked: choked.rms, free: free.rms, reopened: reChoked.rms },
    },
  );
});
