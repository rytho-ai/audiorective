// Beat analysis in the Waveform tab (Beat This! in a Worker): a rendered 100 BPM drum loop (32 s) is analysed, the beat ruler and its tempo
// controls edit the saved grid, a trusted analysis warps the clip onto the song (in the same undo step) and a tempo edit keeps its beats on the
// 120 BPM grid (checked in an offline render), Warp to project tempo and the Warp toggle redo it, and undo, save and reopen keep what they should. Needs the small model file; without it the check prints SKIP and exits 0:
//   apps/daw-studio/public/models/beat_this_small0.onnx  (the pinned small0 of huggingface.co/openmirlab/beat-this-onnx, sha256 74b5d843cf6a...)
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { assert, run, studioRoot } from "./lib.mjs";

const model = resolve(studioRoot, "public/models/beat_this_small0.onnx");
if (!existsSync(model)) {
  console.log(
    "SKIP beats: no model at apps/daw-studio/public/models/beat_this_small0.onnx (the pinned small0 of huggingface.co/openmirlab/beat-this-onnx, see public/models/NOTICES.md)",
  );
  process.exit(0);
}

const BPM = 100;
const OFFSET = 0.5;
const SECONDS = 32;
const RATE = 44100;

await run("beats", async ({ newStudio }) => {
  const page = await newStudio();
  page.setDefaultTimeout(60_000);

  // ---- two loops: A (100 BPM, analysed) and B (120 BPM, cancelled and used for the missing-model message)
  const ids = await page.evaluate(
    async ({ bpm, offset, seconds, rate }) => {
      const loop = async (tempo) => {
        const ctx = new OfflineAudioContext(1, rate * seconds, rate);
        const noise = ctx.createBuffer(1, rate, rate);
        const n = noise.getChannelData(0);
        let state = 7;
        for (let i = 0; i < n.length; i++) {
          state = (Math.imul(1664525, state) + 1013904223) >>> 0;
          n[i] = state / 2147483648 - 1;
        }
        const env = (at, len, level) => {
          const g = ctx.createGain();
          g.gain.setValueAtTime(level, at);
          g.gain.exponentialRampToValueAtTime(0.001, at + len);
          g.connect(ctx.destination);
          return g;
        };
        const kick = (at) => {
          const o = ctx.createOscillator();
          o.frequency.setValueAtTime(150, at);
          o.frequency.exponentialRampToValueAtTime(45, at + 0.12);
          o.connect(env(at, 0.28, 0.9));
          o.start(at);
          o.stop(at + 0.3);
        };
        const hit = (at, type, hz, len, level) => {
          const s = ctx.createBufferSource();
          s.buffer = noise;
          const f = ctx.createBiquadFilter();
          f.type = type;
          f.frequency.value = hz;
          s.connect(f).connect(env(at, len, level));
          s.start(at);
          s.stop(at + len + 0.05);
        };
        const beat = 60 / tempo;
        for (let k = 0; offset + k * beat < seconds - 0.5; k++) {
          const at = offset + k * beat;
          kick(at);
          if (k % 2 === 1) hit(at, "bandpass", 1800, 0.18, 0.8);
          hit(at, "highpass", 7000, 0.04, 0.3);
        }
        return (await ctx.startRendering()).getChannelData(0);
      };
      const { project } = window.app;
      const a = await loop(bpm);
      const b = await loop(120);
      const ta = project.addTrack("Loop 100", "audio");
      const ca = project.addAudioClip(ta.id, { sampleRate: rate, channels: [a] }, 0);
      const tb = project.addTrack("Loop 120", "audio");
      const cb = project.addAudioClip(tb.id, { sampleRate: rate, channels: [b] }, 0);
      return { trackA: ta.id, clipA: ca.id, trackB: tb.id, clipB: cb.id };
    },
    { bpm: BPM, offset: OFFSET, seconds: SECONDS, rate: RATE },
  );
  const grid = (id) =>
    page.evaluate(async (id) => {
      const { beatGridsExtension } = await import("/src/views/wave/beat-grid.ts");
      const g = window.app.project.extension(beatGridsExtension).value.clips[id];
      return g ? { ...g, bpm: g.beats.length > 1 ? (60 * (g.beats.length - 1)) / (g.beats.at(-1) - g.beats[0]) : 0 } : null;
    }, id);
  const clipOf = (id) =>
    page.evaluate((id) => {
      const c = window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
      return (
        c && {
          time: c.time,
          duration: c.duration,
          anchors: (c.stretch?.anchors ?? []).map((a) => ({ ...a })),
          stretched: !!c.stretch,
          warp: c.warp ? { mode: c.warp.mode, markers: c.warp.markers.map((m) => ({ ...m })) } : null,
          seconds: window.app.project.clipSpanSeconds(c),
        }
      );
    }, id);
  const open = async (clipId) => {
    await page.locator(`.arr-clip.audio[data-clip-id="${clipId}"]`).click();
    if (!(await page.locator(".wv").count())) await page.locator('[data-dock-tab="wave"]').click();
  };
  const bpmRead = () => page.locator('[data-role="beat-bpm"]').innerText();

  // ---- model missing: the message says how to get it (clip B is not cached)
  await open(ids.clipB);
  await page.evaluate(() => (window.app.settings.analysisModelUrl.value = "models/nope.onnx"));
  await page.locator('[data-role="beat-analyze"]').click();
  await page.waitForFunction(() => /找不到節拍模型/.test(document.querySelector('[data-role="beat-status"]')?.textContent ?? ""));
  assert.match(await page.locator('[data-role="beat-status"]').innerText(), /huggingface/);
  await page.evaluate(() => (window.app.settings.analysisModelUrl.value = "models/beat_this_small0.onnx"));

  // ---- the catalog choice: the large analyzer asks before its 83 MB download (nothing is fetched), the default path follows the choice
  await page.evaluate(() => (window.app.settings.analysisModel.value = "beats/beat-this-final0"));
  await page.locator('[data-role="beat-analyze"]').click();
  await page.waitForFunction(() => /83 MB/.test(document.querySelector('[data-role="beat-status"]')?.textContent ?? ""));
  await page.evaluate(() => (window.app.settings.analysisModel.value = "beats/beat-this-small0"));

  // ---- a model by URL needs its SHA-256: without it the analysis refuses, with a wrong one the bytes are refused before any session exists
  const failStatus = async (setting, pattern) => {
    await page.evaluate((v) => (window.app.settings.analysisModelUrl.value = v), setting);
    await page.locator('[data-role="beat-analyze"]').click();
    await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-role="beat-status"]')?.textContent ?? ""), pattern.source);
  };
  await failStatus("models/beat_this_small0.onnx?copy=1", /SHA-256/);
  await failStatus(`models/beat_this_small0.onnx?copy=2#sha256=${"0".repeat(64)}`, /SHA-256 mismatch/);
  await page.evaluate(() => (window.app.settings.analysisModelUrl.value = "models/beat_this_small0.onnx"));

  // ---- cancel: the Worker is stopped at once and nothing is saved
  await page.locator('[data-role="beat-analyze"]').click();
  await page.locator('[data-role="beat-cancel"]').waitFor({ state: "visible" });
  await page.locator('[data-role="beat-cancel"]').click();
  await page.waitForFunction(
    () => !document.querySelector('[data-role="beat-cancel"]:not([hidden])') && !document.querySelector('[data-role="beat-analyze"]').disabled,
  );
  assert.equal(await grid(ids.clipB), null, "a cancelled analysis saves nothing");

  // ---- analyse A in the Worker
  await open(ids.clipA);
  const t0 = Date.now();
  await page.locator('[data-role="beat-analyze"]').click();
  await page.waitForFunction(
    () =>
      /\d+\s*%/.test(document.querySelector('[data-role="beat-status"]')?.textContent ?? "") ||
      document.querySelector('[data-role="beat-bpm"]:not([hidden])'),
  );
  await page
    .locator('[data-role="beat-bpm"]:not([hidden])')
    .waitFor({ timeout: 90_000 })
    .catch(async (e) => {
      throw new Error(`analysis did not finish: ${JSON.stringify(await page.locator(".wv-beatrow").innerText())}\n${e.message}`);
    });
  const first = await grid(ids.clipA);
  const seconds1 = (Date.now() - t0) / 1000;
  assert.ok(page.workers().length >= 1, "the analysis ran in a Worker");
  const expected = [];
  for (let k = 0; OFFSET + k * (60 / BPM) < SECONDS - 0.5; k++) expected.push(OFFSET + (k * 60) / BPM);
  const fMeasure = (found, truth, tol = 0.07) => {
    let hits = 0;
    const used = new Set();
    for (const t of truth) {
      const i = found.findIndex((f, j) => !used.has(j) && Math.abs(f - t) <= tol);
      if (i >= 0) (used.add(i), hits++);
    }
    const p = hits / found.length;
    const r = hits / truth.length;
    return p + r ? (2 * p * r) / (p + r) : 0;
  };
  const f1 = fMeasure(first.beats, expected);
  console.log(
    `analysis ${seconds1.toFixed(1)} s: bpm ${first.bpm.toFixed(2)}, beat F ${f1.toFixed(3)}, ${first.beats.length} beats, ${first.downbeats.length} bars, candidates`,
    first.candidates.map((c) => c.bpm.toFixed(1)).join(" "),
  );
  assert.ok(Math.abs(first.bpm / BPM - 1) < 0.01, `BPM within 1% (${first.bpm})`);
  assert.ok(f1 >= 0.9, `beat F >= 0.9 (${f1})`);
  assert.match(await bpmRead(), /^(99\.\d|100|100\.\d) BPM$|^100 BPM$/);

  // ---- a trusted grid also warped the clip onto the song, in the analysis' own undo step
  const autoWarped = await clipOf(ids.clipA);
  assert.ok(autoWarped.warp, "the analysis warped the clip");
  assert.equal(autoWarped.warp.mode, "stretch");
  assert.ok(autoWarped.warp.markers.length >= 2 && autoWarped.warp.markers.length <= first.beats.length, "the markers come from the grid");
  assert.equal(
    await page.locator('.arr-clip.audio[data-clip-id="' + ids.clipA + '"][data-warp="stretch"]').count(),
    1,
    "the arrangement marks the warped clip",
  );
  assert.equal(await page.locator('[data-role="warp-toggle"]').getAttribute("aria-pressed"), "true", "the Warp toggle is on");
  await page.waitForFunction(() => document.querySelectorAll('[data-role="warp-marker"]').length >= 2);
  console.log(`auto-warp: ${autoWarped.warp.markers.length} markers for ${first.beats.length} beats`);
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction((id) => !window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp, ids.clipA);
  assert.equal(await grid(ids.clipA), null, "one undo takes the analysis and the warp away together");
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction((id) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp, ids.clipA);
  await page.locator('[data-role="beat-bpm"]:not([hidden])').waitFor();

  // ---- the ruler shows the grid: ticks, bar numbers, the line overlay
  await page.waitForFunction(() => document.querySelectorAll(".wv-ruler .wv-tick").length > 10);
  assert.ok((await page.locator(".wv-ruler .wv-tick.down b").count()) >= 3, "bar numbers on downbeats");
  assert.ok((await page.locator(".wv-beat-lines .wv-line").count()) > 10, "beat lines over the waveform");

  // ---- cached second run is fast and gives the same grid
  const t1 = Date.now();
  await page.locator('[data-role="beat-analyze"]').click();
  await page.waitForFunction(() => /快取/.test(document.querySelector('[data-role="beat-status"]')?.textContent ?? ""));
  const seconds2 = (Date.now() - t1) / 1000;
  console.log(`cached analyze ${seconds2.toFixed(2)} s (first ${seconds1.toFixed(1)} s)`);
  assert.ok(seconds2 < 3, `cached analysis is fast (${seconds2} s)`);
  assert.deepEqual((await grid(ids.clipA)).beats, first.beats);

  // ---- x2 / /2 / one undo step each
  await page.locator('[data-role="beat-x2"]').click();
  await page.waitForFunction(
    (n) => document.querySelector('[data-role="beat-summary"]')?.textContent.startsWith(`${n * 2 - 1} 拍`),
    first.beats.length,
  );
  const doubled = await grid(ids.clipA);
  assert.ok(Math.abs(doubled.bpm / (2 * BPM) - 1) < 0.01, `x2 doubles the tempo (${doubled.bpm})`);
  assert.match(await bpmRead(), /^200 BPM$|^(199|200)\.\d BPM$/);
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction((n) => document.querySelector('[data-role="beat-summary"]')?.textContent.startsWith(`${n} 拍`), first.beats.length);
  await page.locator('[data-role="beat-half"]').click();
  await page.waitForFunction(
    (n) => document.querySelector('[data-role="beat-summary"]')?.textContent.startsWith(`${Math.ceil(n / 2)} 拍`),
    first.beats.length,
  );
  const halved = await grid(ids.clipA);
  assert.ok(Math.abs(halved.bpm / (BPM / 2) - 1) < 0.02, `/2 halves the tempo (${halved.bpm})`);
  await page.locator('[data-role="beat-x2"]').click();
  await page.waitForFunction((v) => Math.abs(Number(document.querySelector('[data-role="beat-bpm"]').textContent.split(" ")[0]) / v - 1) < 0.02, BPM);
  const restored = await grid(ids.clipA);
  assert.ok(Math.abs(restored.bpm / BPM - 1) < 0.01);

  // ---- tempo candidate chips (the model listed x2 and /2 readings)
  const chip = page.locator('[data-role="beat-candidate"]').first();
  const chipBpm = Number(await chip.getAttribute("data-bpm"));
  await chip.click();
  await page.waitForFunction(
    (v) => Math.abs(Number(document.querySelector('[data-role="beat-bpm"]').textContent.split(" ")[0]) / v - 1) < 0.03,
    chipBpm,
  );
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction((v) => Math.abs(Number(document.querySelector('[data-role="beat-bpm"]').textContent.split(" ")[0]) / v - 1) < 0.02, BPM);

  // ---- tap tempo at 100 BPM leaves the grid; taps at 75 BPM replace it with an even 75 BPM grid
  // taps from inside the page, so the spacing is the page's own clock rather than Playwright's click latency
  const tapAt = (ms, n) =>
    page.evaluate(
      async ({ ms, n }) => {
        for (let i = 0; i < n; i++) {
          document.querySelector('[data-role="beat-tap"]').click();
          if (i < n - 1) await new Promise((r) => setTimeout(r, ms));
        }
      },
      { ms, n },
    );
  await tapAt(800, 5);
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('[data-role="beat-bpm"]').textContent.split(" ")[0]) - 75) < 3, null, {
    timeout: 10_000,
  });
  console.log("tap tempo (800 ms taps) ->", await bpmRead());
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('[data-role="beat-bpm"]').textContent.split(" ")[0]) - 100) < 2);

  // ---- bar 1 here: pick the third beat on the ruler
  const bar1 = page.locator('[data-role="beat-bar1"]');
  assert.equal(await bar1.isDisabled(), true, "needs a beat picked first");
  const ticks = page.locator(".wv-ruler .wv-tick:not(.down)");
  const tick = await ticks.nth(1).boundingBox();
  const rb = await page.locator(".wv-ruler").boundingBox();
  await page.mouse.click(tick.x, rb.y + rb.height / 2);
  await page.waitForFunction(() => document.querySelector(".wv-ruler .wv-tick.sel"));
  const pickedX = (await page.locator(".wv-ruler .wv-tick.sel").boundingBox()).x;
  assert.ok(Math.abs(pickedX - tick.x) < 1.5, `the clicked beat is the picked one (${pickedX} vs ${tick.x})`);
  const before = await grid(ids.clipA);
  const picked = before.beats.filter((b) => !before.downbeats.includes(b))[1]; // the second beat that is not a downbeat is the second tick drawn without the bar mark
  await bar1.click();
  await page.waitForFunction(
    async (prev) => {
      const { beatGridsExtension } = await import("/src/views/wave/beat-grid.ts");
      const g = window.app.project.extension(beatGridsExtension).value.clips[prev.id];
      return g.downbeats[0] !== prev.first;
    },
    { id: ids.clipA, first: before.downbeats[0] },
  );
  const after = await grid(ids.clipA);
  assert.ok(
    after.downbeats.every((d) => after.beats.includes(d)),
    "downbeats stay on beats",
  );
  assert.ok(after.downbeats.includes(picked), "the picked beat starts a bar");
  console.log("bar 1 moved: first downbeat", before.downbeats[0].toFixed(3), "->", after.downbeats[0].toFixed(3));
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => document.querySelector('[data-role="beat-bpm"]'));

  // ---- a tempo edit keeps the warped clip on its bars: the clip stays where it is in beats, and the beats sound on the new grid
  await page.evaluate(() => {
    const { project } = window.app;
    project.edit("tempo 120", () => project.setTempoChanges([{ beat: 0, bpm: 120 }]));
  });
  const gridBefore = await grid(ids.clipA);
  const warped = await clipOf(ids.clipA);
  assert.ok(warped.warp, "the clip is still warped after the tempo edit");
  console.log(
    `warped: ${warped.warp.markers.length} markers, ${warped.duration.toFixed(2)} beats, ${warped.seconds.end - warped.seconds.start} s at 120 BPM`,
  );
  const render = (seconds) =>
    page.evaluate(
      async ({ trackId, seconds }) => {
        const { renderMixRange } = window.__smoke.runtime;
        const r = await renderMixRange(window.app.ws, {
          expectedVersion: window.app.project.cells.version.value,
          range: { startSeconds: 0, endSeconds: seconds },
          trackIds: [trackId],
          prerollSeconds: 1,
        });
        if (r.status !== "rendered") throw new Error(`render ${r.status}`);
        return { sampleRate: r.audio.sampleRate, x: Array.from(r.audio.channels[0]) };
      },
      { trackId: ids.trackA, seconds },
    );
  const onsetErrors = (rendered, targets) => {
    const { x, sampleRate: sr } = rendered;
    return targets.map((t) => {
      const lo = Math.max(0, Math.round((t - 0.08) * sr));
      const hi = Math.min(x.length, Math.round((t + 0.08) * sr));
      let max = 0;
      for (let i = lo; i < hi; i++) max = Math.max(max, Math.abs(x[i]));
      let at = lo;
      for (let i = lo; i < hi; i++)
        if (Math.abs(x[i]) > 0.3 * max) {
          at = i;
          break;
        }
      return at / sr - t;
    });
  };
  // the second of every analysed beat, through the markers and the song's tempo map: where the loop's beats should sound
  const beatSeconds = (id) =>
    page.evaluate(async (id) => {
      const { beatGridsExtension } = await import("/src/views/wave/beat-grid.ts");
      const { project, ws } = window.app;
      const clip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
      const g = project.extension(beatGridsExtension).value.clips[id];
      return g.beats.map((b) => project.tempoMap.beatToSeconds(window.dawApi.warpSourceToBeat(clip.warp, b)));
    }, id);
  const checkRender = async (label) => {
    const clip = await clipOf(ids.clipA);
    const targets = (await beatSeconds(ids.clipA)).filter((t, i, all) => i > 1 && i < all.length - 2 && t > 0.2);
    const errs = onsetErrors(await render(clip.seconds.end + 0.3), targets).map((e) => Math.abs(e));
    const worst = Math.max(...errs);
    const mean = errs.reduce((a, e) => a + e, 0) / errs.length;
    console.log(
      `${label}: offline render, ${targets.length} beats, onset error mean ${(mean * 1000).toFixed(1)} ms, worst ${(worst * 1000).toFixed(1)} ms`,
    );
    assert.ok(worst < 0.01, `${label}: beats on the 120 BPM grid within 10 ms (worst ${(worst * 1000).toFixed(1)} ms)`);
  };
  await checkRender("after the tempo edit");

  // ---- the Warp toggle: off keeps the place and length in seconds, on warps to the grid again (markers as before), each one undo step
  const toggle = page.locator('[data-role="warp-toggle"]');
  await toggle.click();
  await page.waitForFunction((id) => !window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp, ids.clipA);
  const off = await clipOf(ids.clipA);
  assert.ok(
    Math.abs(off.time - warped.seconds.start) < 1e-3 && Math.abs(off.duration - (warped.seconds.end - warped.seconds.start)) < 2e-3,
    "off keeps the place and length in seconds",
  );
  assert.equal(await page.locator('[data-role="warp-marker"]').count(), 0, "no markers when warp is off");
  assert.equal(await page.locator('.arr-clip.audio[data-clip-id="' + ids.clipA + '"][data-warp]').count(), 0);
  await toggle.click();
  await page.waitForFunction((id) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp, ids.clipA);
  const on = await clipOf(ids.clipA);
  assert.deepEqual(
    on.warp.markers.map((m) => [+m.source.toFixed(6), +m.beat.toFixed(6)]),
    warped.warp.markers.map((m) => [+m.source.toFixed(6), +m.beat.toFixed(6)]),
    "warping again from the grid gives the same markers on the same bars",
  );
  await page.locator('[data-role="warp-mode-repitch"]').click();
  await page.waitForFunction((id) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp?.mode === "repitch", ids.clipA);
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction((id) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp?.mode === "stretch", ids.clipA);

  // ---- Warp to project tempo from the saved grid does the same in one step, and the render still lands on the grid
  await page.locator('[data-role="beat-warp"]').waitFor();
  await page.locator('[data-role="beat-warp"]').click();
  await page.waitForFunction(() => /Warp|對齊/.test(document.querySelector('[data-role="beat-status"]')?.textContent ?? ""));
  assert.equal((await grid(ids.clipA)).beats.length, gridBefore.beats.length, "the grid survives");
  await checkRender("after Warp to project tempo");

  // ---- save and reopen keeps the grid and the warp
  const reopened = await page.evaluate(async (id) => {
    const archive = await window.dawApi.saveWorkspace(window.app.ws);
    const opened = window.dawApi.openDawProject(archive);
    const project = opened.project;
    const { beatGridsExtension } = await import("/src/views/wave/beat-grid.ts");
    const track = project.tracks.find((t) => t.name === "Loop 100");
    if (!track?.clips[0])
      throw new Error(
        "no clip after reopening: " + JSON.stringify({ tracks: project.tracks.map((t) => [t.name, t.clips.length]), warnings: opened.warnings }),
      );
    const clip = track.clips[0];
    const out = {
      sameId: clip.id === id,
      grid: project.extension(beatGridsExtension).value.clips[clip.id] ?? null,
      warp: clip.warp ? { mode: clip.warp.mode, markers: clip.warp.markers.map((m) => ({ ...m })) } : null,
      time: clip.time,
      duration: clip.duration,
    };
    project.dispose();
    return out;
  }, ids.clipA);
  const finalGrid = await grid(ids.clipA);
  const live = await clipOf(ids.clipA);
  assert.ok(reopened.grid, "the beat grid is in the saved file");
  assert.deepEqual(reopened.grid.beats, finalGrid.beats);
  assert.deepEqual(reopened.grid.downbeats, finalGrid.downbeats);
  assert.ok(reopened.warp, "the warp is in the saved file");
  assert.equal(reopened.warp.mode, live.warp.mode);
  assert.ok(
    Math.abs(reopened.time - live.time) < 1e-3 && Math.abs(reopened.duration - live.duration) < 1e-3,
    "same place and length in beats after reopening",
  );
  // the file carries the warp as a time map, so compare where each source second plays
  const at = (warp, s) => {
    const m = warp.markers;
    let k = 0;
    while (k < m.length - 2 && m[k + 1].source <= s) k++;
    return m[k].beat + ((s - m[k].source) / (m[k + 1].source - m[k].source)) * (m[k + 1].beat - m[k].beat);
  };
  const drift = Math.max(...finalGrid.beats.map((b) => Math.abs(at(reopened.warp, b) - at(live.warp, b))));
  assert.ok(drift < 0.002, `the reopened warp maps every beat to the same project beat (worst ${drift.toFixed(5)} beats)`);
  console.log(
    "save/reopen: grid",
    reopened.grid.beats.length,
    "beats, warp",
    reopened.warp.markers.length,
    "markers, clip id kept:",
    reopened.sameId,
  );

  // ---- a soft pad (slow swells, no transients): the detection is weak, so warp is off and nothing is touched
  const PAD_SECONDS = 20;
  const pad = await page.evaluate(
    ({ seconds, rate }) => {
      const { project } = window.app;
      const x = new Float32Array(seconds * rate);
      for (let i = 0; i < x.length; i++) {
        const t = i / rate;
        const swell = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 7); // one slow swell every 7 s
        x[i] = (0.25 * swell * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.5 * t) + Math.sin(2 * Math.PI * 330.4 * t))) / 3;
      }
      const tr = project.addTrack("Pad", "audio");
      return { track: tr.id, clip: project.addAudioClip(tr.id, { sampleRate: rate, channels: [x] }, 0).id };
    },
    { seconds: PAD_SECONDS, rate: RATE },
  );
  await open(pad.clip);
  await page.locator('[data-role="beat-analyze"]').click();
  await page
    .locator('[data-role="beat-weak"]:not([hidden])')
    .waitFor({ timeout: 40_000 })
    .catch(async (e) => {
      const g = await grid(pad.clip);
      throw new Error(
        `the pad was not flagged weak: ${JSON.stringify(await page.locator(".wv-beatrow").innerText())} ${g ? g.beats.length : "no"} beats\n${e.message}`,
      );
    });
  console.log("pad row:", JSON.stringify(await page.locator(".wv-beatrow").innerText()));
  const weak = await grid(pad.clip);
  console.log(`pad: ${weak.beats.length} beats found; message:`, await page.locator('[data-role="beat-weak"]').innerText());
  assert.match(await page.locator('[data-role="beat-weak"]').innerText(), /偵測不到穩定的節拍/);
  assert.equal(await page.locator('[data-role="beat-warp"]').isDisabled(), true, "warp is off on a weak detection");
  assert.match((await page.locator('[data-role="beat-warp"]').getAttribute("title")) ?? "", /自動對齊/);
  assert.match(await page.locator('[data-role="beat-status"]').innerText(), /沒有 Warp/, "the status says why the clip was not warped");
  const padBefore = await clipOf(pad.clip);
  await page
    .locator('[data-role="beat-warp"]')
    .click({ force: true })
    .catch(() => {});
  const padStill = await clipOf(pad.clip);
  assert.equal(padStill.stretched, false, "the clip is untouched");
  assert.equal(padStill.warp, null, "the weak analysis left the clip unwarped");
  assert.ok(Math.abs(padStill.duration - padBefore.duration) < 1e-6);

  // ---- tap tempo on the pad sets the tempo by hand: the grid spans the whole clip and warp is allowed
  await tapAt(600, 6); // 100 BPM
  await page.waitForFunction(() => document.querySelector('[data-role="beat-weak"]')?.hidden, null, { timeout: 10_000 });
  const tapped = await grid(pad.clip);
  const clipLen = PAD_SECONDS;
  console.log(
    `pad after tap: ${tapped.beats.length} beats, ${tapped.bpm.toFixed(1)} BPM, spans ${tapped.beats[0].toFixed(2)}-${tapped.beats.at(-1).toFixed(2)} s of ${clipLen}`,
  );
  assert.ok(tapped.beats[0] < 0.7 && tapped.beats.at(-1) > clipLen - 0.7, "the grid covers the whole clip");
  assert.ok(Math.abs(tapped.bpm / 100 - 1) < 0.03, `tapped tempo ~100 (${tapped.bpm})`);
  assert.equal(await page.locator('[data-role="beat-warp"]').isDisabled(), false, "warp is allowed once a tempo is set");
  await page.locator('[data-role="beat-warp"]').click();
  await page.waitForFunction((id) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp, pad.clip);
  const padWarped = await clipOf(pad.clip);
  const want = (PAD_SECONDS * 100) / 120; // the pad's tapped 100 BPM now plays at the song's 120
  const padLen = padWarped.seconds.end - padWarped.seconds.start;
  console.log(`pad warped: ${padLen.toFixed(2)} s (expected about ${want.toFixed(2)})`);
  assert.ok(Math.abs(padLen - (PAD_SECONDS * tapped.bpm) / 120) < 0.5, `the pad changed length by the tempo ratio only (${padLen})`);
  const header = await bpmRead();
  assert.ok(Math.abs(Number(header.split(" ")[0]) - tapped.bpm) < 1, `the header keeps the clip's own tempo after warping (${header})`);
});
