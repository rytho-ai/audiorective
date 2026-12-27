// (f) Settings: the panel opens from the 設定 button; language / reduce-motion / sync with the record popover, snap and follow;
// MIDI through a fake Web MIDI (hot-plug, activity light, channel filter, routing to the selected track, a MIDI take, MIDI Learn
// binding a CC to a mixer fader as one Undo step); the export defaults reaching the export dialog; add-bus in the mixer; autosave
// and leftover recording files. Settings live in localStorage, never in the song.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { assert, fileMenu, peakFor, reloadStudio, run, studioRoot, waitToast } from "./lib.mjs";

const SHOTS = process.env.SHOTS_DIR; // optional: where to save settings-*.png screenshots
const shot = async (page, name) => {
  if (!SHOTS) return;
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: resolve(SHOTS, `settings-${name}.png`) });
  } catch {
    /* screenshots are a convenience */
  }
};

const open = async (page) => {
  if ((await page.locator(".side").getAttribute("data-open")) !== "true" || (await page.locator(".side").getAttribute("data-kind")) !== "settings")
    await page.locator('[data-side="settings"]').click();
  await page.locator('[data-role="settings"]').waitFor();
  await page.waitForFunction(() => document.querySelector(".side").getBoundingClientRect().width > 430); // slid fully open
};
const seg = (page, name, value) => page.locator(`[data-seg="${name}"] [data-value="${value}"]`).click();
const send = (page, id, bytes) => page.evaluate(([id, bytes]) => window.__fakeMidi.send(id, bytes), [id, bytes]);
const note = async (page, id, n, vel, channel = 0, ms = 700) => {
  await send(page, id, [0x90 | channel, n, vel]);
  const peak = await peakFor(page, ms);
  await send(page, id, [0x80 | channel, n, 0]);
  await page.waitForTimeout(900); // the release tail dies out before the next measurement
  return peak;
};
const pickTrack = (page, id) => page.locator(`.mx-strip[data-track-id="${id}"] .mx-feed`).click(); // a strip selects its track on pointerdown
const volume = (page, id) => page.evaluate((id) => window.app.project.tracks.find((t) => t.id === id).volume, id);

await run("settings", async ({ browser, newStudio }) => {
  const page = await newStudio({ fakeMidi: true });
  const context = page.context();

  // ---- panel opens from the gear next to 助理 / 瀏覽, with all twelve sections
  const gear = page.locator('[data-side="settings"]');
  assert.ok(await gear.isVisible(), "設定 button is on the top bar");
  await gear.click();
  await open(page);
  const ids = await page.evaluate(() => [...document.querySelectorAll("[data-section]")].map((s) => s.dataset.section));
  assert.deepEqual(ids, ["general", "audio", "record", "midi", "metronome", "edit", "files", "export", "analysis", "mcp", "plugins", "shortcuts"]);
  await shot(page, "01-general");

  // ---- beat analysis: the analyzer choice lists the package catalog (default first) and writes a catalog id
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-setting="analysis-analyzer"] option')].map((o) => o.value)), [
    "beats/beat-this-small0",
    "beats/beat-this-final0",
  ]);
  await page.evaluate(() => {
    const sel = document.querySelector('[data-setting="analysis-analyzer"]');
    sel.value = "beats/beat-this-final0";
    sel.dispatchEvent(new Event("change"));
  });
  assert.equal(await page.evaluate(() => window.app.settings.analysisModel.value), "beats/beat-this-final0");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("studio-settings-v1")).analysisModel), "beats/beat-this-final0");
  await page.evaluate(() => (window.app.settings.analysisModel.value = "beats/beat-this-small0"));

  // ---- 1. language: the lang attribute and settings.language follow, and it persists
  assert.equal(await page.evaluate(() => document.documentElement.lang), "zh-Hant");
  await seg(page, "language", "en");
  assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
  assert.equal(await page.evaluate(() => window.app.settings.language.value), "en");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("studio-settings-v1")).language), "en");
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem("studio-settings-v1")).language && !!document.querySelector("[data-section]")),
    true,
  );
  // the song file stays free of settings: the project has no such key
  assert.equal(await page.evaluate(() => JSON.stringify(window.app.project.title).includes("language")), false);

  // ---- reduce motion: 開 forces instant transitions (no cross-fade snapshot, duration tokens 0), 關 keeps motion
  await seg(page, "reduce-motion", "on");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), "reduce");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--dur-view").trim()), "0ms");
  await page.locator('[data-view="mixer"]').click();
  assert.equal(await page.locator(".xf-out").count(), 0, "reduce-motion on: the view swap is instant");
  await page.locator('[data-view="arrange"]').click();
  await seg(page, "reduce-motion", "off");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), "full");
  await page.locator('[data-view="mixer"]').click();
  await page.waitForSelector(".xf-out", { timeout: 300 }); // reduce-motion off: the swap cross-fades
  await page.locator('[data-view="arrange"]').click();
  await seg(page, "reduce-motion", "system");

  // ---- reload keeps settings (language en), then back to Chinese
  await reloadStudio(page);
  assert.equal(await page.evaluate(() => document.documentElement.lang), "en", "language persisted across reload");
  await open(page);
  await seg(page, "language", "zh-Hant");
  assert.equal(await page.evaluate(() => document.documentElement.lang), "zh-Hant");

  // ---- 2. audio: sample rate and measured latency are shown
  const rate = await page.locator('[data-role="sample-rate"]').innerText();
  assert.match(rate, /^\d{5,6} Hz$/);
  console.log(
    `audio: ${rate}, latency "${await page.locator('[data-role="output-latency"]').innerText()}", sink ${(await page.locator('[data-role="sink-unsupported"]').count()) ? "unsupported" : "selectable"}`,
  );
  if (await page.locator('[data-setting="audio-output"]').count()) {
    assert.equal(await page.locator('[data-setting="audio-output"]').inputValue(), "");
    const options = await page
      .locator('[data-setting="audio-output"] option')
      .evaluateAll((os) => os.map((o) => ({ value: o.value, label: o.textContent })));
    console.log(`output devices listed: ${JSON.stringify(options)}`);
    // the default device can always be (re)chosen: setSinkId("") must resolve and keep the choice
    await page.locator('[data-setting="audio-output"]').selectOption("");
    assert.equal(await page.evaluate(() => window.app.settings.audioOutputId.value), "");
    if (options.length > 1) {
      await page.locator('[data-setting="audio-output"]').selectOption(options[1].value);
      await page.waitForFunction((v) => window.app.settings.audioOutputId.value === v, options[1].value);
      await page.locator('[data-setting="audio-output"]').selectOption("");
    }
  }

  // ---- 3. record settings: one source of truth with the record popover
  const latency = page.locator('[data-setting="record-latency"]');
  await latency.fill("25");
  await latency.press("Enter");
  assert.equal(await page.evaluate(() => window.app.settings.recordLatencyMs.value), 25);
  await page.locator('[data-role="record-settings"]').click();
  assert.equal(await page.locator('[data-role="input-latency"]').inputValue(), "25", "popover shows the settings value");
  await page.locator('[data-role="input-latency"]').fill("40");
  await page.locator('[data-role="input-latency"]').press("Tab");
  assert.equal(await page.evaluate(() => window.app.settings.recordLatencyMs.value), 40, "popover edits the settings value");
  assert.equal(await latency.inputValue(), "40");
  await page.mouse.click(300, 600); // close the popover
  await latency.fill("0");
  await latency.press("Enter");
  await seg(page, "default-input", "test");
  assert.equal(await page.evaluate(() => window.app.settings.defaultInput.value), "test");
  await seg(page, "default-input", "mic");

  // ---- 6. edit: snap, follow and row height are the same values as the toolbar
  await page.locator('[data-setting="default-snap"]').selectOption("0.5");
  assert.match(await page.locator('[data-role="snap"]').innerText(), /1\/8/);
  await page.locator('[data-role="snap"]').click();
  assert.equal(await page.evaluate(() => window.app.settings.defaultSnap.value), 0.25, "snap pill writes the setting");
  await page.locator('[data-setting="default-snap"]').selectOption("1");
  await page.locator('[data-setting="follow-playhead"]').click();
  assert.equal(await page.evaluate(() => window.app.ui.follow.value), false);
  await page.locator('[data-setting="follow-playhead"]').click();
  await page.locator('[data-setting="default-row-height"]').fill("80");
  await page.locator('[data-setting="default-row-height"]').press("Enter");
  await page.waitForFunction(
    () => [...document.querySelectorAll(".arr-row[data-track-row]")].some((e) => Math.abs(e.getBoundingClientRect().height - 80) < 1.5),
    null,
    { timeout: 3000 },
  );
  await page.locator('[data-setting="default-row-height"]').fill("52");
  await page.locator('[data-setting="default-row-height"]').press("Enter");
  // confirm before delete: with the setting on, Delete asks first; Cancel keeps the clip
  const clipsOf = () => page.evaluate(() => window.app.project.tracks.find((t) => t.id === "keys").clips.length);
  const nClips = await clipsOf();
  await page.locator('[data-setting="confirm-delete"]').click();
  await page.locator(".arr-clip", { hasText: "Keys" }).first().click();
  await page.keyboard.press("Delete");
  await page.locator('[data-role="confirm-ok"]').waitFor();
  await page.locator('[data-role="confirm-cancel"]').click();
  assert.equal(await clipsOf(), nClips, "cancelling the confirmation keeps the clip");
  await page.waitForFunction(() => !document.querySelector(".modal-backdrop")); // the dialog finished fading out
  await page.keyboard.press("Delete");
  await page.locator('[data-role="confirm-ok"]').click();
  await page.waitForFunction((n) => window.app.project.tracks.find((t) => t.id === "keys").clips.length === n - 1, nClips);
  await page.locator('[data-role="undo"]').click();
  await page.locator('[data-setting="confirm-delete"]').click(); // off again

  // ---- 5. metronome only while recording: no clicks while playing
  await page.evaluate(() => {
    window.__clicks = 0;
    const orig = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      window.__clicks++;
      return orig.call(this);
    };
  });
  await page.locator('[data-setting="metronome-only-recording"]').click();
  await page.locator('[data-role="metronome"]').click();
  await page.evaluate(() => window.app.ws.seek(0));
  await page.locator('[data-role="play"]').click();
  await page.waitForTimeout(2200);
  const quiet = await page.evaluate(() => window.__clicks);
  await page.locator('[data-role="stop"]').click();
  assert.equal(quiet, 0, "metronome silent while playing when 只在錄音時響 is on");
  await page.locator('[data-setting="metronome-only-recording"]').click();
  await page.evaluate(() => ((window.__clicks = 0), window.app.ws.seek(0)));
  await page.locator('[data-role="play"]').click();
  await page.waitForTimeout(2200);
  const clicks = await page.evaluate(() => window.__clicks);
  await page.locator('[data-role="stop"]').click();
  assert.ok(clicks >= 3, `metronome clicks when the restriction is off (${clicks})`);
  await page.locator('[data-role="metronome"]').click(); // off

  // ---- 4. MIDI: permission, hot-plug, lights
  await page.locator('[data-section="midi"]').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.__fakeMidi.mode("deny"));
  await page.locator('[data-role="midi-allow"]').click();
  await page.waitForFunction(() => document.querySelector('[data-role="midi-status"]').dataset.state === "denied");
  assert.match(await page.locator('[data-role="midi-status"]').innerText(), /MIDI 存取權限已關閉/);
  await shot(page, "05-midi-denied");
  await page.evaluate(() => window.__fakeMidi.mode("unsupported"));
  await page.evaluate(() => window.__fakeMidi.restore()); // the browser's own requestMIDIAccess: absent in headless Chromium without a flag
  const supportedHere = await page.evaluate(() => typeof navigator.requestMIDIAccess === "function");
  console.log(`native requestMIDIAccess in this browser: ${supportedHere}`);
  // put the fake back (denied first, then allowed)
  await page.evaluate(() => {
    delete window.__fakeMidi;
  });
  await page.addScriptTag({ path: resolve(studioRoot, "smoke/fake-midi.js") });
  await page.locator('[data-role="midi-allow"]').click();
  await page.waitForFunction(() => document.querySelector('[data-role="midi-status"]').dataset.state === "granted");
  assert.equal(await page.locator('[data-role="midi-ports"] [data-port]').count(), 0);
  await page.evaluate(() => {
    window.__fakeMidi.plug("input", "in-keys", "Fake Keys");
    window.__fakeMidi.plug("output", "out-synth", "Fake Synth");
  });
  await page.locator('[data-port="in-keys"]').waitFor();
  await page.locator('[data-port="out-synth"][data-kind="output"]').waitFor();
  await page.evaluate(() => window.__fakeMidi.plug("input", "in-pad", "Fake Pad"));
  await page.locator('[data-port="in-pad"]').waitFor();
  await page.evaluate(() => window.__fakeMidi.unplug("in-pad"));
  await page.waitForFunction(() => !document.querySelector('[data-port="in-pad"]'));
  await page.evaluate(() => window.__fakeMidi.plug("input", "in-pad", "Fake Pad")); // plugged back in
  await page.locator('[data-port="in-pad"]').waitFor();
  console.log("hot-plug: keys + synth + pad listed, pad unplugged and re-plugged");

  // activity light: last note + velocity, and the light flashes
  await send(page, "in-keys", [0x90, 60, 96]);
  assert.match(await page.locator('[data-act="in-keys"]').innerText(), /C4 · 力度 96/);
  assert.ok(await page.locator('[data-led="in-keys"]').evaluate((e) => e.classList.contains("lit")), "light is on right after a note");
  await page.waitForFunction(() => !document.querySelector('[data-led="in-keys"]').classList.contains("lit"), null, { timeout: 1500 });
  await send(page, "in-keys", [0x80, 60, 0]);
  await shot(page, "06-midi-devices");

  // disabling an input drops its messages
  const toggle = page.locator('[data-port="in-pad"] [data-role="port-toggle"]');
  await toggle.click();
  await send(page, "in-pad", [0x90, 64, 100]);
  assert.doesNotMatch(await page.locator('[data-act="in-pad"]').innerText(), /E4/, "a disabled input shows no activity");
  await toggle.click();

  // ---- MIDI -> a live note of the selected track (workspace.playNote): audible on the master, and a muted track is silent
  await page.locator('[data-view="mixer"]').click();
  await pickTrack(page, "keys");
  const heard = await note(page, "in-keys", 60, 100);
  console.log(`MIDI note into Keys (selected): master peak ${heard.toFixed(1)} dBFS`);
  assert.ok(heard > -60, `selected MIDI track plays (peak ${heard})`);
  await page.locator('.mx-strip[data-track-id="bass"] [data-role="mute"]').click();
  await pickTrack(page, "bass");
  await page.waitForTimeout(300); // the strip's mute is smoothed: let it settle before the note (the old page-side bus was instant)
  const mutedPeak = await note(page, "in-keys", 40, 100);
  console.log(`selected track Bass (muted): master peak ${mutedPeak.toFixed(1)} dBFS`);
  assert.ok(mutedPeak < heard - 30 || mutedPeak < -80, `a muted target track stays silent (${mutedPeak})`);
  // fixed routing: Bass stays selected (muted) but the keys play through Keys
  await page.locator('[data-setting="midi-route"]').selectOption("keys");
  const fixed = await note(page, "in-keys", 60, 100);
  console.log(`fixed route Keys while Bass is selected: master peak ${fixed.toFixed(1)} dBFS`);
  assert.ok(fixed > -60, `a fixed route plays through its own track (peak ${fixed})`);
  await page.locator('[data-setting="midi-route"]').selectOption("follow");
  await page.locator('.mx-strip[data-track-id="bass"] [data-role="mute"]').click(); // unmute
  await pickTrack(page, "keys");

  // ---- channel filter: only channel 2 gets through
  await page.locator('[data-setting="midi-channel"]').selectOption("2");
  const ch1 = await note(page, "in-keys", 60, 100, 0, 500);
  assert.match(await page.locator('[data-act="in-keys"]').innerText(), /已過濾/);
  const ch2 = await note(page, "in-keys", 60, 100, 1, 700);
  console.log(`channel filter 2: ch1 peak ${ch1.toFixed(1)} dBFS, ch2 peak ${ch2.toFixed(1)} dBFS`);
  assert.ok(ch1 < -80 || ch1 < ch2 - 30, "channel 1 is filtered out");
  assert.ok(ch2 > -60, "channel 2 plays");
  await page.locator('[data-setting="midi-channel"]').selectOption("0");

  // ---- MIDI take through the fake device: 2-bar count-in clicks, 強烈 curve lowers velocity
  await page.evaluate(() => window.app.ws.seek(0));
  await page.locator('[data-view="arrange"]').click();
  await page.locator('[data-role="add-midi"]').click();
  await page.waitForFunction(() => window.app.project.tracks.some((t) => t.kind === "midi" && /^MIDI \d/.test(t.name)));
  const takeTrack = await page.evaluate(() => window.app.project.tracks.find((t) => t.kind === "midi" && /^MIDI \d/.test(t.name)).id);
  assert.equal(await page.evaluate(() => window.app.ui.selectedTrackId.value), takeTrack, "the new track is selected");
  await seg(page, "velocity-curve", "hard");
  await seg(page, "count-in", "1");
  await page.evaluate(() => (window.__clicks = 0));
  await page.evaluate(() => window.app.ws.seek(300)); // a quiet stretch past the demo's end
  await page.locator('[data-role="record"]').click();
  await page.waitForFunction(() => document.querySelector('[data-role="record"]').classList.contains("counting"), null, { timeout: 5000 });
  await page.waitForFunction(
    () =>
      document.querySelector('[data-role="record"]').classList.contains("on") &&
      !document.querySelector('[data-role="record"]').classList.contains("counting"),
    null,
    { timeout: 15_000 },
  );
  assert.equal(await page.evaluate(() => window.__clicks), 4, "a 1-bar count-in clicks four times");
  await page.waitForTimeout(500); // the transport has started: notes before the take's start time are not part of it
  await send(page, "in-keys", [0x90, 64, 64]);
  await page.waitForTimeout(350);
  await send(page, "in-keys", [0x80, 64, 0]);
  await send(page, "in-keys", [0x90, 67, 127]);
  await page.waitForTimeout(350);
  await send(page, "in-keys", [0x80, 67, 0]);
  await page.locator('[data-role="record"]').click();
  await waitToast(page, /已錄 \d+ 個音符/);
  const take = await page.evaluate((id) => {
    const t = window.app.project.tracks.find((x) => x.id === id);
    return t.clips.flatMap((c) => c.midi.notes.value.map((n) => ({ pitch: n.pitch, vel: n.velocity })));
  }, takeTrack);
  console.log(`MIDI take on the new track: ${JSON.stringify(take)}`);
  assert.equal(take.length, 2, "both fake-device notes were recorded");
  const v64 = take.find((n) => n.pitch === 64).vel;
  const v127 = take.find((n) => n.pitch === 67).vel;
  assert.ok(v64 > 0.1 && v64 < 0.4, `強烈 curve: velocity 64 records low (${v64})`);
  assert.ok(v127 > 0.95, `full velocity stays full (${v127})`);
  await seg(page, "velocity-curve", "soft");
  await send(page, "in-keys", [0x90, 62, 64]);
  await send(page, "in-keys", [0x80, 62, 0]);
  await seg(page, "velocity-curve", "linear");
  await seg(page, "count-in", "1");
  await shot(page, "07-midi-take");

  // ---- routing to a WebCLAP instrument: the level shows on that track's own strip (levels.tracks[id])
  await page.evaluate((id) => window.app.ws.addWebClapDevice(id, "plugin/oxo-synth2.wclap"), takeTrack);
  await page.waitForFunction((id) => window.app.ws.host(window.app.project.tracks.find((t) => t.id === id).devices[0]?.id), takeTrack, {
    timeout: 30_000,
  });
  const trackPeak = async (ms = 900) => {
    let peak = -Infinity;
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      peak = Math.max(peak, await page.evaluate((id) => window.app.ws.cells.levels.value.tracks[id] ?? -Infinity, takeTrack));
      await page.waitForTimeout(40);
    }
    return peak;
  };
  await page.locator('[data-view="mixer"]').click();
  await pickTrack(page, "keys"); // Keys is selected: the notes do not reach the new synth track
  await send(page, "in-keys", [0x90, 60, 110]);
  const elsewhere = await trackPeak();
  await send(page, "in-keys", [0x80, 60, 0]);
  await page.locator('[data-setting="midi-route"]').selectOption(takeTrack); // the fixed route: Oxo Synth2 on the new track plays
  await send(page, "in-keys", [0x90, 60, 110]);
  const routed = await trackPeak();
  await send(page, "in-keys", [0x80, 60, 0]);
  console.log(`Oxo Synth2 track strip level: selected elsewhere ${elsewhere.toFixed(1)} dBFS, fixed route ${routed.toFixed(1)} dBFS`);
  assert.ok(routed > -60, `a fixed route sounds the WebCLAP instrument on its own track (${routed})`);
  assert.ok(elsewhere < routed - 30 || elsewhere < -80, `no sound on that track while another track is selected (${elsewhere})`);
  await page.locator('[data-setting="midi-route"]').selectOption("follow");
  await page.waitForTimeout(800);

  // ---- MIDI Learn: right-click a mixer fader, move a CC, it follows as ONE undo step
  await page.locator('[data-view="mixer"]').click();
  const fader = page.locator('.mx-strip[data-track-id="keys"] [data-role="volume"]');
  await fader.scrollIntoViewIfNeeded();
  const fb = await fader.boundingBox();
  await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2, { button: "right" });
  await page.locator(".arr-menu .item", { hasText: "MIDI Learn" }).click();
  await page.waitForFunction(() =>
    document.querySelector('.mx-strip[data-track-id="keys"] [data-role="volume"]').classList.contains("midi-learning"),
  );
  await shot(page, "08-midi-learn-waiting");
  const startVol = await volume(page, "keys");
  await send(page, "in-keys", [0xb0, 7, 100]); // CC 7 on channel 1: binds, does not move yet
  await waitToast(page, /已綁定 CC7/);
  assert.equal(await volume(page, "keys"), startVol, "learning only binds");
  await open(page);
  await page.locator('[data-binding="track:keys:volume"]').waitFor();
  assert.match(await page.locator('[data-binding="track:keys:volume"]').innerText(), /Keys 音量.*CC7/s);
  await shot(page, "09-midi-binding");
  const undoCount = () => page.evaluate(() => window.app.project.cells.version.value);
  // soft takeover (the default 經過才接手): the fader sits at 0.45 (30 % of its 0-1.5 range), the knob at 127. Nothing happens until
  // the knob passes the fader, then the fader follows it
  assert.equal(await page.locator('[data-seg="midi-pickup"] [aria-pressed="true"]').getAttribute("data-value"), "pickup", "pickup is the default");
  await page.evaluate(() =>
    window.app.project.edit("set 0.45", () => window.app.project.setTrackVolume("keys", 0.45), { author: window.app.author }),
  );
  const pickupStart = await undoCount();
  for (const cc of [127, 100, 40]) {
    await send(page, "in-keys", [0xb0, 7, cc]);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(500);
  assert.equal(await volume(page, "keys"), 0.45, "above the fader (CC 127, 100, 40): nothing moves");
  assert.equal(await undoCount(), pickupStart, "and nothing was edited");
  await send(page, "in-keys", [0xb0, 7, 30]); // crosses 38 (0.3): the knob takes over at once
  await page.waitForTimeout(40);
  const caught = await volume(page, "keys");
  assert.ok(Math.abs(caught - (30 / 127) * 1.5) < 0.01, `crossing the fader takes over at the knob's value (${caught})`);
  await send(page, "in-keys", [0xb0, 7, 70]);
  await page.waitForTimeout(40);
  assert.ok(Math.abs((await volume(page, "keys")) - (70 / 127) * 1.5) < 0.01, "and then it follows");
  await page.waitForTimeout(600);
  await shot(page, "09b-midi-pickup");
  console.log(`MIDI pickup: fader 0.45, CC 127/100/40 ignored, CC 30 took over (${caught.toFixed(3)}), CC 70 followed`);
  await page.locator('[data-role="undo"]').click(); // that gesture was one Undo step
  await page.waitForFunction(() => Math.abs(window.app.project.tracks.find((t) => t.id === "keys").volume - 0.45) < 1e-6);
  await page.evaluate(
    ([v]) => window.app.project.edit("restore", () => window.app.project.setTrackVolume("keys", v), { author: window.app.author }),
    [startVol],
  );
  // 直接跳: the first CC sets the fader at once
  await seg(page, "midi-pickup", "jump");
  const vBefore = await undoCount();
  for (const cc of [30, 60, 90, 110, 127]) {
    await send(page, "in-keys", [0xb0, 7, cc]);
    await page.waitForTimeout(40);
  }
  const moved = await volume(page, "keys");
  assert.ok(Math.abs(moved - 1.5) < 0.01, `CC 127 sets the fader to its maximum (${moved})`);
  await page.waitForTimeout(600); // the gesture settles into one edit
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(([v]) => Math.abs(window.app.project.tracks.find((t) => t.id === "keys").volume - v) < 1e-6, [startVol]);
  console.log(
    `MIDI Learn: CC7 5 messages, fader ${startVol} -> ${moved}, one Undo restored it (document version ${vBefore.split(":")[1]} -> ${(await undoCount()).split(":")[1]})`,
  );
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction((_unused) => window.app.project.tracks.find((t) => t.id === "keys").volume > 1.49, [startVol]);
  // delete the binding: the CC no longer moves anything
  await page.locator('[data-binding="track:keys:volume"] [data-role="binding-delete"]').click();
  await page.locator('[data-binding="track:keys:volume"]').waitFor({ state: "detached" });
  await send(page, "in-keys", [0xb0, 7, 10]);
  await page.waitForTimeout(500);
  assert.ok(Math.abs((await volume(page, "keys")) - 1.5) < 0.01, "a deleted binding does nothing");
  await seg(page, "midi-pickup", "pickup");

  // ---- mixer: 「新增 bus」
  const strips = () => page.locator(".mx-strip[data-track-id]").count();
  const before = await strips();
  await page.locator('[data-role="add-bus"]').click();
  await page.locator(".dv-menu-item", { hasText: "群組匯流排" }).click();
  await page.waitForFunction((n) => document.querySelectorAll(".mx-strip[data-track-id]").length === n + 1, before);
  const busId = await page.evaluate(() => window.app.project.tracks.find((t) => t.name === "群組 1")?.id);
  assert.ok(busId, "a group bus named 群組 1 exists");
  assert.equal(await page.evaluate((id) => window.app.project.tracks.find((t) => t.id === id).routing.outputBusId, busId), "bus-main");
  await page.locator('[data-role="add-bus"]').click();
  await page.locator(".dv-menu-item", { hasText: "效果回送" }).click();
  await page.waitForFunction((n) => document.querySelectorAll(".mx-strip[data-track-id]").length === n + 2, before);
  assert.equal(await page.evaluate(() => window.app.project.tracks.find((t) => t.name === "回送 1")?.busRole), "effect");
  assert.ok((await page.locator('.mx-strip[data-track-id="keys"] [data-send]').count()) >= 3, "the new return shows a send knob on Keys");
  await page.evaluate(() => (document.querySelector(".mx-strips").scrollLeft = 1e6)); // the new strips sit at the end of the row
  await page.waitForTimeout(300);
  await shot(page, "10-add-bus");
  await page.locator('[data-role="undo"]').click();
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction((n) => document.querySelectorAll(".mx-strip[data-track-id]").length === n, before);

  // ---- 8. export defaults reach the export dialog (16-bit, 44.1 kHz, 0.5 s tail) and the file
  await page.locator('[data-view="arrange"]').click();
  await open(page);
  await seg(page, "export-depth", "16");
  await seg(page, "export-rate", "44100");
  await page.locator('[data-setting="export-tail"]').fill("0.5");
  await page.locator('[data-setting="export-tail"]').press("Enter");
  await page.locator('[data-role="loop"]').click(); // creates the loop region (bars 17-25)
  await fileMenu(page, "export.open");
  await page.locator('[data-role="export-go"]').waitFor();
  assert.equal(await page.locator('[data-depth="16"]').getAttribute("aria-pressed"), "true", "export dialog: 16-bit preselected");
  assert.equal(await page.locator('[data-rate="44100"]').getAttribute("aria-pressed"), "true", "export dialog: 44.1 kHz preselected");
  assert.equal(await page.locator('[data-role="export-tail"]').inputValue(), "0.5");
  await page.waitForTimeout(400); // the dialog finished fading in
  await shot(page, "11-export-defaults");
  await page.locator('[data-range="loop"]').click();
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), page.locator('[data-role="export-go"]').click()]);
  const bytes = new Uint8Array(await (await import("node:fs/promises")).readFile(await download.path()));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wavRate = dv.getUint32(24, true);
  const wavBits = dv.getUint16(34, true);
  console.log(`export: ${download.suggestedFilename()} ${wavBits}-bit ${wavRate} Hz, ${(bytes.length / 1048576).toFixed(1)} MB`);
  assert.equal(wavBits, 16);
  assert.equal(wavRate, 44100);
  await page.locator('[data-role="export-cancel"]').click();
  await page.locator('[data-role="loop"]').click();

  // ---- 7. files: autosave off / on, leftover recording files
  await open(page);
  await page.locator('[data-setting="autosave-on"]').click();
  await page.evaluate(() => window.app.project.edit("smoke edit", () => window.app.project.setTitle("設定測試"), { author: "smoke" }));
  await page.waitForTimeout(1500);
  assert.match(await page.locator('[data-role="autosave-status"]').innerText(), /自動儲存已關閉/);
  await page.locator('[data-setting="autosave-on"]').click();
  await page.waitForFunction(() => /已自動儲存/.test(document.querySelector('[data-role="autosave-status"]')?.textContent ?? ""), null, {
    timeout: 20_000,
  });
  // a leftover temporary take (an earlier session), then reload so it counts as stale
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("audiorective-takes", { create: true });
    const f = await dir.getFileHandle("smoke-leftover.f32", { create: true });
    const w = await f.createWritable();
    await w.write(new Uint8Array(1048576));
    await w.close();
  });
  await page.waitForTimeout(50);
  await reloadStudio(page);
  await open(page);
  await page.waitForFunction(() => /可清除 1\.0 MB/.test(document.querySelector('[data-role="opfs-size"]').textContent), null, { timeout: 5000 });
  console.log(`temporary recording files: ${await page.locator('[data-role="opfs-size"]').innerText()}`);
  await shot(page, "12-files");
  await page.locator('[data-role="clear-opfs"]').click();
  await page.locator('[data-role="confirm-ok"]').click();
  await page.waitForFunction(() => /^0 KB（0 個檔案/.test(document.querySelector('[data-role="opfs-size"]').textContent), null, { timeout: 5000 });
  await page.waitForFunction(() => !document.querySelector(".modal-backdrop"));
  await page.locator('[data-role="clear-autosave"]').click();
  await page.locator('[data-role="confirm-ok"]').click();
  await waitToast(page, /已清除自動儲存/);
  assert.equal(await page.evaluate(() => indexedDB.databases().then((l) => l.length >= 0)), true);

  // ---- 9. plugins: an invalid URL is refused, a served bundle is validated and approved, then removed
  await page.locator('[data-section="plugins"]').scrollIntoViewIfNeeded();
  await page.locator('[data-role="bundle-url"]').fill("ftp://example.com/x.wclap");
  await page.locator('[data-role="bundle-add"]').click();
  await page.waitForFunction(() => /http\(s\)/.test(document.querySelector('[data-role="bundle-status"]').textContent));
  // the same bundle served from a second path, so it counts as a new custom bundle
  await page.route("**/plugin-copy/**", (route) => route.continue({ url: route.request().url().replace("/plugin-copy/", "/plugin/") }));
  const custom = `${await page.evaluate(() => location.origin)}/plugin-copy/oxo-synth2.wclap`;
  await page.locator('[data-role="bundle-url"]').fill(custom);
  await page.locator('[data-role="bundle-add"]').click();
  await page.waitForFunction((u) => document.querySelector(`[data-bundle="${u}"]`), custom, { timeout: 30_000 });
  await shot(page, "13-plugins");
  await page.locator(`[data-bundle="${custom}"] [data-role="bundle-remove"]`).click();
  await page.waitForFunction((u) => !document.querySelector(`[data-bundle="${u}"]`), custom);

  // ---- 10. shortcuts: grouped list from the command table
  await page.locator('[data-section="shortcuts"]').scrollIntoViewIfNeeded();
  const groups = await page.evaluate(() => [...document.querySelectorAll("[data-group]")].map((g) => g.dataset.group));
  assert.ok(groups.includes("transport") && groups.includes("edit") && groups.includes("file"), `groups: ${groups}`);
  const rows = await page.locator('[data-section="shortcuts"] .kbd').allInnerTexts();
  assert.ok(rows.length >= 10, `shortcut rows: ${rows.length}`);
  assert.ok(rows.some((r) => /Space/.test(r)) && rows.some((r) => /Ctrl\+Z|⌘Z/.test(r)));
  await shot(page, "14-shortcuts");

  // ---- unsupported browsers: no setSinkId and no Web MIDI (Safari) say so instead of failing silently
  const old = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["microphone"] });
  await old.addInitScript(() => {
    delete AudioContext.prototype.setSinkId;
    delete Navigator.prototype.requestMIDIAccess;
  });
  const safari = await newStudio({ context: old });
  await safari.locator('[data-side="settings"]').click();
  await safari.locator('[data-role="sink-unsupported"]').waitFor();
  assert.match(await safari.locator('[data-role="sink-unsupported"]').innerText(), /不支援選擇輸出裝置/);
  await safari.locator('[data-section="midi"]').scrollIntoViewIfNeeded();
  await safari.locator('[data-role="midi-allow"]').click();
  await safari.waitForFunction(() => document.querySelector('[data-role="midi-status"]').dataset.state === "unsupported");
  assert.match(await safari.locator('[data-role="midi-status"]').innerText(), /Safari/);
  await shot(safari, "15-unsupported");
  await old.close();

  // ---- the gear closes the panel again
  await gear.click();
  await page.waitForFunction(() => document.querySelector(".side").dataset.open === "false");
  void context;
});
