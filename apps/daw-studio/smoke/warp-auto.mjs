// Audio that follows the tempo (issue 129, daw-studio): a rendered 100 BPM drum loop is analysed (Beat This! in a Worker), the clip becomes warped on the
// song's bars, a tempo edit from the transport's tempo field keeps it warped on the same beats while the transport plays, the Warp toggle and its mode go off
// and on (each one undo step), and a marker dragged in the Waveform tab moves that sound in time as one undo step. Runs in Traditional Chinese; `node smoke/warp-auto.mjs en` runs it in
// English. SHOTS_DIR keeps screenshots of the Waveform tab, the toggle and the arrangement in the dark and the light theme.
// Analysis needs apps/daw-studio/public/models/beat_this_small0.onnx; without it the clip is warped with the toggle and that step is reported as skipped.
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { assert, run, studioRoot } from "./lib.mjs";

const lang = process.argv[2] === "en" ? "en" : "zh-Hant";
const L =
  lang === "en"
    ? { toggle: "Warp", stretch: "Stretch", repitch: "Repitch", done: /Warped to the song/, markers: /markers/ }
    : { toggle: "Warp", stretch: "伸縮", repitch: "變調", done: /已對齊專案/, markers: /個標記/ };
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const hasModel = existsSync(resolve(studioRoot, "public/models/beat_this_small0.onnx"));

const BPM = 100;
const OFFSET = 0.5;
const SECONDS = 24;
const RATE = 44100;

await run(
  `warp-auto (${lang})`,
  async ({ newStudio }) => {
    const page = await newStudio({ lang });
    page.setDefaultTimeout(60_000);
    const shot = async (name, locator) => {
      if (!SHOTS) return;
      await page.waitForTimeout(500);
      const path = resolve(SHOTS, `${name}.png`);
      if (locator) await locator.screenshot({ path });
      else await page.screenshot({ path });
    };

    // ---- a drum loop at 100 BPM on a track of its own, as an imported file would arrive
    const ids = await page.evaluate(
      async ({ bpm, offset, seconds, rate }) => {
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
        const beat = 60 / bpm;
        for (let k = 0; offset + k * beat < seconds - 0.5; k++) {
          const at = offset + k * beat;
          const o = ctx.createOscillator();
          o.frequency.setValueAtTime(150, at);
          o.frequency.exponentialRampToValueAtTime(45, at + 0.12);
          o.connect(env(at, 0.28, 0.9));
          o.start(at);
          o.stop(at + 0.3);
          for (const [type, hz, len, level] of k % 2 ? [["bandpass", 1800, 0.18, 0.8]] : []) {
            const s = ctx.createBufferSource();
            s.buffer = noise;
            const f = ctx.createBiquadFilter();
            f.type = type;
            f.frequency.value = hz;
            s.connect(f).connect(env(at, len, level));
            s.start(at);
            s.stop(at + len + 0.05);
          }
          const h = ctx.createBufferSource();
          h.buffer = noise;
          const hp = ctx.createBiquadFilter();
          hp.type = "highpass";
          hp.frequency.value = 7000;
          h.connect(hp).connect(env(at, 0.04, 0.3));
          h.start(at);
          h.stop(at + 0.1);
        }
        const x = (await ctx.startRendering()).getChannelData(0);
        const { project } = window.app;
        const track = project.addTrack("Loop 100", "audio");
        return { track: track.id, clip: project.addAudioClip(track.id, { sampleRate: rate, channels: [x] }, 0).id };
      },
      { bpm: BPM, offset: OFFSET, seconds: SECONDS, rate: RATE },
    );
    const clipOf = () =>
      page.evaluate((id) => {
        const { project } = window.app;
        const c = project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
        return {
          time: c.time,
          duration: c.duration,
          warp: c.warp ? { mode: c.warp.mode, markers: c.warp.markers.map((m) => ({ source: m.source, beat: m.beat })) } : null,
          seconds: project.clipSpanSeconds(c),
        };
      }, ids.clip);
    const waitWarp = (on, mode) =>
      page.waitForFunction(
        ({ id, on, mode }) => {
          const c = window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
          return on ? !!c.warp && (!mode || c.warp.mode === mode) : !c.warp;
        },
        { id: ids.clip, on, mode },
      );
    /** The same warp up to float noise (a warp that was taken off and put on again is computed afresh). */
    const sameWarp = (a, b, message) => {
      assert.equal(a.mode, b.mode, message);
      assert.equal(a.markers.length, b.markers.length, message);
      a.markers.forEach((m, i) =>
        assert.ok(Math.abs(m.beat - b.markers[i].beat) < 1e-6 && Math.abs(m.source - b.markers[i].source) < 1e-6, `${message} (marker ${i})`),
      );
    };
    const undo = () => page.locator('[data-role="undo"]').click();
    const clipEl = page.locator(`.arr-clip.audio[data-clip-id="${ids.clip}"]`);

    // ---- open the clip in the Waveform tab: not warped yet, so the toggle is off and there is no timeline
    await clipEl.click();
    if (!(await page.locator(".wv").count())) await page.locator('[data-dock-tab="wave"]').click();
    const toggle = page.locator('[data-role="warp-toggle"]');
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute("aria-pressed"), "false", "a new clip is not warped");
    assert.equal(await toggle.innerText(), L.toggle);
    assert.equal(await page.locator('[data-role="warp-strip"]').isVisible(), false, "no warp timeline before warping");
    for (const m of ["stretch", "repitch"])
      assert.equal(await page.locator(`[data-role="warp-mode-${m}"]`).isDisabled(), true, "the mode needs a warp");

    // ---- analyse: the clip is warped on the song's bars, in the analysis' own undo step
    if (hasModel) {
      await page.locator('[data-role="beat-analyze"]').click();
      await page.locator('[data-role="beat-bpm"]:not([hidden])').waitFor({ timeout: 90_000 });
      await waitWarp(true, "stretch");
      console.log("analysis warped the clip");
    } else {
      console.log("SKIP analysis (no model file): warping with the toggle instead");
      await toggle.click();
      await waitWarp(true, "stretch");
    }
    const warped = await clipOf();
    assert.equal(warped.warp.mode, "stretch");
    assert.ok(warped.warp.markers.length >= 2, "the warp has markers");
    assert.equal(await clipEl.getAttribute("data-warp"), "stretch", "the arrangement marks the warped clip");
    assert.equal(await page.locator('[data-role="warp-toggle"]').getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator('[data-role="warp-strip"]').isVisible(), true, "the warped timeline shows");
    assert.match(await page.locator('[data-role="warp-meta"]').innerText(), L.markers);
    assert.equal(await page.locator('[data-role="warp-marker"]').count(), warped.warp.markers.length, "one handle per marker");
    if (hasModel) {
      // the first beat of a loop of 100 BPM sits on a bar line of the song
      const bar = await page.evaluate((id) => {
        const { project } = window.app;
        const c = project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
        const b = window.dawApi.warpSourceToBeat(c.warp, 0.5);
        return project.meterMap.beatToBar(b).beatInBar;
      }, ids.clip);
      assert.ok(bar < 1e-6 || Math.abs(bar - Math.round(bar)) < 0.05, `the loop's first beat is on a beat line (${bar})`);
    }
    await page.evaluate(() => (window.app.settings.dockHeight.value = 640)); // tall enough to see the waveform under the rows
    await page.waitForTimeout(300);
    await shot("waveform-warp-markers-dark", undefined);
    await shot("warp-toggle-dark", page.locator(".wv-warprow"));

    // ---- a tempo edit from the transport's tempo field, while playing: the transport keeps playing, the clip stays warped on the same beats
    await page.evaluate(async () => {
      window.app.ws.seek(0);
      await window.app.ws.play();
    });
    await page.waitForFunction(() => window.app.ws.position > 0.3);
    const states = [];
    const watch = setInterval(() => void 0, 1000);
    clearInterval(watch);
    const before = await page.evaluate(() => ({
      position: window.app.ws.position,
      beat: window.app.project.tempoMap.secondsToBeat(window.app.ws.position),
    }));
    await page.locator('[data-counter="bpm"]').click();
    await page.keyboard.type("90");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => Math.round(window.app.project.tempoMap.initialBpm) === 90);
    for (let i = 0; i < 6; i++) {
      states.push(await page.evaluate(() => window.app.ws.transport.state.value));
      await page.waitForTimeout(250);
    }
    assert.deepEqual([...new Set(states)], ["playing"], "the transport keeps playing through the tempo edit");
    const after = await page.evaluate(() => ({
      position: window.app.ws.position,
      beat: window.app.project.tempoMap.secondsToBeat(window.app.ws.position),
    }));
    assert.ok(after.beat > before.beat + 1, `the playhead carried on from its beat (${before.beat.toFixed(2)} -> ${after.beat.toFixed(2)})`);
    const atTempo = await clipOf();
    sameWarp(atTempo.warp, warped.warp, "the clip is still warped, with the same markers");
    assert.ok(
      Math.abs(atTempo.time - warped.time) < 1e-9 && Math.abs(atTempo.duration - warped.duration) < 1e-9,
      "the clip stays on its bars (same beats)",
    );
    const slower = atTempo.seconds.end - atTempo.seconds.start;
    assert.ok(
      Math.abs(slower / (warped.seconds.end - warped.seconds.start) - 120 / 90) < 0.02 || Math.abs(slower - (warped.duration * 60) / 90) < 1e-6,
      "its length in seconds follows the tempo",
    );
    console.log(
      `tempo 90 while playing: ${warped.duration.toFixed(2)} beats = ${slower.toFixed(2)} s, position beat ${before.beat.toFixed(1)} -> ${after.beat.toFixed(1)}`,
    );
    await page.evaluate(() => window.app.ws.pause());
    await page.evaluate(() => (window.app.settings.dockHeight.value = 0));
    await clipEl.scrollIntoViewIfNeeded();
    await shot("arrangement-after-tempo-change-dark", undefined);
    await shot("arrangement-warped-clip-dark", clipEl);
    await page.evaluate(() => (window.app.settings.dockHeight.value = 640));

    // ---- the Warp toggle and its mode, one undo step each
    await toggle.click();
    await waitWarp(false);
    const off = await clipOf();
    assert.ok(Math.abs(off.time - atTempo.seconds.start) < 1e-3, "off keeps the clip where it is in seconds");
    assert.ok(Math.abs(off.duration - slower) < 2e-3, "off keeps its length in seconds");
    assert.equal(await page.locator('[data-role="warp-strip"]').isVisible(), false);
    assert.equal(await clipEl.getAttribute("data-warp"), null);
    await undo();
    await waitWarp(true, "stretch");
    sameWarp((await clipOf()).warp, warped.warp, "undo brings the warp back as it was");
    await page.locator('[data-role="redo"]').click();
    await waitWarp(false);
    await toggle.click();
    await waitWarp(true, "stretch");
    await page.locator(`[data-role="warp-mode-repitch"]`).click();
    await waitWarp(true, "repitch");
    assert.equal(await page.locator('[data-role="warp-mode-repitch"]').innerText(), L.repitch);
    assert.equal(await clipEl.getAttribute("data-warp"), "repitch");
    await undo();
    await waitWarp(true, "stretch");
    assert.equal(await page.locator('[data-role="warp-mode-stretch"]').getAttribute("aria-pressed"), "true");

    // ---- drag a marker in time: that sound moves to another beat, the others stay, one undo step
    const markers = (await clipOf()).warp.markers;
    const index = 1; // the first beat: room on both sides
    const handle = page.locator('[data-role="warp-marker"]').nth(index);
    const box = await handle.boundingBox();
    const face = await page.locator('[data-role="warp-face"]').boundingBox();
    const pxPerBeat = face.width / (await clipOf()).duration;
    // The face cuts off the outer half of a handle at its edge, as the last marker is when no analysis placed more: grab the visible part.
    const start = { x: Math.min(box.x + box.width / 2, face.x + face.width - 4), y: box.y + box.height / 2 };
    const target = 1; // beats later (the snap is a beat)
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + (target * pxPerBeat) / 2, start.y, { steps: 4 });
    await page.mouse.move(start.x + target * pxPerBeat, start.y, { steps: 4 });
    await shot("waveform-marker-drag-dark", page.locator('[data-role="warp-strip"]'));
    sameWarp(
      { mode: "stretch", markers: (await clipOf()).warp.markers },
      { mode: "stretch", markers },
      "nothing is written while the marker is dragged",
    );
    await page.mouse.up();
    await page.waitForFunction(
      ({ id, index, beat }) => {
        const c = window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
        return Math.abs(c.warp.markers[index].beat - beat) > 0.05;
      },
      { id: ids.clip, index, beat: markers[index].beat },
    );
    const moved = (await clipOf()).warp.markers;
    const snap = await page.evaluate(() => window.app.ui.snap.value);
    const delta = moved[index].beat - markers[index].beat;
    console.log(`dragged marker ${index}: +${delta.toFixed(3)} beats (asked for ${target}, snap ${snap})`);
    assert.ok(delta > 0 && Math.abs(delta - target) <= Math.max(snap, 0.1) + 0.01, `the marker moved later by about what was dragged (${delta})`);
    assert.equal(moved[index].source, markers[index].source, "it still marks the same second of the recording");
    moved.forEach((m, i) => {
      if (i !== index) {
        assert.ok(Math.abs(m.beat - markers[i].beat) < 1e-6 && m.source === markers[i].source, `marker ${i} stayed where it was`);
      }
    });
    await undo();
    await page.waitForFunction(
      ({ id, index, beat }) =>
        Math.abs(window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp.markers[index].beat - beat) < 1e-6,
      { id: ids.clip, index, beat: markers[index].beat },
    );
    sameWarp((await clipOf()).warp, warped.warp, "one undo takes the whole drag back");
    await page.locator('[data-role="redo"]').click();
    await page.waitForFunction(
      ({ id, index, beat }) =>
        Math.abs(window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp.markers[index].beat - beat) < 1e-6,
      { id: ids.clip, index, beat: moved[index].beat },
    );
    // a key nudge is one step too
    const nudged = page.locator('[data-role="warp-marker"]').nth(index);
    await nudged.focus();
    await page.keyboard.press("ArrowLeft");
    await page.waitForFunction(
      ({ id, index, beat }) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp.markers[index].beat < beat - 1e-6,
      { id: ids.clip, index, beat: moved[index].beat },
    );
    await undo();
    await page.waitForFunction(
      ({ id, index, beat }) =>
        Math.abs(window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).warp.markers[index].beat - beat) < 1e-6,
      { id: ids.clip, index, beat: moved[index].beat },
    );

    // ---- a marker that would run a segment faster or slower than 4x stops short of it
    const limit = await page
      .locator('[data-role="warp-marker"]')
      .nth(index)
      .evaluate((el) => [Number(el.getAttribute("aria-valuemin")), Number(el.getAttribute("aria-valuemax"))]);
    assert.ok(limit[0] < moved[index].beat && moved[index].beat < limit[1], "the marker sits inside its limits");

    // ---- the audition cursor of the Waveform tab sits on the sound of a warped clip: the clip's recording second, through its markers, not the second into the clip
    const cursor = await page.evaluate(async (id) => {
      const { ws, project } = window.app;
      const clip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
      const track = project.tracks.find((t) => t.clips.some((c) => c.id === id));
      await ws.auditionRange(
        { start: project.tempoMap.beatToSeconds(clip.time), end: project.tempoMap.beatToSeconds(clip.time + Math.min(clip.duration, 16)) },
        { trackIds: [track.id] },
      );
      const rows = [];
      for (let i = 0; i < 8; i++) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        const head = document.querySelector(".wv-wave .ar-playhead");
        const wave = document.querySelector(".wv-wave .ar-wave");
        const pos = ws.auditionPosition();
        if (!pos || !head || head.hidden) continue;
        const source =
          ((head.getBoundingClientRect().left - wave.getBoundingClientRect().left) / wave.getBoundingClientRect().width) * (clip.sourceLength ?? 0);
        // the project second the cursor's recording second plays at: invert the markers
        const m = clip.warp.markers;
        let k = 1;
        while (k < m.length - 1 && m[k].source < source) k++;
        const beat = m[k - 1].beat + ((source - m[k - 1].source) / (m[k].source - m[k - 1].source)) * (m[k].beat - m[k - 1].beat);
        rows.push(pos.seconds - project.tempoMap.beatToSeconds(beat));
      }
      ws.stopRangeAudition();
      return rows;
    }, ids.clip);
    assert.ok(cursor.length >= 4, `the cursor was drawn while the range played (${cursor.length} readings)`);
    // The cursor trails the position by the output latency, the same at every reading: with the second into the clip it would drift by the difference of the two speeds.
    assert.ok(
      Math.max(...cursor) - Math.min(...cursor) < 0.15,
      `the audition cursor holds its distance from the sound: ${cursor.map((x) => x.toFixed(2)).join(" ")}`,
    );
    console.log(
      `audition cursor on the warped clip: distance from the sound ${Math.min(...cursor).toFixed(2)} to ${Math.max(...cursor).toFixed(2)} s over ${cursor.length} readings`,
    );

    // ---- the light theme: the same screens
    await page.evaluate(() => (window.app.settings.theme.value = "canvas"));
    await page.waitForFunction(() => document.documentElement.dataset.theme === "canvas");
    await shot("waveform-warp-markers-light", undefined);
    await shot("warp-toggle-light", page.locator(".wv-warprow"));
    const ink = await page.evaluate(() => {
      const el = document.querySelector('[data-role="warp-marker"]');
      return { marker: getComputedStyle(el).color, face: getComputedStyle(document.querySelector('[data-role="warp-face"]')).backgroundColor };
    });
    assert.notEqual(ink.face, "rgba(0, 0, 0, 0)", "the warped timeline has its own background in the light theme");
    await page.evaluate(() => (window.app.settings.theme.value = "midnight"));
  },
  { budget: 240_000 },
);
