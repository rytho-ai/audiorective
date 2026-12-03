// Editor (ported from daw-demo smoke.mjs leftovers): the plug-in's own editor, transport pause and changed patch state.
//  - editor loading: the bundled Oxo Synth2 shows its webview editor inside the device card
//  - a knob dragged in the editor reaches host.params through paramOut once, with no echo back to the worklet
//  - a preset changed in the editor is saved in the .dawproject and restored on reopen (state bytes equal)
//  - pause: an audio clip is silent 80 ms after Workspace.pause(), a muted track is silent, play resumes promptly
//  - an audio clip saved and reopened is file-backed and plays
import { assert, newEmptySong, run, waitToast } from "./lib.mjs";

await run("editor", async ({ newStudio }) => {
  const page = await newStudio();
  await newEmptySong(page);
  await page.locator('[data-role="add-midi"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 1);
  await page.locator('[data-dock-tab="devices"]').click();
  await page.locator('[data-role="plugin-open-picker"]').click();
  // a wrong CLAP ID is refused with one readable line (no worklet stack in the message) and adds nothing
  await page.getByLabel("Bundle URL", { exact: true }).fill("plugin/oxo-synth2.wclap");
  await page.getByLabel("CLAP ID", { exact: true }).fill("bad.id.nothing");
  await page.locator('[data-role="plugin-add"]').click();
  await waitToast(page, /no plug-in with ID bad\.id\.nothing/);
  const refusal = (await page.locator(".toast.error").last().innerText()).trim();
  assert.ok(!refusal.includes("\n") && !/ at |webclap-worklet/.test(refusal), `one readable line: ${refusal}`);
  assert.equal(await page.evaluate(() => window.app.project.tracks[0].devices.length), 0);
  await page.locator('[data-role="plugin-add-oxo"]').click();
  await page.waitForFunction(
    () => {
      const t = window.app.project.tracks[0];
      return t.devices.length === 1 && window.app.ws.host(t.devices[0].id);
    },
    null,
    { timeout: 30_000 },
  );
  // editor loading: open the card's editor and wait for the plug-in's page to say its name
  await page.locator('[data-role="plugin-editor-open"]').click();
  await page.waitForFunction(
    () => document.querySelector('iframe[data-role="plugin-editor"]')?.contentDocument?.body?.textContent?.includes("Synth2"),
    null,
    {
      timeout: 30_000,
    },
  );
  await page.evaluate(async () => {
    const workspace = window.app.ws;
    const host = workspace.host(workspace.project.tracks[0].devices[0].id);
    window.__smokeBefore = await host.saveState();
    const port = host.node.port;
    const receive = port.onmessage;
    const send = port.postMessage;
    const readback = { emitted: [], observed: [], echoCount: 0 };
    port.onmessage = (event) => {
      if (event.data.type === "paramOut" && event.data.id === 2) readback.emitted.push(event.data.value);
      receive.call(port, event);
    };
    port.postMessage = (message, transfer) => {
      if (message.type === "param") readback.echoCount++;
      return send.call(port, message, transfer);
    };
    const stop = host.effect(() => void readback.observed.push(host.params["2"].value));
    window.__editorReadback = {
      readback,
      cleanup: () => {
        stop();
        port.onmessage = receive;
        port.postMessage = send;
        delete window.__editorReadback;
      },
    };
  });
  const knob = page.frameLocator('iframe[data-role="plugin-editor"]').locator(".knob").nth(3);
  await knob.scrollIntoViewIfNeeded();
  const knobBox = await knob.boundingBox();
  const x = knobBox.x + knobBox.width / 2;
  const y = knobBox.y + knobBox.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 40, { steps: 8 });
  await page.mouse.up();
  // The drag keeps streaming paramOut messages after mouse-up; read the result only once the stream has been quiet.
  await page.waitForFunction(() => {
    const { emitted } = window.__editorReadback.readback;
    const quiet = window.__editorQuiet;
    if (!quiet || quiet.length !== emitted.length) window.__editorQuiet = { length: emitted.length, since: performance.now() };
    return emitted.length > 1 && performance.now() - window.__editorQuiet.since >= 300;
  });
  const editorReadback = await page.evaluate(async () => {
    const { readback, cleanup } = window.__editorReadback;
    cleanup();
    const workspace = window.app.ws;
    const host = workspace.host(workspace.project.tracks[0].devices[0].id);
    const edited = host.params["2"].value;
    const patch = await host.saveState();
    host.params["2"].value = 0;
    await host.loadState(patch);
    return { ...readback, edited, restored: host.params["2"].value };
  });
  assert.ok(editorReadback.observed.length > 1);
  assert.notEqual(editorReadback.edited, editorReadback.observed[0]);
  assert.equal(editorReadback.edited, editorReadback.emitted.at(-1));
  assert.equal(editorReadback.edited, editorReadback.observed.at(-1));
  assert.equal(editorReadback.restored, editorReadback.edited);
  assert.equal(editorReadback.echoCount, 0);
  await page.frameLocator('iframe[data-role="plugin-editor"]').locator("#next").click();
  await page.frameLocator('iframe[data-role="plugin-editor"]').locator("#next").click();
  await page.frameLocator('iframe[data-role="plugin-editor"]').locator("#pname").filter({ hasNotText: "INIT" }).waitFor();
  const state = await page.evaluate(async () => {
    const workspace = window.app.ws;
    const host = workspace.host(workspace.project.tracks[0].devices[0].id);
    const before = window.__smokeBefore;
    await new Promise((resolve) => setTimeout(resolve, 200));
    const after = await host.saveState();
    const bytes = await window.dawApi.saveWorkspace(workspace);
    const reopened = await window.dawApi.openWorkspace(workspace.context, bytes, workspace.options);
    const restored = await reopened.host(reopened.project.tracks[0].devices[0].id).saveState();
    const same = (left, right) => left.length === right.length && left.every((value, index) => value === right[index]);
    const result = {
      changed: !same(before, after),
      saved: same(after, reopened.project.tracks[0].devices[0].state),
      restored: same(after, restored),
      warnings: reopened.cells.warnings.value,
      archiveSize: bytes.length,
    };
    reopened.dispose();
    reopened.project.dispose();
    return result;
  });
  assert.ok(state.changed && state.saved && state.restored);
  assert.deepEqual(state.warnings, []);
  assert.ok(state.archiveSize > 1000, `archive too small: ${state.archiveSize}`); // an empty song with one synth (the demo build also carried audio)

  // Plug-in editor -> JS readback: a knob dragged in the plug-in's own webview editor reaches host.params through `paramOut`.
  await page.evaluate(async () => {
    const workspace = window.app.ws;
    const device = workspace.project.tracks[0].devices[0];
    const Host = workspace.host(device.id).constructor;
    const url = (await workspace.options.resolveBundle?.(device)) ?? device.bundleUrl;
    const host = await Host.load(workspace.context, { url, workletUrl: workspace.options.workletUrl });
    const worklet = { paramOut: [], echoed: [] };
    const receive = host.node.port.onmessage;
    host.node.port.onmessage = (event) => {
      if (event.data.type === "paramOut") worklet.paramOut.push({ id: event.data.id, value: event.data.value });
      receive(event);
    };
    const send = host.node.port.postMessage.bind(host.node.port);
    host.node.port.postMessage = (message, transfer) => {
      if (message.type === "param") worklet.echoed.push(message);
      return send(message, transfer);
    };
    const frame = document.createElement("iframe");
    frame.id = "editor-readback";
    frame.style.cssText = "position:fixed;left:0;top:0;width:770px;height:560px;z-index:99999;border:0;background:#fff";
    document.body.append(frame);
    const unmount = await host.mountEditor(frame);
    const seen = [];
    const stop = host.effect(() => void seen.push(host.params["2"].value));
    window.__editorReadback = {
      host,
      worklet,
      seen,
      stop,
      unmount,
      frame,
      before: Object.fromEntries(Object.entries(host.params).map(([id, param]) => [id, param.value])),
    };
  });
  const readbackFrame = await (await page.$("#editor-readback")).contentFrame();
  await readbackFrame.waitForSelector(".knob");
  await page.waitForTimeout(500);
  // Drag the third knob upward the way a user would; the editor sends begin/set/end over postMessage.
  const readbackKnob = await readbackFrame.locator(".knob").nth(3).boundingBox();
  await page.mouse.move(readbackKnob.x + readbackKnob.width / 2, readbackKnob.y + readbackKnob.height / 2);
  await page.mouse.down();
  await page.mouse.move(readbackKnob.x + readbackKnob.width / 2, readbackKnob.y + readbackKnob.height / 2 - 40, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => window.__editorReadback.worklet.paramOut.length > 1 && window.__editorReadback.seen.length > 1);
  await page.waitForTimeout(300);
  const readback = await page.evaluate(() => {
    const { host, worklet, seen, stop, unmount, frame, before } = window.__editorReadback;
    const changed = Object.entries(host.params)
      .filter(([id, param]) => param.value !== before[id])
      .map(([id, param]) => ({ id, before: before[id], after: param.value }));
    const last = worklet.paramOut[worklet.paramOut.length - 1];
    const result = {
      changed,
      lastOut: last,
      paramNow: host.params[String(last.id)].value,
      effectRuns: seen.length,
      effectLast: seen[seen.length - 1],
      echoed: worklet.echoed.length,
    };
    stop();
    unmount();
    frame.remove();
    host.dispose();
    delete window.__editorReadback;
    return result;
  });
  assert.equal(readback.changed.length, 1, JSON.stringify(readback));
  assert.equal(readback.changed[0].id, String(readback.lastOut.id));
  assert.equal(readback.changed[0].id, "2", "the fourth editor knob drives CLAP parameter 2");
  assert.notEqual(readback.changed[0].after, readback.changed[0].before);
  assert.equal(readback.paramNow, readback.lastOut.value);
  assert.equal(readback.effectLast, readback.paramNow);
  assert.ok(readback.effectRuns > 1);
  assert.equal(readback.echoed, 0, "plug-in originated changes must not be echoed back to the worklet");

  const audioPause = await page.evaluate(async () => {
    const current = window.app.ws;
    const Project = current.project.constructor;
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Sustained audio", "audio");
    const samples = new Float32Array(48_000);
    for (let index = 0; index < samples.length; index++) samples[index] = Math.sin((index * 2 * Math.PI * 440) / 48_000) * 0.4;
    project.addAudioClip(track.id, { sampleRate: 48_000, channels: [samples] }, 0);
    const workspace = await current.constructor.create(current.context, project);
    const analyser = current.context.createAnalyser();
    analyser.fftSize = 2048;
    workspace.output.connect(analyser);
    const frame = new Float32Array(2048);
    await workspace.play();
    await new Promise((resolve) => setTimeout(resolve, 80));
    analyser.getFloatTimeDomainData(frame);
    const before = Math.max(...frame.map(Math.abs));
    workspace.project.setTrackMuted(track.id, true);
    await new Promise((resolve) => setTimeout(resolve, 120));
    analyser.getFloatTimeDomainData(frame);
    const muted = Math.max(...frame.map(Math.abs));
    workspace.project.setTrackMuted(track.id, false);
    await new Promise((resolve) => setTimeout(resolve, 80));
    analyser.getFloatTimeDomainData(frame);
    const unmuted = Math.max(...frame.map(Math.abs));
    // Pause fades the clip out by 22 ms of graph time, and the analyser frame (2048 samples, 43 ms) still holds that fade 65 ms on. Wait 80 ms of audio-context time,
    // not wall time: the audio clock lags the wall by up to a render callback under load, and a wall-clock wait then reads the frame while it still holds the fade.
    const pausedAt = current.context.currentTime;
    workspace.pause();
    while (current.context.currentTime < pausedAt + 0.08) await new Promise((resolve) => setTimeout(resolve, 5));
    analyser.getFloatTimeDomainData(frame);
    const after = Math.max(...frame.map(Math.abs));
    await workspace.play();
    // play() starts playbackLead (40 ms) ahead; wait well past it before reading the analyser.
    await new Promise((resolve) => setTimeout(resolve, 120));
    analyser.getFloatTimeDomainData(frame);
    const resumed = Math.max(...frame.map(Math.abs));
    workspace.dispose();
    project.dispose();
    analyser.disconnect();
    return { before, muted, unmuted, after, resumed };
  });
  assert.ok(audioPause.before > 0.1, `audio clip did not play: ${audioPause.before}`);
  assert.ok(audioPause.muted < 0.001, `track mute did not silence audio: ${audioPause.muted}`);
  assert.ok(audioPause.unmuted > 0.1, `track did not unmute audio: ${audioPause.unmuted}`);
  assert.ok(audioPause.after < 0.001, `audio clip continued after pause: ${audioPause.after}`);
  assert.ok(audioPause.resumed > 0.1, `audio clip did not resume promptly: ${audioPause.resumed}`);

  const mediaPlayback = await page.evaluate(async () => {
    const context = window.app.ws.context;
    const project = new window.app.project.constructor();
    const track = project.addTrack("File-backed", "audio");
    project.addAudioClip(track.id, { sampleRate: 48000, channels: [new Float32Array(48000).fill(0.25)] }, 0);
    const source = await window.app.ws.constructor.create(context, project);
    const archive = await window.dawApi.saveWorkspace(source);
    source.dispose();
    const opened = await window.dawApi.openWorkspace(context, new Blob([archive]), { destination: context.destination });
    const clip = opened.project.tracks[0].clips[0];
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    opened.output.connect(analyser);
    opened.seek(0.5);
    await opened.play();
    await new Promise((resolve) => setTimeout(resolve, 90));
    const frame = new Float32Array(2048);
    analyser.getFloatTimeDomainData(frame);
    const peak = Math.max(...frame.map(Math.abs));
    opened.dispose();
    opened.project.dispose();
    project.dispose();
    analyser.disconnect();
    return { fileBacked: !!clip.media, peak };
  });
  assert.ok(mediaPlayback.fileBacked && mediaPlayback.peak > 0.1, JSON.stringify(mediaPlayback));

  console.log("editor: loading, paramOut readback, changed patch state, pause and file-backed playback passed");
});
