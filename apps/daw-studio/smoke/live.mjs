// Live notes: every live path (pad hit, on-screen keyboard, Web MIDI) is workspace.playNote, so it sounds through the TRACK's strip.
//  - a pad hit and a keyboard note raise the track's meter (cells.levels.tracks[id])
//  - a track mute silences a live note; a lowpass insert on the track changes it
//  - choke works live (the closed hat cuts the open one)
//  - a hardware note with the keyboard open and the Pads tab open sounds once (same level as one playNote)
import { assert, newEmptySong, run } from "./lib.mjs";

/** Peak of the track's meter (dB) over `ms`, sampled each frame. */
const meterPeak = (page, ms = 500) =>
  page.evaluate(async (ms) => {
    const id = window.app.project.tracks[0].id;
    let peak = -Infinity;
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      peak = Math.max(peak, window.app.ws.cells.levels.value.tracks[id] ?? -Infinity);
      await new Promise((ok) => setTimeout(ok, 8));
    }
    return peak;
  }, ms);
/** Wait until the meter is quiet again so one measurement does not carry the last hit's tail. */
const settle = (page) =>
  page.evaluate(async () => {
    const id = window.app.project.tracks[0].id;
    const t0 = performance.now();
    while ((window.app.ws.cells.levels.value.tracks[id] ?? -Infinity) > -70 && performance.now() - t0 < 5000)
      await new Promise((ok) => setTimeout(ok, 30));
  });
const hit = async (page, note, ms = 500) => {
  await settle(page);
  const peak = meterPeak(page, ms);
  await page.evaluate(async (note) => {
    const { hitPad } = await import("/src/views/editors/rhythm.ts");
    hitPad(window.app, window.app.project.tracks[0].id, note, 1);
  }, note);
  return peak;
};

await run("live", async ({ newStudio }) => {
  const page = await newStudio({ fakeMidi: true });
  await newEmptySong(page);
  await page.locator('[data-role="add-midi"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 1);
  await page.locator('[data-dock-tab="pads"]').click();
  await page.locator('[data-role="pads-create-kit"]').click();
  await page.waitForFunction(() => window.app.project.tracks[0].sampler?.zones.length === 4);
  const kick = 36;
  const hat = 42;

  // ---- a pad hit raises the track's own meter
  const padPeak = await hit(page, kick);
  assert.ok(padPeak > -40, `a pad hit moves the track meter (${padPeak} dB)`);

  // ---- a track mute silences a live note
  await page.evaluate(() => {
    const p = window.app.project;
    p.edit("mute", () => p.setTrackMuted(p.tracks[0].id, true), { author: window.app.author });
  });
  await page.waitForTimeout(200);
  const muted = await hit(page, kick);
  assert.ok(muted < -60, `a muted track plays its live note silently (${muted} dB)`);
  await page.evaluate(() => {
    const p = window.app.project;
    p.edit("unmute", () => p.setTrackMuted(p.tracks[0].id, false), { author: window.app.author });
  });
  await page.waitForTimeout(200);

  // ---- a lowpass insert on the track changes the live note
  const dry = await hit(page, hat);
  await page.evaluate(async () => {
    const { addEffect } = await import("/src/views/devices/effects.ts");
    const p = window.app.project;
    const id = p.tracks[0].id;
    addEffect(window.app, id, "filter");
    p.edit(
      "cutoff",
      () =>
        p.setTrackEffects(
          id,
          p.tracks[0].effects.map((e) => (e.type === "filter" ? { ...e, mode: "lowpass", frequency: 120 } : e)),
        ),
      {
        author: window.app.author,
      },
    );
  });
  await page.waitForTimeout(600);
  const filtered = await hit(page, hat);
  assert.ok(filtered < dry - 6, `a lowpass insert changes the live note: dry ${dry} dB, filtered ${filtered} dB`);
  await page.evaluate(() => {
    const p = window.app.project;
    p.edit("clear", () => p.setTrackEffects(p.tracks[0].id, []), { author: window.app.author });
  });
  await page.waitForTimeout(600);

  // ---- choke, live: a closed hat cuts a sounding open hat
  const endOf = async (hits) => {
    await settle(page);
    return page.evaluate(async (hits) => {
      const { hitPad } = await import("/src/views/editors/rhythm.ts");
      const id = window.app.project.tracks[0].id;
      const level = () => window.app.ws.cells.levels.value.tracks[id] ?? -Infinity;
      const t0 = performance.now();
      for (const [note, delay] of hits) {
        await new Promise((ok) => setTimeout(ok, delay));
        hitPad(window.app, id, note);
      }
      let last = performance.now();
      while (performance.now() - last < 150 && performance.now() - t0 < 4000) {
        if (level() > -50) last = performance.now();
        await new Promise((ok) => setTimeout(ok, 8));
      }
      return last - t0;
    }, hits);
  };
  const openAlone = await endOf([[46, 0]]);
  const openChoked = await endOf([
    [46, 0],
    [42, 60],
  ]);
  assert.ok(
    openChoked < openAlone - 60,
    `the closed hat cuts the open one live: alone ${openAlone.toFixed(0)} ms, choked ${openChoked.toFixed(0)} ms`,
  );

  // ---- the on-screen keyboard: a computer key sounds on the selected track's strip
  await page.evaluate(async () => {
    const { getLiveKeyboard } = await import("/src/views/session/keyboard.ts");
    const live = await getLiveKeyboard(window.app);
    window.app.ui.selectedTrackId.value = window.app.project.tracks[0].id;
    live.show();
  });
  await page.locator('[data-role="keyboard"]').waitFor();
  await settle(page);
  const keyPeak = meterPeak(page, 600);
  await page.keyboard.down("a"); // octave 2 for a drum kit: C2 = 36, the kick
  await page.waitForTimeout(250);
  await page.keyboard.up("a");
  const keyboardPeak = await keyPeak;
  assert.ok(keyboardPeak > -40, `a keyboard note moves the track meter (${keyboardPeak} dB)`);

  // ---- no double sound: a hardware note with the keyboard AND the Pads tab listening is as loud as one playNote
  await page.evaluate(async () => {
    const { midiService } = await import("/src/midi/service.ts");
    window.__fakeMidi.plug("input", "in-live", "Fake Live");
    await midiService(window.app).request();
  });
  await page.waitForFunction(() => window.__fakeMidi.state.requests > 0);
  await page.waitForTimeout(200);
  await settle(page);
  const single = await (async () => {
    const peak = meterPeak(page, 500);
    await page.evaluate(() => window.app.ws.playNote(window.app.project.tracks[0].id, { pitch: 36, velocity: 100 / 127 }));
    return peak;
  })();
  await settle(page);
  const viaMidi = await (async () => {
    const peak = meterPeak(page, 500);
    await page.evaluate(() => window.__fakeMidi.send("in-live", [0x90, 36, 100]));
    return peak;
  })();
  assert.ok(Math.abs(viaMidi - single) < 1.5, `a hardware note sounds once: one playNote ${single} dB, via MIDI ${viaMidi} dB`);
  console.log({ padPeak, muted, dry, filtered, openAlone, openChoked, keyboardPeak, single, viaMidi });
});
