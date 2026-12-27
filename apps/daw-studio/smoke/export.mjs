// Export (ported from daw-demo export-smoke): the sharing notes dialog and the audio-fallback ZIP.
//  - UI: File > Share notes lists what another DAW keeps / loses (and names a plug-in the other side must install)
//  - library: the fallback ZIP has mix + stem entries with CRCs and audible PCM, renders offline (not on the live context), cancels on
//    abort, renders a reopened Filter -> Delay chain and a WebCLAP instrument, and leaves the stems out of a very wide project
import { assert, fileMenu, newEmptySong, openPluginPicker, run } from "./lib.mjs";

await run(
  "export",
  async ({ newStudio }) => {
    const page = await newStudio();

    // ---- the sharing notes dialog on the demo song
    await fileMenu(page, "share.open");
    const demoNotes = await page.locator(".modal").innerText();
    assert.match(demoNotes, /保留|部分保留|會遺失/, "the dialog groups what is kept, partly kept and lost");
    await page.locator(".modal .modal-head button").first().click();
    await page.locator(".modal").waitFor({ state: "detached" });

    // ---- stems export: a real progress bar (renderStems onProgress, 0 -> 1) and Cancel (signal)
    const startStemsExport = async () => {
      await fileMenu(page, "export.open");
      await page.locator('.modal [data-mode="stems"]').click();
      await page.evaluate(() => {
        window.__pct = [];
        const el = document.querySelector('[data-role="export-pct"]');
        new MutationObserver(() => window.__pct.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
      });
      await page.locator('[data-role="export-go"]').click();
    };
    await startStemsExport();
    await page.locator('[data-role="stems-all"]').waitFor({ timeout: 360_000 });
    const fractions = (await page.evaluate(() => window.__pct)).map((s) => parseInt(s, 10)).filter(Number.isFinite);
    assert.ok(fractions.length >= 3, `progress reports along the way: ${fractions}`);
    assert.deepEqual(
      fractions,
      [...fractions].sort((a, b) => a - b),
      "progress never goes backward",
    );
    assert.ok(fractions[0] <= 5 && fractions.at(-1) === 100, `progress runs 0 -> 100: ${fractions}`);
    assert.ok(
      fractions.some((f) => f > 0 && f < 100),
      "an in-between value was shown",
    );
    await page.locator(".modal .modal-head button").first().click();
    await page.locator(".modal").waitFor({ state: "detached" });
    // Cancel mid-render: the bar stops short, the result list never appears
    await startStemsExport();
    await page.waitForFunction(() => window.__pct.some((s) => /^[1-9]\d?%$/.test(s)), null, { timeout: 60_000 });
    await page.locator('[data-role="export-cancel"]').click();
    await page.waitForFunction(() => /取消/.test(document.querySelector('[data-role="export-pct"]').textContent), null, { timeout: 30_000 });
    const afterCancel = await page.evaluate(() => ({ list: !!document.querySelector('[data-role="stem-list"]'), pct: window.__pct.at(-1) }));
    assert.equal(afterCancel.list, false, "a cancelled stems export lists nothing");
    await page.waitForTimeout(500);
    assert.equal(await page.locator('[data-role="stems-all"]').count(), 0);
    await page.keyboard.press("Escape");
    await page.locator(".modal").waitFor({ state: "detached" });
    console.log("stems export: progress", fractions.slice(0, 6).join(","), "...", fractions.at(-1), "and cancel passed");

    // ---- an empty song with the bundled WebCLAP instrument: the dialog names the plug-in the other side needs
    await newEmptySong(page);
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
    await page.locator('[data-dock-tab="devices"]').click();
    await fileMenu(page, "share.open");
    const pluginNotes = await page.locator(".modal").innerText();
    assert.match(pluginNotes, /Oxo Synth2/, "the dialog names the plug-in the other DAW must have");
    assert.match(pluginNotes, /CLAP/, pluginNotes);
    await page.keyboard.press("Escape");
    await page.locator(".modal").waitFor({ state: "detached" });

    const result = await page.evaluate(async () => {
      const Project = window.app.project.constructor;
      const Workspace = window.app.ws.constructor;
      const project = new Project({ title: "Export probe" });
      const track = project.addTrack("Sine", "audio");
      const samples = new Float32Array(4800);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((i * Math.PI * 2 * 440) / 48000) * 0.25;
      const clip = project.addAudioClip(track.id, { sampleRate: 48000, channels: [samples] }, 0);
      const context = new AudioContext({ sampleRate: 48000 });
      const workspace = await Workspace.create(context, project);
      workspace.project.setMasterVolume(0.3);
      project.setAudioClipGainAutomation(clip.id, [
        { time: 0, value: 0.25, shape: "hold" },
        { time: 0.05, value: 1, shape: "hold" },
      ]);
      const report = window.dawApi.portabilityReport(workspace.project, workspace.cells.warnings.value);
      const parts = [];
      const { AudioRecorder } = window.__smoke;
      const originalRecord = AudioRecorder.prototype.record;
      let capture;
      AudioRecorder.prototype.record = function (...args) {
        capture = this;
        return originalRecord.apply(this, args);
      };
      try {
        await window.dawApi.exportAudioFallbackTo(workspace, new WritableStream({ write: (chunk) => parts.push(chunk) }), { tailSeconds: 0.1 });
      } finally {
        AudioRecorder.prototype.record = originalRecord;
      }
      if (!capture) throw new Error("Export did not use the observed recorder.");
      // The export renders offline: it neither plays nor captures on the live context.
      if (!(capture.context instanceof OfflineAudioContext)) throw new Error("Export captured on a live AudioContext.");
      const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
      const view = new DataView(bytes.buffer);
      const entries = [];
      let at = 0;
      while (view.getUint32(at, true) === 0x04034b50) {
        const flags = view.getUint16(at + 6, true);
        const size = view.getUint32(at + 18, true);
        const nameSize = view.getUint16(at + 26, true);
        const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameSize));
        const dataAt = at + 30 + nameSize;
        let peak = 0;
        let earlyPeak = 0;
        if (name.endsWith(".wav"))
          for (let offset = dataAt + 44; offset < dataAt + size; offset += 4) {
            const sample = Math.abs(view.getFloat32(offset, true));
            peak = Math.max(peak, sample);
            if (offset < dataAt + 44 + 0.04 * 48000 * 8) earlyPeak = Math.max(earlyPeak, sample);
          }
        entries.push({ name, flags, crc: view.getUint32(at + 14, true), peak, earlyPeak, size });
        at = dataAt + size;
      }
      const aborted = new AbortController();
      aborted.abort();
      let cancellation;
      try {
        await window.dawApi.exportAudioFallbackTo(workspace, new WritableStream(), { signal: aborted.signal });
      } catch (error) {
        cancellation = error.name;
      }
      const effects = [
        { id: "filter", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 100, q: 0.7 },
        { id: "delay", type: "delay", enabled: true, wet: 1, delayTime: 0.25, feedback: 0 },
      ];
      workspace.project.setTrackEffects(track.id, effects);
      const restored = await window.dawApi.openWorkspace(context, await window.dawApi.saveWorkspace(workspace));
      const reopenedMaster = restored.project.masterVolume;
      let effectOutput;
      try {
        const parts = [];
        await window.dawApi.exportAudioFallbackTo(restored, new WritableStream({ write: (chunk) => parts.push(chunk) }), { tailSeconds: 0.45 });
        const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
        const view = new DataView(bytes.buffer);
        const pcm = 30 + view.getUint16(26, true) + view.getUint16(28, true) + 44;
        const peakBetween = (start, end) => {
          let peak = 0;
          for (let frame = start * 48000; frame < end * 48000; frame++)
            peak = Math.max(peak, Math.abs(view.getFloat32(pcm + frame * 8, true)), Math.abs(view.getFloat32(pcm + frame * 8 + 4, true)));
          return peak;
        };
        effectOutput = {
          effects: restored.project.tracks[0].effects,
          early: peakBetween(0.01, 0.18),
          echo: peakBetween(0.23, 0.4),
        };
      } finally {
        restored.dispose();
        restored.project.dispose();
      }
      workspace.dispose();
      project.dispose();
      await context.close();
      return { entries, report, cancellation, effectOutput, reopenedMaster };
    });
    assert.deepEqual(
      result.entries.map((entry) => entry.name),
      ["mix.wav", "tracks/track1.wav", "manifest.json"],
    );
    assert.ok(result.entries.every((entry) => entry.flags === 0 && entry.crc !== 0));
    assert.equal(result.reopenedMaster, 0.3);
    assert.ok(result.entries[1].peak > 0.15, `stem is silent: ${JSON.stringify(result.entries)}`);
    assert.ok(Math.abs(result.entries[0].peak / result.entries[1].peak - 0.3) < 0.002);
    assert.ok(Math.abs(result.entries[1].earlyPeak / result.entries[1].peak - 0.25) < 0.01, JSON.stringify(result.entries[1]));
    assert.equal(result.cancellation, "AbortError");
    assert.equal(result.report.pluginDependencies.length, 0);
    // Plain clip gain automation is standard DAWproject content now (Points expression="gain"); only stretched or looped clips keep it private.
    assert.ok(!result.report.limitations.some((line) => /gain automation/i.test(line)), JSON.stringify(result.report.limitations));
    assert.ok(result.report.standardContent.includes("audio clip gain and gain automation"), JSON.stringify(result.report.standardContent));
    assert.deepEqual(
      result.effectOutput.effects.map(({ type }) => type),
      ["filter", "delay"],
    );
    assert.equal(result.effectOutput.effects[0].frequency, 100);
    assert.equal(result.effectOutput.effects[1].delayTime, 0.25);
    assert.ok(
      result.effectOutput.early < 0.001 && result.effectOutput.echo > 0.002 && result.effectOutput.echo < 0.025,
      JSON.stringify(result.effectOutput),
    );
    const pluginResult = await page.evaluate(async () => {
      const original = window.app.ws;
      const project = new original.project.constructor({ title: "Plugin export probe" });
      const track = project.addTrack("Synth", "midi");
      const device = original.project.tracks[0].devices[0];
      project.addDevice(track.id, {
        kind: "webclap",
        pluginId: device.pluginId,
        name: device.name,
        vendor: device.vendor,
        version: device.version,
        bundleUrl: device.bundleUrl,
        state: device.state,
      });
      project.addMidiClip(
        track.id,
        {
          duration: 1, // beats: 0.5 s at the project's 120 BPM
          notes: [{ id: "note1", start: 0, duration: 0.8, pitch: 60, velocity: 100 / 127, channel: 0 }],
        },
        0,
      );
      const context = new AudioContext({ sampleRate: 48000 });
      const workspace = await original.constructor.create(context, project, {
        workletUrl: original.options.workletUrl,
        resolveBundle: original.options.resolveBundle,
      });
      const parts = [];
      await window.dawApi.exportAudioFallbackTo(workspace, new WritableStream({ write: (chunk) => parts.push(chunk) }), { tailSeconds: 0.2 });
      const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
      const view = new DataView(bytes.buffer);
      const nameSize = view.getUint16(26, true);
      const size = view.getUint32(18, true);
      const dataAt = 30 + nameSize;
      let peak = 0;
      for (let at = dataAt + 44; at < dataAt + size; at += 4) peak = Math.max(peak, Math.abs(view.getFloat32(at, true)));
      workspace.dispose();
      project.dispose();
      await context.close();
      return { peak };
    });
    assert.ok(pluginResult.peak > 0.01, `WebCLAP fallback is silent: ${JSON.stringify(pluginResult)}`);
    const largeResult = await page.evaluate(async () => {
      const original = window.app.ws;
      const project = new original.project.constructor({ title: "Wide export probe" });
      for (let i = 0; i < 16; i++) project.addTrack(`Track ${i}`, "audio");
      project.addAudioClip(project.tracks[0].id, { sampleRate: 48000, channels: [new Float32Array(4800).fill(0.1)] }, 0);
      const context = new AudioContext({ sampleRate: 48000 });
      const workspace = await original.constructor.create(context, project);
      const parts = [];
      await window.dawApi.exportAudioFallbackTo(workspace, new WritableStream({ write: (chunk) => parts.push(chunk) }), { tailSeconds: 0 });
      const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
      const view = new DataView(bytes.buffer);
      const names = [];
      let manifest;
      for (let at = 0; view.getUint32(at, true) === 0x04034b50; ) {
        const size = view.getUint32(at + 18, true);
        const length = view.getUint16(at + 26, true);
        const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + length));
        const dataAt = at + 30 + length;
        names.push(name);
        if (name === "manifest.json") manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(dataAt, dataAt + size)));
        at = dataAt + size;
      }
      workspace.dispose();
      project.dispose();
      await context.close();
      return { names, omitted: manifest.stemsOmitted };
    });
    assert.deepEqual(largeResult.names, ["mix.wav", "manifest.json"]);
    assert.equal(largeResult.omitted, true);
    console.log("Audio fallback mix/stem ZIP, WebCLAP rendering, portability report and cancellation passed");
    console.log("Reopened Filter → Delay", JSON.stringify(result.effectOutput));
  },
  // rendering every stem of the demo song offline takes about 2.5 minutes on a laptop; its own step allows 6 (stems-all below)
  { budget: 420_000 },
);
