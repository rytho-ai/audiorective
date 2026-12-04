// Warp markers and clip stretch with the built-in Signalsmith engine (no wasm, no env var):
//  - a 4 s clip with clicks at 1, 2 and 3 s; three markers added by double-clicking the waveform, one dragged with the mouse, the stretched
//    clip rendered offline (renderMixRange): every click lands where the anchors say, within 5 ms
//  - undo / redo restore the anchors; a saved and reopened project keeps them
//  - a 440 Hz sine stretched uniformly (ratio field, then Alt-drag on the clip edge) keeps its pitch and gets the new length
import { assert, run } from "./lib.mjs";

const RATE = 48000;
const CLICKS = [1, 2, 3];

await run("warp", async ({ newStudio }) => {
  const page = await newStudio();
  const ids = await page.evaluate(
    ({ rate, clicks }) => {
      const { project } = window.app;
      const click = new Float32Array(rate * 4);
      for (const t of clicks)
        for (let i = -120; i < 120; i++)
          click[Math.round(t * rate) + i] = 0.8 * Math.cos((Math.PI * i) / 240) ** 2 * Math.sin((2 * Math.PI * 2000 * i) / rate);
      const sine = Float32Array.from({ length: rate * 4 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate));
      const a = project.addTrack("Warp clicks", "audio");
      const clickClip = project.addAudioClip(a.id, { sampleRate: rate, channels: [click] }, 0);
      const b = project.addTrack("Stretch sine", "audio");
      const sineClip = project.addAudioClip(b.id, { sampleRate: rate, channels: [sine] }, 0);
      return { clickTrack: a.id, clickClip: clickClip.id, sineTrack: b.id, sineClip: sineClip.id };
    },
    { rate: RATE, clicks: CLICKS },
  );
  const clipOf = (id) =>
    page.evaluate((id) => {
      const c = window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
      return { duration: c.duration, ratio: c.stretch?.ratio ?? 1, anchors: (c.stretch?.anchors ?? []).map((a) => ({ ...a })) };
    }, id);
  /** Offline render of one track; returns, per expected time, the energy centroid of the audio around it, plus the zero-crossing frequency. */
  const render = (trackId, seconds, probes) =>
    page.evaluate(
      async ({ trackId, seconds, probes, rate }) => {
        const { renderMixRange } = window.__smoke.runtime;
        const r = await renderMixRange(window.app.ws, {
          expectedVersion: window.app.project.cells.version.value,
          range: { startSeconds: 0, endSeconds: seconds },
          trackIds: [trackId],
          prerollSeconds: 1,
        });
        if (r.status !== "rendered") throw new Error(`render ${r.status}`);
        const sr = r.audio.sampleRate ?? rate;
        const x = r.audio.channels[0];
        const centroid = (t) => {
          let m = 0,
            mt = 0;
          for (let i = Math.max(0, Math.round((t - 0.1) * sr)); i < Math.min(x.length, Math.round((t + 0.1) * sr)); i++) {
            m += x[i] * x[i];
            mt += x[i] * x[i] * (i / sr);
          }
          return m > 0 ? mt / m : NaN;
        };
        let crossings = 0;
        const from = Math.round(sr * 0.5),
          to = Math.round(sr * (seconds - 0.5));
        for (let i = from + 1; i < to; i++) if (x[i - 1] <= 0 && x[i] > 0) crossings++;
        let peak = 0;
        for (const c of r.audio.channels) for (const v of c) peak = Math.max(peak, Math.abs(v));
        return { found: probes.map(centroid), hz: crossings / ((to - from) / sr), peak, length: x.length / sr };
      },
      { trackId, seconds, probes, rate: RATE },
    );
  /** Where source time `s` ends up, given the clip's anchors (piecewise linear, ends implicit). */
  const mapped = (c, s) => {
    const pts = [{ sourceFrame: 0, outputFrame: 0 }, ...c.anchors, { sourceFrame: 4 * RATE, outputFrame: Math.round(c.duration * RATE) }];
    for (let i = 1; i < pts.length; i++)
      if (s * RATE <= pts[i].sourceFrame) {
        const [p, q] = [pts[i - 1], pts[i]];
        return (p.outputFrame + ((s * RATE - p.sourceFrame) / (q.sourceFrame - p.sourceFrame)) * (q.outputFrame - p.outputFrame)) / RATE;
      }
  };

  // ---- warp markers on the click clip ----
  await page.locator(`.arr-clip.audio[data-clip-id="${ids.clickClip}"]`).click();
  await page.locator('[data-dock-tab="wave"]').click();
  const warp = page.locator('.wv-row [data-role="warp"]');
  await page.waitForFunction(() => /Signalsmith/.test(document.querySelector('[data-role="stretch-mode"]')?.textContent ?? ""), null, {
    timeout: 30_000,
  });
  assert.equal(await warp.isEnabled(), true, "Warp is available without loading any engine");
  assert.equal(await page.locator('[data-role="engine-default"]').isVisible(), false, "no Rubber Band is loaded");
  await warp.click();
  const wave = page.locator(".wv [data-testid=waveform]").first();
  const box = await wave.boundingBox();
  const sourceBefore = await page.evaluate(
    (id) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).duration,
    ids.clickClip,
  );
  assert.ok(Math.abs(sourceBefore - 4) < 1e-6);
  for (const [n, t] of CLICKS.entries()) {
    // the clip spans the waveform view, so time maps linearly onto its width
    await wave.dblclick({ position: { x: (box.width * t) / 4, y: box.height * 0.35 } });
    await page.waitForFunction(
      ({ id, n }) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).stretch?.anchors?.length === n,
      { id: ids.clickClip, n: n + 1 },
      { timeout: 30_000 },
    );
    await page.getByRole("slider", { name: `Warp 標記 ${n + 1}`, exact: true }).waitFor();
  }
  const added = await clipOf(ids.clickClip);
  assert.equal(added.anchors.length, 3);
  added.anchors.forEach((a, i) =>
    assert.ok(Math.abs(a.outputFrame / RATE - CLICKS[i]) < 0.03, `marker ${i + 1} near ${CLICKS[i]} s: ${a.outputFrame / RATE}`),
  );
  assert.ok(Math.abs(added.duration - 4) < 0.002, "markers alone keep the clip length");

  // drag marker 2 about 0.4 s later with the real pointer
  const grip = await page.getByRole("slider", { name: "Warp 標記 2", exact: true }).boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 9);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + (box.width * 0.4) / 4, grip.y + 9, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(
    ({ id, v }) => {
      const a = window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).stretch?.anchors?.[1];
      return a && Math.abs(a.outputFrame / 48000 - v) < 0.03;
    },
    { id: ids.clickClip, v: added.anchors[1].outputFrame / RATE + 0.4 },
    { timeout: 30_000 },
  );
  const moved = await clipOf(ids.clickClip);
  assert.ok(Math.abs(moved.duration - 4) < 0.002);

  const probes = CLICKS.map((s) => mapped(moved, s));
  const r1 = await render(ids.clickTrack, 4.2, probes);
  const errs = r1.found.map((f, i) => Math.abs(f - probes[i]));
  console.log(
    "click placement (s): expected",
    probes.map((p) => p.toFixed(4)),
    "found",
    r1.found.map((f) => f.toFixed(4)),
    "peak",
    r1.peak.toFixed(2),
  );
  errs.forEach((e, i) => assert.ok(e < 0.005, `click ${i + 1} lands within 5 ms of its anchor map (off by ${(e * 1000).toFixed(1)} ms)`));
  assert.ok(probes[1] - CLICKS[1] > 0.3, "the middle click really moved");

  // undo / redo
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(
    ({ id, v }) => {
      const a = window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).stretch?.anchors?.[1];
      return a && Math.abs(a.outputFrame / 48000 - v) < 0.005;
    },
    { id: ids.clickClip, v: added.anchors[1].outputFrame / RATE },
  );
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction(
    ({ id, v }) => {
      const a = window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).stretch?.anchors?.[1];
      return a && Math.abs(a.outputFrame / 48000 - v) < 0.005;
    },
    { id: ids.clickClip, v: moved.anchors[1].outputFrame / RATE },
  );

  // save and reopen keeps the anchors
  const reopened = await page.evaluate(async () => {
    const archive = await window.dawApi.saveWorkspace(window.app.ws);
    const project = window.dawApi.openDawProject(archive).project;
    const clip = project.tracks.find((t) => t.name === "Warp clicks").clips[0];
    const out = { anchors: clip.stretch.anchors.map((a) => ({ ...a })), duration: clip.duration };
    project.dispose();
    return out;
  });
  assert.deepEqual(reopened.anchors, (await clipOf(ids.clickClip)).anchors);

  // ---- uniform stretch of the sine ----
  await page.locator(`.arr-clip.audio[data-clip-id="${ids.sineClip}"]`).click();
  const row = page.locator(".wv-row");
  await row.getByRole("spinbutton", { name: "長度倍率" }).fill("1.5");
  await row.getByRole("button", { name: "套用倍率" }).click();
  await page.waitForFunction(
    (id) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).stretch?.ratio === 1.5,
    ids.sineClip,
    { timeout: 30_000 },
  );
  const stretched = await clipOf(ids.sineClip);
  assert.ok(Math.abs(stretched.duration - 6) < 0.002, `length 6 s, got ${stretched.duration}`);
  const r2 = await render(ids.sineTrack, 6.2, []);
  console.log("sine after 1.5x:", r2.hz.toFixed(1), "Hz, peak", r2.peak.toFixed(3), "length", r2.length.toFixed(2));
  assert.ok(Math.abs(r2.hz - 440) < 4, `pitch kept (${r2.hz} Hz)`);

  // Alt-drag the right edge of the clip back to roughly the original length
  const clipEl = page.locator(`.arr-clip.audio[data-clip-id="${ids.sineClip}"]`);
  const cb = await clipEl.boundingBox();
  await page.keyboard.down("Alt");
  await page.mouse.move(cb.x + cb.width - 3, cb.y + cb.height / 2);
  await page.mouse.down();
  await page.mouse.move(cb.x + cb.width * 0.5, cb.y + cb.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await page.waitForFunction(
    (id) => {
      const c = window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
      return c.stretch && Math.abs(c.stretch.ratio - 1.5) > 0.05;
    },
    ids.sineClip,
    { timeout: 30_000 },
  );
  const alt = await clipOf(ids.sineClip);
  assert.ok(Math.abs(alt.duration - 4 * alt.ratio) < 0.002, `Alt-stretch length matches its ratio (${alt.duration} vs ${4 * alt.ratio})`);
  const r3 = await render(ids.sineTrack, alt.duration + 0.2, []);
  assert.ok(Math.abs(r3.hz - 440) < 4, `pitch kept after Alt-stretch (${r3.hz} Hz)`);
  console.log("Alt-stretch ratio", alt.ratio.toFixed(2), "length", alt.duration.toFixed(2), "pitch", r3.hz.toFixed(1));
});
