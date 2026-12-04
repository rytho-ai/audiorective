// "Edit while listening" (bottom dock): Loop this clip + Solo track over the step grid, with real clicks, in both languages.
// Proves: the transport loops exactly the clip range and wraps; a step toggled mid-loop sounds on the next pass (track meter);
// Solo track silences the other tracks' meters; stopping restores loop region/enabled and every solo flag with no new Undo
// entries; clicking a lane name sounds the track while the transport is stopped; Repeat / Pitch / Chance tabs are hidden.
import { assert, run } from "./lib.mjs";

const state = (page) =>
  page.evaluate(() => {
    const { app } = window;
    const r = app.ws.loop.cells.region.value;
    return {
      region: r ? [r.startBeat, r.endBeat] : null,
      enabled: app.ws.loop.cells.enabled.value,
      solo: Object.fromEntries(app.project.tracks.map((t) => [t.id, t.solo])),
      hist: JSON.stringify(app.project.cells.history.value),
      version: app.project.cells.version.value,
      playing: app.ws.transport.state.value === "playing",
      beat: app.project.tempoMap.secondsToBeat(app.ws.position),
    };
  });

/** Max level (dBFS) of a track while the transport position is inside [fromBeat, toBeat], over `ms`. */
const meterIn = (page, id, fromBeat, toBeat, ms) =>
  page.evaluate(
    ({ id, fromBeat, toBeat, ms }) =>
      new Promise((ok) => {
        let peak = -Infinity;
        const t0 = performance.now();
        const tick = () => {
          const { app } = window;
          const beat = app.project.tempoMap.secondsToBeat(app.ws.position);
          const v = app.ws.cells.levels.value.tracks[id];
          const level = typeof v === "number" ? v : (v?.peak ?? v?.[0] ?? null);
          if (beat >= fromBeat && beat <= toBeat && Number.isFinite(level)) peak = Math.max(peak, level);
          if (performance.now() - t0 < ms) requestAnimationFrame(tick);
          else ok(peak);
        };
        tick();
      }),
    { id, fromBeat, toBeat, ms },
  );

async function pass(lang) {
  await run(`listen-${lang}`, async ({ newStudio }) => {
    const page = await newStudio({ lang });
    const zh = lang === "zh-Hant";
    const info = await page.evaluate(() => {
      const t = window.app.project.tracks.find((x) => x.id === "drums");
      const c = t.clips.find((x) => x.kind === "midi");
      return { id: c.id, time: c.time, end: c.time + c.duration, lanes: t.sampler.zones.map((z) => [z.name, z.lowNote]) };
    });
    await page.locator(`.arr-clip.midi[data-clip-id="${info.id}"]`).dblclick();
    if ((await page.evaluate(() => window.app.ui.dock.value)) !== "steps") await page.locator('[data-dock-tab="steps"]').click();
    await page.waitForFunction(() => window.app.ui.dock.value === "steps");
    await page.locator(".ar-sg-lane").first().waitFor();

    // ---- 3. tabs
    const tabs = await page
      .locator(".sg .ar-sg-tab")
      .evaluateAll((els) => els.filter((e) => e.offsetParent !== null).map((e) => e.dataset.parameter));
    console.log(`[${lang}] visible tabs:`, tabs.join(","));
    assert.deepEqual(tabs, ["velocity", "offset", "length"]);

    // ---- 2. lane name click sounds the track while stopped
    const stopped = await state(page);
    assert.equal(stopped.playing, false);
    const lane = page.locator(".ar-sg-lane", { has: page.locator(".ar-sg-name") }).first();
    const laneNamed = await lane.locator(".ar-sg-name").textContent();
    // meter the live bus: the audition has no transport, so read the master output level through an analyser tap
    await page
      .evaluate(() => {
        const { app } = window;
        const an = app.ctx.createAnalyser();
        an.fftSize = 1024;
        app.ws.output.connect?.(an);
        window.__tap = an;
      })
      .catch(() => undefined);
    const tapPeak = (ms) =>
      page.evaluate(
        (ms) =>
          new Promise((ok) => {
            const an = window.__tap;
            const buf = new Float32Array(an.fftSize);
            let peak = 0;
            const t0 = performance.now();
            const tick = () => {
              an.getFloatTimeDomainData(buf);
              for (const v of buf) peak = Math.max(peak, Math.abs(v));
              if (performance.now() - t0 < ms) requestAnimationFrame(tick);
              else ok(peak);
            };
            tick();
          }),
        ms,
      );
    const quiet = await tapPeak(300);
    const clicked = tapPeak(900);
    await lane.locator(".ar-sg-name").click();
    const loud = await clicked;
    console.log(`[${lang}] lane "${laneNamed}" click: output peak ${quiet.toFixed(4)} -> ${loud.toFixed(4)}`);
    assert.ok(loud > 0.005 && loud > quiet * 5, "clicking a lane name sounds the track while stopped");
    assert.equal((await state(page)).hist, stopped.hist, "audition makes no Undo entry");

    // ---- 1. loop this clip
    const btn = page.locator('[data-role="listen"]');
    const wantStart = zh ? "循環試聽這個片段" : "Loop this clip";
    assert.ok((await btn.textContent()).includes(wantStart));
    await page.waitForTimeout(300);
    const before = await state(page);
    await btn.click();
    await page.waitForFunction(() => window.app.ws.transport.state.value === "playing");
    const during = await state(page);
    assert.deepEqual(during.region, [info.time, info.end], "loop region is exactly the clip range");
    assert.equal(during.enabled, true);
    assert.ok(await btn.evaluate((e) => e.classList.contains("looping")));
    assert.equal(during.hist, before.hist, "starting adds no Undo entry");
    assert.equal(during.version, before.version);
    // wrap: park just before the end and watch the position come back to the start
    await page.evaluate(({ end }) => window.app.ws.seek(window.app.project.tempoMap.beatToSeconds(end - 1)), info);
    let wrapped = false;
    let max = 0;
    for (let i = 0; i < 40 && !wrapped; i++) {
      const s = await state(page);
      max = Math.max(max, s.beat);
      if (s.beat < info.time + 4 && max > info.end - 2) wrapped = true;
      else await page.waitForTimeout(100);
    }
    assert.ok(wrapped, "position wraps from the clip end back to its start");
    assert.ok(max <= info.end + 0.01, `position stays inside the clip (max ${max})`);

    // toggle a step in a lane that is silent at bar 1 step 6: it must sound on the next pass
    const hit = await page.evaluate(({ id }) => {
      const c = window.app.project.tracks.find((t) => t.id === "drums").clips.find((x) => x.id === id);
      const have = (p, s) => c.midi.notes.value.some((n) => n.pitch === p && Math.abs(n.start - s) < 0.01);
      const sixteenth = 7; // step 8 of bar 1 (beat 1.75)
      for (const z of window.app.project.tracks.find((t) => t.id === "drums").sampler.zones) {
        if (!have(z.lowNote, sixteenth * 0.25) && ![...c.midi.notes.value].some((n) => n.start >= 1.5 && n.start < 2 && n.pitch === z.lowNote))
          return { pitch: z.lowNote, name: z.name, step: sixteenth };
      }
      return null;
    }, info);
    assert.ok(hit, "a free step exists");
    const win = [info.time + hit.step * 0.25 - 0.05, info.time + hit.step * 0.25 + 0.4];
    const beatPeak = async () => {
      await page.evaluate(({ t }) => window.app.ws.seek(window.app.project.tempoMap.beatToSeconds(t)), { t: info.time + 0.5 });
      return meterIn(page, "drums", win[0], win[1], 1800);
    };
    const without = await beatPeak();
    const laneIdx = info.lanes
      .slice()
      .sort((a, b) => b[1] - a[1])
      .findIndex((z) => z[1] === hit.pitch);
    const cell = page.locator(".ar-sg-lane").nth(laneIdx).locator(`.ar-sg-cell[data-step="${hit.step}"]`);
    await cell.click();
    await page.waitForFunction(
      ({ id, pitch }) =>
        window.app.project.tracks
          .find((t) => t.id === "drums")
          .clips.find((c) => c.id === id)
          .midi.notes.value.some((n) => n.pitch === pitch && Math.abs(n.start - 1.75) < 0.01),
      { id: info.id, pitch: hit.pitch },
    );
    const withStep = await beatPeak();
    console.log(`[${lang}] drums meter around step ${hit.step + 1} (${hit.name}): ${without.toFixed(1)} dB -> ${withStep.toFixed(1)} dB`);
    assert.ok(withStep > without + 3 || (!Number.isFinite(without) && Number.isFinite(withStep)), "the new step sounds on the next pass");
    const afterEdit = await state(page);

    // ---- solo track
    const solo = page.locator('[data-role="listen-solo"]');
    await solo.click();
    await page.waitForFunction(() => window.app.project.tracks.find((t) => t.id === "drums").solo);
    const soloed = await state(page);
    assert.deepEqual(
      Object.entries(soloed.solo)
        .filter(([, v]) => v)
        .map(([k]) => k),
      ["drums"],
    );
    assert.equal(soloed.hist, afterEdit.hist, "solo adds no Undo entry");
    assert.equal(soloed.version, afterEdit.version, "solo adds no project version");
    await page.evaluate(() =>
      window.app.ws.seek(window.app.project.tempoMap.beatToSeconds(window.app.project.tracks.find((t) => t.id === "drums").clips[0].time)),
    );
    await page.waitForTimeout(800);
    const levels = await page.evaluate(() => JSON.stringify(window.app.ws.cells.levels.value.tracks));
    const others = await page.evaluate(() => {
      const out = {};
      for (const t of window.app.project.tracks) if (t.id !== "drums") out[t.id] = window.app.ws.cells.levels.value.tracks[t.id];
      return out;
    });
    console.log(`[${lang}] levels while soloed (sample):`, levels.slice(0, 160));
    // meters of non-solo tracks must read silence over a pass window
    const maxOther = await page.evaluate(
      () =>
        new Promise((ok) => {
          let peak = -Infinity;
          const t0 = performance.now();
          const tick = () => {
            for (const t of window.app.project.tracks) {
              if (t.id === "drums" || t.kind === "bus") continue; // buses carry the drums on
              const v = window.app.ws.cells.levels.value.tracks[t.id];
              const level = typeof v === "number" ? v : (v?.peak ?? v?.[0] ?? null);
              if (Number.isFinite(level)) peak = Math.max(peak, level);
            }
            if (performance.now() - t0 < 1200) requestAnimationFrame(tick);
            else ok(peak);
          };
          tick();
        }),
    );
    console.log(`[${lang}] loudest non-drums, non-bus track meter while soloed: ${maxOther} dB; others:`, JSON.stringify(others).slice(0, 120));
    assert.ok(maxOther < -60, "other tracks are silent while soloed");

    // ---- stop (Space) restores everything
    await page.keyboard.press("Space");
    await page.waitForFunction(() => window.app.ws.transport.state.value !== "playing");
    await page.waitForFunction(() => !document.querySelector('[data-role="listen"].looping'));
    const after = await state(page);
    assert.deepEqual(after.region, before.region, "loop region restored");
    assert.equal(after.enabled, before.enabled, "loop enabled restored");
    assert.deepEqual(after.solo, before.solo, "solo flags restored exactly");
    assert.equal(after.hist, afterEdit.hist, "no Undo entries were added by listening");
    assert.equal(after.version, afterEdit.version);

    // ---- closing the dock / switching clip also restores (button path pauses the transport)
    await btn.click();
    await page.waitForFunction(() => window.app.ws.transport.state.value === "playing");
    await page.locator('[data-dock-tab="steps"]').click(); // close the dock
    await page.waitForFunction(() => window.app.ui.dock.value === "none");
    await page.waitForFunction(() => !window.app.ws.loop.cells.enabled.value || window.app.ws.loop.cells.region.value === null);
    const closed = await state(page);
    assert.deepEqual(closed.region, before.region);
    assert.equal(closed.enabled, before.enabled);
    assert.deepEqual(closed.solo, before.solo);
    await page.locator('[data-role="stop"]').click();
    // the Undo history is unchanged, so the one real edit is the newest step
    assert.equal(closed.hist, afterEdit.hist);
  });
}
const lang = process.argv[2] ?? "zh-Hant";
await pass(lang);
