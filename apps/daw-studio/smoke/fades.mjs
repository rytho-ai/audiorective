// Fades (ported from daw-demo fade-smoke): clip fade in / out, clip gain, clip gain automation and file-backed audition.
//  - UI: select an audio clip, edit its fade in the waveform tab (Undo / Redo), audition it, add / drag / reshape clip-gain points
//  - numbers: the library renders fades, live gain-automation edits, file-chunk gain, stretched Session gain, audition and range audition
//    offline and the samples are compared with the expected envelope
import { assert, run } from "./lib.mjs";

await run("fades", async ({ newStudio }) => {
  const page = await newStudio();
  const { clipId } = await page.evaluate(() => {
    const track = window.app.project.tracks.find(({ kind }) => kind === "audio");
    return { trackId: track.id, clipId: track.clips[0].id };
  });
  await page.locator(`.arr-clip.audio[data-clip-id="${clipId}"]`).click();
  await page.locator('[data-dock-tab="wave"]').click();
  const fade = page.getByRole("spinbutton", { name: "淡入 (s)", exact: true });
  await fade.fill("0.25");
  await fade.press("Tab");
  assert.equal(await fade.inputValue(), "0.25");
  assert.equal(
    await page.evaluate((id) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).envelope?.fadeIn, clipId),
    0.25,
  );
  await page.locator('[data-role="undo"]').click();
  assert.equal(await fade.inputValue(), "0");
  await page.locator('[data-role="redo"]').click();
  assert.equal(await fade.inputValue(), "0.25");
  // A warped clip's fades are seconds of the recording, drawn through the markers: a 4 s recording over beats 8 to 12 (one second a beat, so twice the speed at 120 BPM) with a 1 s fade in and
  // a 1 s fade out has its boundaries at beats 9 and 11. Drawn as if the fade were project seconds they sat at half the width, a second at 120 BPM being two beats of the four.
  const warpedFades = await page.evaluate(async () => {
    const { project } = window.app;
    const track = project.addTrack("Warped fades", "audio");
    const rate = 8000;
    const warped = project.addAudioClip(track.id, { sampleRate: rate, channels: [new Float32Array(rate * 4)] }, 8, {
      warp: {
        mode: "repitch",
        markers: [
          { source: 0, beat: 8 },
          { source: 4, beat: 12 },
        ],
      },
    });
    project.setAudioClipEnvelope(warped.id, { gain: 1, fadeIn: 1, fadeOut: 1 });
    const selector = `.arr-clip.audio[data-clip-id="${warped.id}"]`;
    for (let wait = 0; wait < 100 && !document.querySelector(`${selector} .clip-fades polygon[points]:not([points=""])`); wait++)
      await new Promise((r) => setTimeout(r, 50));
    const el = document.querySelector(selector);
    const [fadeIn, fadeOut] = [...el.querySelectorAll(".clip-fades polygon")].map((polygon) =>
      polygon
        .getAttribute("points")
        .split(" ")
        .map((point) => Number(point.split(",")[0])),
    );
    // Where beats 9 and 11 fall in a clip over beats 8 to 12, by the song's own tempo map (the demo song has tempo changes).
    const seconds = (beat) => project.tempoMap.beatToSeconds(beat);
    const share = (beat) => (seconds(beat) - seconds(8)) / (seconds(12) - seconds(8));
    return { width: el.clientWidth, fadeInEnd: fadeIn[1], fadeOutStart: fadeOut[1], expectedIn: share(9), expectedOut: share(11) };
  });
  assert.ok(warpedFades.width > 20, `the warped clip is on screen: ${JSON.stringify(warpedFades)}`);
  assert.ok(
    Math.abs(warpedFades.fadeInEnd - warpedFades.expectedIn * warpedFades.width) < 1.5 &&
      Math.abs(warpedFades.fadeOutStart - warpedFades.expectedOut * warpedFades.width) < 1.5,
    `warped fades are drawn at beats 9 and 11 of a clip over beats 8 to 12: ${JSON.stringify(warpedFades)}`,
  );

  const auditionButton = page.locator('[data-role="audition-clip"]');
  await auditionButton.click();
  await page.getByRole("button", { name: "停止試聽", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "stopped", "a clip audition does not move the transport");
  await page.getByRole("button", { name: "停止試聽", exact: true }).click();
  await page.getByRole("button", { name: "試聽片段", exact: true }).waitFor();

  const automationButton = page.locator('[data-role="gain-auto"]');
  await automationButton.click();
  const waveform = page.locator('[data-role="wave"] [data-testid=waveform], .wv [data-testid=waveform]').first();
  const bounds = await waveform.boundingBox();
  await waveform.dblclick({ position: { x: bounds.width / 3, y: bounds.height / 3 } });
  const gainPoint = page.getByRole("slider", { name: "片段增益點 2", exact: true });
  await gainPoint.waitFor();
  const envelope = () =>
    page.evaluate((id) => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).gainAutomation?.points, clipId);
  const beforeDrag = await envelope();
  const pointBox = await gainPoint.boundingBox();
  const pointX = pointBox.x + pointBox.width / 2;
  const pointY = pointBox.y + pointBox.height / 2;
  await page.mouse.move(pointX, pointY);
  await page.mouse.down();
  await page.mouse.move(pointX + 20, pointY + 15, { steps: 4 });
  assert.deepEqual(await envelope(), beforeDrag, "a drag should commit only after release");
  await page.mouse.up();
  assert.notDeepEqual(await envelope(), beforeDrag, "drag took effect");
  // The last point has no shape of its own (it is stored as hold), so the shape toggle is tried on the first point.
  const firstPoint = page.getByRole("slider", { name: "片段增益點 1", exact: true });
  assert.equal(await firstPoint.getAttribute("title"), "linear");
  await firstPoint.press("Enter");
  assert.equal(await firstPoint.getAttribute("title"), "hold");
  await page.getByRole("button", { name: "放大時間", exact: true }).click();
  const beforeUndo = await waveform.boundingBox();
  await page.locator('[data-role="undo"]').click();
  assert.equal(await firstPoint.getAttribute("title"), "linear");
  assert.equal(Math.round((await waveform.boundingBox()).width), Math.round(beforeUndo.width), "Undo keeps the zoom");
  await page.locator('[data-role="redo"]').click();
  assert.equal(await firstPoint.getAttribute("title"), "hold");
  await automationButton.click();
  await gainPoint.waitFor({ state: "detached" });

  const automated = await page.evaluate(async () => {
    const { AudioMedia, Project, Workspace, sessionFor } = window.dawApi;
    const rate = 48000;
    const points = [
      { time: 0, value: 0.25, shape: "hold" },
      { time: 0.5, value: 0.75, shape: "linear" },
      { time: 1, value: 0.5, shape: "hold" },
    ];
    const atTimes = (data, times) => times.map((time) => data[Math.round(time * rate)]);
    async function liveEdit() {
      const context = new OfflineAudioContext(2, Math.round(rate * 1.1), rate);
      context.resume = async () => {};
      const project = new Project();
      const track = project.addTrack("Live gain", "audio", { pan: -1 });
      const clip = project.addAudioClip(track.id, { sampleRate: rate, channels: [new Float32Array(rate * 1.2).fill(1)] }, 0);
      const workspace = await Workspace.create(context, project, { destination: context.destination });
      const create = context.createBufferSource.bind(context);
      let starts = 0;
      context.createBufferSource = () => {
        starts++;
        return create();
      };
      await workspace.play();
      const change = context.suspend(0.2);
      const replace = context.suspend(0.66);
      const clear = context.suspend(0.85);
      const rendering = context.startRendering();
      await change;
      project.setAudioClipGainAutomation(clip.id, points);
      await workspace.flush();
      await OfflineAudioContext.prototype.resume.call(context);
      await replace;
      project.setAudioClipGainAutomation(clip.id, [
        { time: 0, value: 0.4, shape: "hold" },
        { time: 0.8, value: 0.6, shape: "hold" },
      ]);
      await workspace.flush();
      await OfflineAudioContext.prototype.resume.call(context);
      await clear;
      project.setAudioClipGainAutomation(clip.id, []);
      await workspace.flush();
      await OfflineAudioContext.prototype.resume.call(context);
      const data = (await rendering).getChannelData(0);
      workspace.dispose();
      project.dispose();
      return { starts, values: atTimes(data, [0.1, 0.3, 0.55, 0.75, 0.82, 0.95]) };
    }
    async function renderStored(kind) {
      const context = new OfflineAudioContext(2, rate, rate);
      context.resume = async () => {};
      const project = new Project();
      const track = project.addTrack("Original source automation", "audio", { pan: -1 });
      const frames = new Float32Array(rate * 3).fill(1);
      const source = new AudioMedia(new Blob([frames]), rate, 1, frames.length);
      const fade = { gain: 0.5, fadeIn: 0, fadeOut: 0 };
      let clip;
      if (kind === "file") clip = project.addAudioMediaClip(track.id, source, 0, { envelope: fade, gainAutomation: { sourceStart: 0, points } });
      else {
        // A Session clip stretched to twice its length; the automation begins half a second into its source, so the points after that moment are what plays.
        const grid = sessionFor(project);
        const half = grid.setAudioClip(
          { trackId: track.id, sceneId: grid.addScene().id },
          { sampleRate: rate, channels: [new Float32Array(rate / 2).fill(1)] },
        );
        clip = project.applyAudioClipStretch(half, 2, { sampleRate: rate, channels: [new Float32Array(rate).fill(1)] });
        project.setAudioClipEnvelope(clip.id, fade);
        clip = project.setAudioClipGainAutomation(clip.id, [
          { time: 0, value: 0.75, shape: "linear" },
          { time: 0.5, value: 0.5, shape: "hold" },
        ]);
      }
      const workspace = await Workspace.create(context, project, { destination: context.destination });
      const create = context.createBufferSource.bind(context);
      let starts = 0;
      context.createBufferSource = () => {
        starts++;
        return create();
      };
      if (kind === "file") workspace.seek(1.75);
      await workspace.play();
      // The render outruns a media read: let the first window schedule and its chunk load before starting.
      await new Promise((resolve) => setTimeout(resolve));
      await workspace.renderSettled();
      // A launch exactly on a boundary starts at once, and the Workspace clock ticks on wall-clock time, which an accelerated offline render outruns:
      // launch just after beat 0 (the first beat starts the clip) and tick the clock between the suspends.
      const sessionPumps = [];
      if (kind === "session") {
        const sessionClip = workspace.sessionClip(track.id, clip.id);
        const seconds = context.length / context.sampleRate;
        for (let index = 0; index < 12; index++) {
          const time = index === 0 ? 0.05 : 0.063 + index * 0.1;
          if (time > seconds - 0.05) break;
          sessionPumps.push(
            (async () => {
              await context.suspend(time);
              workspace.transport.refresh();
              await Promise.resolve();
              if (index === 0) sessionClip.launch({ quantize: "4n" });
              await OfflineAudioContext.prototype.resume.call(context);
            })(),
          );
        }
      }
      const boundary = kind === "file" ? context.suspend(0.18) : undefined;
      const rendering = context.startRendering();
      if (boundary) {
        await boundary;
        workspace.transport.refresh();
        const deadline = performance.now() + 1000;
        while (starts < 2 && performance.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
        if (starts < 2) throw new Error("File-backed gain fixture did not schedule the second chunk.");
        await OfflineAudioContext.prototype.resume.call(context);
      }
      const data = (await rendering).getChannelData(0);
      await Promise.all(sessionPumps);
      workspace.dispose();
      project.dispose();
      return atTimes(data, kind === "file" ? [0.1, 0.35] : [0.25, 0.55, 0.75]);
    }
    return { live: await liveEdit(), file: await renderStored("file"), session: await renderStored("session") };
  });
  assert.equal(automated.live.starts, 1, "gain edits should preserve the original voice");
  for (const [mode, actual, expected] of [
    ["live", automated.live.values, [1, 0.25, 0.725, 0.4, 0.6, 1]],
    ["file", automated.file, [0.25, 0.25]],
    ["session", automated.session, [0, 0.36875, 0.34375]],
  ])
    actual.forEach((sample, index) =>
      assert.ok(Math.abs(sample - expected[index]) < 0.004, `clip automation ${mode} sample ${index}: ${sample} vs ${expected[index]}`),
    );

  const audible = await page.evaluate(async () => {
    const { AudioMedia, Project, Workspace, sessionFor } = window.dawApi;
    const rate = 48000;
    async function render(kind) {
      const context = new OfflineAudioContext(2, rate, rate);
      context.resume = async () => {};
      const project = new Project();
      const track = project.addTrack("Faded", "audio", { pan: -1 });
      const blob = kind === "media";
      const length = blob ? rate * 3 : rate * 0.8;
      const samples = new Float32Array(length).fill(1);
      const envelope = { gain: 0.8, fadeIn: 0.4, fadeOut: blob ? 1.2 : 0.2 };
      const source = blob ? new AudioMedia(new Blob([samples]), rate, 1, length) : { sampleRate: rate, channels: [samples] };
      let clip;
      if (blob) clip = project.addAudioMediaClip(track.id, source, 0, { envelope });
      else if (kind === "session") {
        const grid = sessionFor(project);
        clip = grid.setAudioClip({ trackId: track.id, sceneId: grid.addScene().id }, source);
        project.setAudioClipEnvelope(clip.id, envelope);
      } else clip = project.addAudioClip(track.id, source, 0, { envelope });
      const runtime = await Workspace.create(context, project, { destination: context.destination });
      if (kind !== "session") runtime.seek(blob ? 2.2 : 0.2);
      await runtime.play();
      // The render outruns a media read: let the first window schedule and its chunk load before starting.
      await new Promise((resolve) => setTimeout(resolve));
      await runtime.renderSettled();
      // A launch exactly on a boundary starts at once, and the Workspace clock ticks on wall-clock time, which an accelerated offline render outruns:
      // launch just after beat 0 (the first beat starts the clip) and tick the clock between the suspends.
      const sessionPumps = [];
      if (kind === "session") {
        const sessionClip = runtime.sessionClip(track.id, clip.id);
        const seconds = context.length / context.sampleRate;
        for (let index = 0; index < 12; index++) {
          const time = index === 0 ? 0.05 : 0.063 + index * 0.1;
          if (time > seconds - 0.05) break;
          sessionPumps.push(
            (async () => {
              await context.suspend(time);
              runtime.transport.refresh();
              await Promise.resolve();
              if (index === 0) sessionClip.launch({ quantize: "4n" });
              await OfflineAudioContext.prototype.resume.call(context);
            })(),
          );
        }
      }
      const data = (await context.startRendering()).getChannelData(0);
      await Promise.all(sessionPumps);
      runtime.dispose();
      project.dispose();
      if (blob) await source.dispose();
      const times = kind === "session" ? [0.49, 0.55, 0.7] : [0.005, 0.1, 0.3, 0.5, 0.85];
      return times.map((time) => data[Math.round(time * rate)]);
    }
    return { pcm: await render("pcm"), media: await render("media"), session: await render("session") };
  });
  const expected = { pcm: [0.41, 0.6, 0.8, 0.4, 0], media: [0.53, 0.4667, 0.3333, 0.2, 0], session: [0, 0.1, 0.4] };
  for (const [source, values] of Object.entries(audible)) {
    values.forEach((value, index) => assert.ok(Math.abs(value - expected[source][index]) < 0.003, `${source} sample ${index}: ${value}`));
  }
  const auditioned = await page.evaluate(async () => {
    const { AudioMedia, Project, Workspace } = window.dawApi;
    const context = new AudioContext({ sampleRate: 48000 });
    const rate = context.sampleRate;
    const project = new Project();
    const track = project.addTrack("Muted audition track", "audio", { muted: true });
    const pcm = new Float32Array(rate).fill(0.5);
    const memoryClip = project.addAudioClip(track.id, { sampleRate: rate, channels: [pcm] }, 4);
    const frames = new Float32Array(rate * 3);
    frames.fill(0.3, rate * 0.25, rate * 2.25);
    frames.fill(0.6, rate * 2.25);
    const media = new AudioMedia(new Blob([frames]), rate, 1, frames.length);
    const reads = [];
    const readFrames = media.readFrames.bind(media);
    media.readFrames = (start, count) => {
      reads.push([start, count]);
      return readFrames(start, count);
    };
    const fileClip = project.addAudioMediaClip(track.id, media, 8, {
      startFrame: rate * 0.25,
      frameCount: rate * 2.5,
      envelope: { gain: 0.5, fadeIn: 0, fadeOut: 0.25 },
    });
    const meter = context.createAnalyser();
    meter.fftSize = 128;
    const sink = context.createGain();
    sink.gain.value = 0;
    meter.connect(sink).connect(context.destination);
    const workspace = await Workspace.create(context, project, { destination: meter });
    const segment = new Float32Array(meter.fftSize);
    const mean = () => {
      meter.getFloatTimeDomainData(segment);
      return segment.reduce((sum, value) => sum + value, 0) / segment.length;
    };
    const waitFor = async (condition) => {
      const deadline = performance.now() + 1500;
      while (!condition()) {
        if (performance.now() > deadline) throw new Error("Waited for audio audition evidence.");
        await new Promise((resolve) => setTimeout(resolve, 8));
      }
    };
    try {
      const realResume = context.resume.bind(context);
      let unblock;
      context.resume = () =>
        new Promise((resolve) => {
          unblock = resolve;
        });
      const cancelled = workspace.auditionAudioClip(memoryClip.id);
      workspace.stopClipAudition();
      unblock();
      await cancelled;
      context.resume = realResume;
      await context.resume();
      const cancelledState = [workspace.cells.auditioningClip.value, mean()];

      await workspace.auditionAudioClip(memoryClip.id);
      await waitFor(() => mean() > 0.49);
      const pcmValue = mean();
      workspace.stopClipAudition();
      await waitFor(() => Math.abs(mean()) < 0.001);
      workspace.seek(1.25);
      await workspace.auditionAudioClip(fileClip.id);
      await waitFor(() => mean() > 0.14 && mean() < 0.16);
      const first = mean();
      // The 0.3 plateau lasts 250 ms before the fade, so keep the reading that met it instead of reading again.
      await new Promise((resolve) => setTimeout(resolve, 1200));
      let second = NaN;
      await waitFor(() => {
        const value = mean();
        if (value <= 0.29) return false;
        second = value;
        return true;
      });
      await waitFor(() => workspace.cells.auditioningClip.value === null && Math.abs(mean()) < 0.001);
      await workspace.auditionAudioClip(memoryClip.id);
      await waitFor(() => mean() > 0.49);
      project.removeTrack(track.id);
      await workspace.sync();
      await waitFor(() => Math.abs(mean()) < 0.001);
      if (workspace.cells.auditioningClip.value !== null) throw new Error("Removing the audition track left it active.");
      const result = { cancelledState, pcmValue, first, second, reads, position: workspace.position, clock: workspace.transport.state.value };
      return result;
    } finally {
      workspace.dispose();
      project.dispose();
      await media.dispose();
      await context.close();
    }
  });
  assert.deepEqual(auditioned.cancelledState, [null, 0]);
  assert.ok(Math.abs(auditioned.pcmValue - 0.5) < 0.002);
  assert.ok(Math.abs(auditioned.first - 0.15) < 0.01);
  assert.ok(Math.abs(auditioned.second - 0.3) < 0.01);
  assert.deepEqual(auditioned.reads, [
    [12000, 96000],
    [108000, 24000],
  ]);
  assert.deepEqual([auditioned.position, auditioned.clock], [1.25, "stopped"]);

  const rangeMix = await page.evaluate(async () => {
    const { AudioMedia, Project, Workspace } = window.dawApi;
    const rate = 48000;
    const context = new OfflineAudioContext(2, rate, rate);
    const resume = context.resume.bind(context);
    context.resume = async () => {};
    const createSource = context.createBufferSource.bind(context);
    const buffers = new Set();
    context.createBufferSource = () => {
      const voice = createSource();
      const start = voice.start.bind(voice);
      voice.start = (...args) => {
        buffers.add(voice.buffer);
        return start(...args);
      };
      return voice;
    };
    const project = new Project();
    const short = project.addTrack("Short", "audio");
    const long = project.addTrack("Long", "audio");
    const excluded = project.addTrack("Excluded", "audio");
    project.addAudioClip(short.id, { channels: [new Float32Array(12000).fill(0.5), new Float32Array(12000)], sampleRate: rate }, 0);
    project.addAudioClip(excluded.id, { channels: [new Float32Array(26400).fill(0.9), new Float32Array(26400)], sampleRate: rate }, 0);
    const source = new Float32Array(28800 * 2);
    for (let frame = 2400; frame < 28800; frame++) source[frame * 2 + 1] = 0.25;
    const media = new AudioMedia(new File([source], "long-source.pcm"), rate, 2, 28800);
    const mediaReads = [];
    const read = media.readFrames.bind(media);
    media.readFrames = (start, count) => {
      mediaReads.push([start, count]);
      return read(start, count);
    };
    project.addAudioMediaClip(long.id, media, 0, { startFrame: 2400, frameCount: 26400 });
    const workspace = await Workspace.create(context, project, { destination: context.destination });
    try {
      workspace.seek(0.7);
      await workspace.auditionRange({ start: 0.1, end: 0.45 }, { trackIds: [short.id, long.id] });
      await new Promise((resolve) => setTimeout(resolve));
      await workspace.renderSettled();
      // Offline rendering advances faster than a wall-clock worker. Drive the preview's real tick path.
      const clock = workspace.audition.current.clock;
      const pump = async (at, stop = false) => {
        await context.suspend(at);
        if (stop) workspace.stopRangeAudition();
        else {
          clock.refresh();
          await Promise.resolve(); // the refill tick runs in a microtask
          await workspace.renderSettled();
        }
        await resume();
      };
      const steps = [pump(0.1), pump(0.24), pump(0.36), pump(0.5), pump(0.6), pump(0.71), pump(0.85, true)];
      const output = await context.startRendering();
      await Promise.all(steps);
      const times = [0.0249, 0.0251, 0.1749, 0.1751, 0.3749, 0.3751, 0.7249, 0.7251, 0.9];
      const samples = times.map((time) => [0, 1].map((channel) => output.getChannelData(channel)[Math.round(time * rate)]));
      return { samples, allocatedBuffers: buffers.size, mediaReads, position: workspace.position, clock: workspace.transport.state.value };
    } finally {
      workspace.dispose();
      project.dispose();
      await media.dispose();
    }
  });
  assert.equal(rangeMix.allocatedBuffers, 2);
  assert.deepEqual(rangeMix.mediaReads, [[2400, 26400]]);
  assert.deepEqual([rangeMix.position, rangeMix.clock], [0.7, "stopped"]);
  const rangeExpected = [
    [0, 0],
    [0.5, 0.25],
    [0.5, 0.25],
    [0, 0.25],
    [0, 0.25],
    [0.5, 0.25],
    [0, 0.25],
    [0.5, 0.25],
    [0, 0],
  ];
  rangeMix.samples.forEach((pair, index) =>
    pair.forEach((value, channel) => {
      assert.ok(Math.abs(value - rangeExpected[index][channel]) < 0.002, JSON.stringify(rangeMix));
    }),
  );
  console.log("Clip gain automation passed waveform editing, live voice reuse, file chunks and stretched Session PCM", automated);
  console.log("Clip fades passed DAW edits and undo, PCM seek, file-backed chunk seek and Session launch", audible);
  console.log("Audition passed independent PCM and file-backed playback, cancellation and source window", auditioned);
  console.log("Range audition passed shared repeat boundaries, short stem silence and cached file playback", rangeMix);
});
