// WebCLAP multi-device (ported from daw-demo webclap-bundle-smoke): a two-plug-in bundle (Signalsmith Basics) added by URL.
//  - UI: a bad CLAP ID is refused with a message and adds nothing; the right ID adds the Frequency Shifter, its mix knob reaches the host,
//    remove takes it away again
//  - library: Host.load by id / index (and the errors for a missing id / index), a send-bus effect shifting a 440 Hz tone to 490 Hz,
//    the plug-in's state saved immediately on a parameter change, and the same sound after save + reopen
// Needs the bundle's module.wasm: set DAW_WEBCLAP_EFFECT_WASM=/path/to/module.wasm (from the WebCLAP examples Signalsmith Basics bundle).
// Without it the check prints SKIP and exits 0.
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { assert, run, waitToast } from "./lib.mjs";

const input = process.env.DAW_WEBCLAP_EFFECT_WASM;
if (!input) {
  console.log("SKIP webclap: set DAW_WEBCLAP_EFFECT_WASM to the Signalsmith Basics module.wasm to run it");
  process.exit(0);
}
const wasm = resolve(input);
await access(wasm);

await run("webclap", async ({ newStudio }) => {
  const page = await newStudio();
  await page.route("**/fixtures/signalsmith.wclap/module.wasm", (route) => route.fulfill({ path: wasm, contentType: "application/wasm" }));
  const uiTrack = await page.evaluate(() => window.app.project.tracks.find(({ kind }) => kind === "audio").id);
  await page.locator(`.arr-row[data-track-row="${uiTrack}"] .arr-clip`).first().click();
  await page.locator('[data-dock-tab="devices"]').click();
  await page.locator('[data-role="plugin-open-picker"]').click();
  await page.getByLabel("Bundle URL", { exact: true }).fill("/fixtures/signalsmith.wclap");
  const idField = page.getByLabel("CLAP ID", { exact: true });
  const submit = page.locator('[data-role="plugin-add"]');
  await idField.fill("missing.descriptor");
  await submit.click();
  await waitToast(page, /no plug-in with ID/);
  assert.equal(
    await page.evaluate((id) => window.app.project.tracks.find((track) => track.id === id).devices.length, uiTrack),
    0,
    "a bad ID adds nothing",
  );
  await idField.fill("uk.co.signalsmith.basics.freq-shifter");
  await submit.click();
  await page.waitForFunction(
    (id) =>
      window.app.project.tracks.find((track) => track.id === id).devices.length === 1 &&
      window.app.ws.host(window.app.project.tracks.find((track) => track.id === id).devices[0].id),
    uiTrack,
    { timeout: 30_000 },
  );
  await page.evaluate((id) => {
    const device = window.app.project.tracks.find((track) => track.id === id).devices[0];
    window.__Host = window.app.ws.host(device.id).constructor;
  }, uiTrack);
  const card = page.locator(".dv-plugin").filter({ hasText: /Frequency Shifter/i });
  await card.waitFor();
  // the parameters tab shows the mix knob; End puts a slider at its maximum
  const mix = card.getByRole("slider", { name: "mix", exact: true });
  await mix.focus();
  await page.keyboard.press("End");
  await page.waitForFunction((id) => {
    const { project, ws } = window.app;
    const device = project.tracks.find((track) => track.id === id).devices[0];
    const host = ws.host(device.id);
    const info = host.parameterInfo.find(({ name }) => name === "mix");
    return host.params[String(info.id)].value === 1;
  }, uiTrack);
  await card.locator('[data-role="plugin-remove"]').click();
  await page.waitForFunction(
    (id) => window.app.project.tracks.find((track) => track.id === id).devices.length === 0 && !window.app.ws.cells.needsSync.value,
    uiTrack,
  );

  const report = await page.evaluate(async () => {
    const studio = window.app.ws;
    const Workspace = studio.constructor;
    const Project = studio.project.constructor;
    const Host = window.__Host; // the host class of the effect the UI part added
    const context = new AudioContext({ sampleRate: 48000 });
    const project = new Project();
    const bundleUrl = "/fixtures/signalsmith.wclap";
    const workletUrl = studio.options.workletUrl;
    const pluginId = "uk.co.signalsmith.basics.freq-shifter";
    const input = project.addTrack("Sine", "audio");
    const result = project.addTrack("Frequency return", "bus", { busRole: "effect", solo: true });
    project.setTrackRouting(input.id, { outputBusId: null, sends: [{ busId: result.id, gain: 1 }] });
    const device = project.addDevice(result.id, { kind: "webclap", pluginId, name: "Signalsmith Frequency Shifter", bundleUrl });
    const sampleRate = context.sampleRate;
    const channel = Float32Array.from({ length: sampleRate * 5 }, (_, frame) => 0.15 * Math.sin((frame * 2 * Math.PI * 440) / sampleRate));
    project.addAudioClip(input.id, { sampleRate, channels: [channel, channel] }, 0);
    const analyser = context.createAnalyser();
    analyser.fftSize = 16384;
    const sink = context.createGain();
    sink.gain.value = 0;
    analyser.connect(sink).connect(context.destination);
    const peak = async () => {
      await new Promise((resolve) => setTimeout(resolve, 440));
      const spectrum = new Float32Array(analyser.frequencyBinCount);
      const waveform = new Float32Array(analyser.fftSize);
      analyser.getFloatFrequencyData(spectrum);
      analyser.getFloatTimeDomainData(waveform);
      let bin = 0;
      for (let i = 1; i < spectrum.length; i++) if (spectrum[i] > spectrum[bin]) bin = i;
      const rms = Math.sqrt(waveform.reduce((energy, value) => energy + value * value, 0) / waveform.length);
      return { hz: (bin * sampleRate) / analyser.fftSize, rms };
    };
    const failedLoad = async (selection) => {
      try {
        const invalid = await Host.load(context, { url: bundleUrl, workletUrl, ...selection });
        invalid.dispose();
        return "";
      } catch (error) {
        return String(error);
      }
    };
    let workspace, reopened;
    try {
      await context.resume();
      const first = await Host.load(context, { url: bundleUrl, workletUrl, pluginIndex: 0 });
      const firstId = first.descriptor.id;
      first.dispose();
      const missingId = await failedLoad({ pluginId: "missing.descriptor" });
      const missingIndex = await failedLoad({ pluginIndex: 99 });
      workspace = await Workspace.create(context, project, { destination: analyser, workletUrl });
      const host = workspace.host(device.id);
      if (!host) throw new Error(workspace.cells.warnings.value.join(" "));
      const { id: mixId } = host.parameterInfo.find(({ name }) => name === "mix");
      const mix = host.params[String(mixId)];
      await workspace.play();
      mix.value = 0;
      const dry = await peak();
      mix.value = 1;
      const wet = await peak();
      const deviceState = () => [...project.tracks.find(({ id }) => id === result.id).devices[0].state].join();
      mix.value = 0;
      await window.dawApi.saveWorkspace(workspace);
      const immediateState = deviceState();
      await peak();
      await window.dawApi.saveWorkspace(workspace);
      const settledState = deviceState();
      mix.value = 1;
      await peak();
      const saved = await window.dawApi.saveWorkspace(workspace);
      const stateBytes = project.tracks.find(({ id }) => id === result.id).devices[0].state.byteLength;
      workspace.dispose();
      reopened = await window.dawApi.openWorkspace(context, saved, {
        destination: analyser,
        workletUrl,
        resolveBundle: (device) => (device.pluginId === pluginId ? bundleUrl : undefined),
      });
      await reopened.play();
      const replay = await peak();
      const restoredHost = reopened.host(device.id);
      return {
        parameterSavedImmediately: immediateState === settledState && immediateState !== deviceState(),
        firstId,
        missingId,
        missingIndex,
        deviceId: restoredHost.descriptor.id,
        dry,
        wet,
        replay,
        wetMixRestored: restoredHost.params[String(mixId)].value,
        stateBytes,
        warnings: reopened.cells.warnings.value,
      };
    } finally {
      reopened?.dispose();
      reopened?.project.dispose();
      workspace?.dispose();
      project.dispose();
      await context.close();
    }
  });
  assert.equal(report.firstId, "uk.co.signalsmith.basics.chorus");
  assert.equal(report.deviceId, "uk.co.signalsmith.basics.freq-shifter");
  assert.match(report.missingId, /WebCLAP bundle has no plug-in with ID missing\.descriptor/);
  assert.match(report.missingIndex, /WebCLAP bundle has no plug-in at index 99/);
  assert.ok(report.stateBytes > 0);
  assert.equal(report.parameterSavedImmediately, true);
  assert.equal(report.wetMixRestored, 1);
  assert.deepEqual(report.warnings, []);
  console.log("WebCLAP multi-device loading and state round trip passed", report);
});
