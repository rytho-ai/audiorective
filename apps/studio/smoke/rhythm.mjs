// Rhythm (ported from daw-demo rhythm-smoke): the Pads tab through the studio UI, and the library's rendered cancellation.
//  - the pattern grid: toggle a step, change its velocity from the keyboard, mute a lane, start / stop the drum machine and watch the playhead cell
//  - the pads: a click, a computer key and a MIDI note each sound the pad; open + closed hat share a choke group
//  - PadBank + StepSequencer on the Workspace transport render offline: a step edited after it was queued cancels its hit and its choke
import { assert, run } from "./lib.mjs";

const playing = (page) => page.evaluate(() => window.__rhythm().bank.cells.playing.value);
const waitPlaying = (page, id, on = true, timeout = 5000) =>
  page.waitForFunction(({ id, on }) => window.__rhythm().bank.cells.playing.value.includes(id) === on, { id, on }, { timeout });

await run("rhythm", async ({ newStudio }) => {
  const page = await newStudio({ fakeMidi: true });
  await page.evaluate(async () => {
    const { rhythm } = await import("/src/views/editors/rhythm.ts");
    window.__rhythm = () => rhythm(window.app);
  });
  await page.locator('[data-dock-tab="pads"]').click();
  await page.locator('[data-role="pads"] .ar-sg-cell').first().waitFor();

  // ---- grid: toggle a step, velocity from the keyboard, lane mute
  const secondKick = page.locator('.ar-sg-cell[data-lane="kick"][data-step="1"]');
  assert.equal(await secondKick.getAttribute("aria-pressed"), "false");
  await secondKick.click();
  assert.equal(await secondKick.getAttribute("aria-pressed"), "true");
  await secondKick.focus();
  for (let press = 0; press < 9; press++) await page.keyboard.press("ArrowDown");
  assert.equal(await secondKick.getAttribute("aria-label"), "底鼓 第 2 格, 力度 55%");
  const kickHeader = page.locator('.ar-sg-lane[data-lane="kick"]');
  const mute = kickHeader.getByRole("button", { name: "底鼓 靜音", exact: true });
  await mute.click();
  assert.equal(await mute.getAttribute("aria-pressed"), "true");
  await mute.click();
  assert.equal(await mute.getAttribute("aria-pressed"), "false");

  // ---- pads: pointer, computer key, MIDI note
  await page.locator('.ar-pad-grid [data-pad-id="kick"]').click();
  await waitPlaying(page, "kick");
  await waitPlaying(page, "kick", false);
  await page.locator('.ar-pad-grid [data-pad-id="snare"]').focus();
  await page.keyboard.press("d"); // the closed-hat key, pressed while the snare pad has focus
  await waitPlaying(page, "closed");
  await waitPlaying(page, "closed", false);
  await page.evaluate(async () => {
    const { midiService } = await import("/src/midi/service.ts");
    window.__fakeMidi.plug("input", "in-pads", "Fake Pads");
    await midiService(window.app).request();
  });
  await page.waitForFunction(() => window.__fakeMidi.state.requests > 0);
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__fakeMidi.send("in-pads", [0x90, 37, 100])); // GM 37 = second pad
  await waitPlaying(page, "snare");
  await waitPlaying(page, "snare", false);
  assert.equal((await playing(page)).length, 0);

  // ---- choke: a closed hit cuts a sounding open hat
  const openAlone = await page.evaluate(async () => {
    const r = window.__rhythm();
    r.hit("open");
    const t0 = performance.now();
    while (!r.bank.cells.playing.value.includes("open")) await new Promise((ok) => setTimeout(ok, 5));
    while (r.bank.cells.playing.value.includes("open")) await new Promise((ok) => setTimeout(ok, 5));
    return performance.now() - t0;
  });
  const openChoked = await page.evaluate(async () => {
    const r = window.__rhythm();
    r.hit("open");
    const t0 = performance.now();
    while (!r.bank.cells.playing.value.includes("open")) await new Promise((ok) => setTimeout(ok, 5));
    await new Promise((ok) => setTimeout(ok, 40));
    r.hit("closed");
    while (r.bank.cells.playing.value.includes("open")) await new Promise((ok) => setTimeout(ok, 5));
    return performance.now() - t0;
  });
  assert.ok(openChoked < openAlone - 30, `closed hat should cut the open hat: alone ${openAlone.toFixed(0)} ms, choked ${openChoked.toFixed(0)} ms`);

  // ---- drum machine: start attaches the pattern to the transport, a cell shows the step, stop clears it
  const toggle = page.locator('[data-role="pads-toggle"]');
  await toggle.click();
  await page.waitForFunction(() => window.app.ws.player.isPlaying.value && document.querySelector(".ar-sg-cell[data-current=true]"));
  assert.equal(await toggle.getAttribute("aria-pressed"), "true");
  assert.equal(await toggle.innerText(), "停止鼓機");
  await page.evaluate(() => window.app.ws.stop?.());
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-pressed"), "false");
  await page.waitForFunction(() => !document.querySelector(".ar-sg-cell[data-current=true]"));

  // ---- the library's rendered cancellation (offline Workspace + PadBank + StepSequencer)
  const levels = await page.evaluate(async () => {
    const { PadBank, StepSequencer } = window.__smoke;
    const Workspace = window.app.ws.constructor;
    const Project = window.app.project.constructor;
    async function render(cancelled) {
      const rate = 48000;
      const context = new OfflineAudioContext(1, rate * 0.55, rate);
      const resume = context.resume.bind(context);
      context.resume = async () => {};
      const project = new Project();
      const workspace = await Workspace.create(context, project, { destination: context.destination });
      const sample = (amplitude, seconds) => {
        const buffer = context.createBuffer(1, rate * seconds, rate);
        buffer.getChannelData(0).fill(amplitude);
        return buffer;
      };
      const kit = new PadBank(context, [
        { id: "open", sound: sample(0.3, 0.5), group: "hat" },
        { id: "closed", sound: sample(0.1, 0.05), group: "hat" },
        { id: "manual", sound: sample(0.05, 0.5) },
      ]);
      kit.connect(workspace.output);
      kit.trigger("open", { when: 0 });
      kit.trigger("manual", { when: 0.1 });
      let scheduled = 0;
      const sequencer = new StepSequencer(
        { closed: { pattern: ".X..", rate: "1/8" } },
        {
          onHit: ({ lane, velocity, when }) => {
            scheduled++;
            const hit = kit.trigger(lane, { velocity, when });
            return hit ? () => hit.stop() : undefined;
          },
        },
      );
      const detach = workspace.transport.attach(sequencer);
      await workspace.play();
      const planned = context.suspend(0.14).then(async () => {
        workspace.transport.refresh();
        await Promise.resolve(); // the refill tick runs in a microtask
        return resume();
      });
      const changed = context.suspend(0.18).then(() => {
        if (scheduled < 1) throw new Error("Step was not queued before the edit");
        if (cancelled) sequencer.lanes.closed.steps[1].velocity = 0;
        return resume();
      });
      const [rendered] = await Promise.all([context.startRendering(), planned, changed]);
      detach();
      if (sequencer.lanes.closed.playhead !== null) throw new Error("Detached sequencer retained its playhead");
      const frames = rendered.getChannelData(0);
      const result = [frames[9600], frames[16800]];
      workspace.dispose();
      kit.dispose();
      project.dispose();
      sequencer.dispose();
      return result;
    }
    return { cancelled: await render(true), kept: await render(false) };
  });
  assert.ok(Math.abs(levels.cancelled[0] - 0.35) < 0.001, JSON.stringify(levels));
  assert.ok(Math.abs(levels.cancelled[1] - 0.35) < 0.001, JSON.stringify(levels));
  assert.ok(Math.abs(levels.kept[1] - 0.05) < 0.001, JSON.stringify(levels));
  console.log("rhythm: grid, pads (click / key / MIDI), choke and rendered cancellation passed", {
    openAlone: Math.round(openAlone),
    openChoked: Math.round(openChoked),
    ...levels,
  });
});
