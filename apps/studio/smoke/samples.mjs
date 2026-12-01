// Samples (ported from daw-demo sample-smoke): the session sample library through the studio UI. Importing two identical files
// decodes once and lists one sample; the preview is heard without moving the transport; placing copies the PCM into an audio clip
// (one Undo step); a pad takes a saved copy of a library sample (one Undo step) that outlives the library entry; a lease
// outlives the library's removal and is freed on release.
import { assert, flatWav, newEmptySong, run, sampleLibrary } from "./lib.mjs";

await run("samples", async ({ newStudio }) => {
  const page = await newStudio({
    init: () => {
      const decode = BaseAudioContext.prototype.decodeAudioData;
      window.decodeCalls = 0;
      BaseAudioContext.prototype.decodeAudioData = function (...args) {
        window.decodeCalls++;
        return Reflect.apply(decode, this, args);
      };
    },
  });
  await newEmptySong(page);
  await page.locator('[data-role="add-audio"]').click();
  await page.waitForFunction(() => window.app.project.tracks[0]?.kind === "audio");
  await page.locator('[data-side="browser"]').click();
  await page.locator('[data-tab="smp"]').click();
  assert.match(await page.locator(".br-empty").innerText(), /.+/, "the empty library says what to do next");

  // ---- import: two identical files, one decode, one row
  const data = flatWav(0.3);
  const before = await page.evaluate(() => window.decodeCalls);
  await page.locator('[data-role="sample-file"]').setInputFiles([
    { name: "pulse.wav", mimeType: "audio/wav", buffer: data },
    { name: "copy.wav", mimeType: "audio/wav", buffer: data },
  ]);
  await page.waitForFunction(async () => {
    const { sampleLibrary } = await import("/src/views/audition/library.ts");
    const rows = sampleLibrary(window.app).state.value.rows;
    return rows.length === 1 && rows[0].status === "ready";
  });
  assert.equal((await page.evaluate(() => window.decodeCalls)) - before, 1, "identical content decodes once");
  assert.equal(await sampleLibrary(page, (lib) => lib.state.value.rows[0].name), "pulse.wav");

  // peak meters on the preview output and on the master (the timeline) path
  await page.evaluate(async () => {
    const { sampleLibrary } = await import("/src/views/audition/library.ts");
    const ctx = window.app.ctx;
    const meter = (node) => {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      node.connect(analyser);
      return () => {
        const pcm = new Float32Array(128);
        analyser.getFloatTimeDomainData(pcm);
        return Math.max(...pcm.map(Math.abs));
      };
    };
    window.previewPeak = meter(sampleLibrary(window.app).output);
    window.masterPeak = meter(window.app.ws.output);
  });

  // ---- audition: heard on the preview output, the transport stays stopped
  await page.getByRole("button", { name: "試聽 pulse.wav", exact: true }).click();
  await page.waitForFunction(() => window.previewPeak() > 0.2);
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "stopped", "a preview does not start the transport");

  // ---- place on the selected audio track: one clip, one Undo step, PCM copied
  const undoBefore = await page.evaluate(() => window.app.project.cells.history.value);
  await page.locator('[data-role="place"]').click();
  await page.waitForFunction(() => window.app.project.tracks[0].clips.length === 1);
  const clip = await page.evaluate(() => {
    const c = window.app.project.tracks[0].clips[0];
    return {
      frames: c.channels?.[0]?.length ?? c.frameCount,
      seconds: c.duration,
      peak: Math.max(...(c.channels?.[0] ?? [0]).slice(0, 2000).map(Math.abs)),
    };
  });
  assert.equal(clip.frames, 48_000);
  assert.ok(Math.abs(clip.seconds - 1) < 0.01 && Math.abs(clip.peak - 0.3) < 0.002, JSON.stringify(clip));
  assert.deepEqual(await page.evaluate((b) => window.app.project.cells.history.value !== b, undoBefore), true);
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction(() => window.app.project.tracks[0].clips.length === 0);
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction(() => window.app.project.tracks[0].clips.length === 1);

  // ---- a pad takes a copy of the sample: removing it from the library keeps the pad sounding and frees the library's PCM
  await page.locator('[data-role="add-midi"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 2);
  await page.locator('[data-dock-tab="pads"]').click();
  await page.locator('[data-role="pads-create-kit"]').click();
  await page.waitForFunction(() => window.app.project.tracks[1].sampler?.zones.length === 4);
  const sampleId = await sampleLibrary(page, (lib) => lib.state.value.rows[0].id);
  const historyBefore = await page.evaluate(() => window.app.project.cells.history.value);
  await page.locator('select[data-role="pad-sample"][data-pad="kick"]').selectOption(sampleId);
  await page.waitForFunction((h) => window.app.project.cells.history.value !== h, historyBefore);
  const zone = await page.evaluate(() => {
    const z = window.app.project.tracks[1].sampler.zones.find((x) => x.id === "kick");
    return { frames: z.audio.channels[0].length, sample: z.audio.channels[0][400], key: z.lowNote };
  });
  assert.ok(zone.frames === 48_000 && Math.abs(zone.sample - 0.3) < 0.002 && zone.key === 36, JSON.stringify(zone));
  await page.getByRole("button", { name: "移除 pulse.wav", exact: true }).click();
  await page.waitForFunction(async () => {
    const { sampleLibrary } = await import("/src/views/audition/library.ts");
    return sampleLibrary(window.app).state.value.decodedBytes === 0;
  });
  await page.locator('.ar-pad-grid [data-pad-id="kick"]').click();
  await page.waitForFunction(() => window.masterPeak() > 0.15);
  await page.locator('[data-role="undo"]').click(); // one Undo step brings the built-in kick back
  await page.waitForFunction(() => window.app.project.tracks[1].sampler.zones.find((x) => x.id === "kick").audio.channels[0].length !== 48_000);

  // ---- the library's own lease contract
  const lease = await page.evaluate(
    async (encoded) => {
      const { SampleLibrary } = window.__smoke;
      const library = new SampleLibrary(window.app.ctx, { maxDecodedBytes: 192000 });
      const file = new File([new Uint8Array(encoded)], "lease.wav");
      const [id] = await library.importFiles([file]);
      const handle = library.acquire(id);
      library.remove(id);
      const retained = library.state.value.decodedBytes;
      library.dispose();
      const sample = handle.buffer.getChannelData(0)[400];
      handle.release();
      return { retained, sample, after: library.state.value.decodedBytes };
    },
    [...data],
  );
  assert.equal(lease.retained, 192000);
  assert.ok(Math.abs(lease.sample - 0.3) < 0.001);
  assert.equal(lease.after, 0);
  console.log("samples: dedup, audition, place + undo, pad sample copy and library lease passed", lease);
});
