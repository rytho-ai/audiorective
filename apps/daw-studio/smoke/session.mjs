// (d) Session: launch scenes (quantized, queued, cancelled), play audibly, one-shot clips return to the arrangement by
// themselves, 回到編曲 returns the rest, and 擷取到編曲 lays scenes on the timeline and renders them. A looped audio slot keeps its
// loop region. Then the agent's tools (session_status / session_launch / session_stop / transport, and set_skin) drive the same Session.
import { assert, renderRange, run, waitToast } from "./lib.mjs";

const session = (page, expr) => page.evaluate((src) => new Function("session", `return (${src})`)(window.app.ws.cells.session.value), expr);
const playingCount = (page) => session(page, "session.playing.value.length");
const queuedCount = (page) => session(page, "session.queued.value.length");

// Two pages side by side: a person at the grid, and an agent.
await run("session", async ({ newStudio }) => {
  await Promise.all([grid(await newStudio()), agentTools(await newStudio())]);
});

async function grid(page) {
  await page.locator('[data-view="session"]').click();
  await page.locator(".slot[data-clip]").first().waitFor();
  const scenes = await page.evaluate(() => [...document.querySelectorAll(".scene-head")].map((e) => e.dataset.scene));
  assert.equal(scenes.length, 3, "the demo song has three scenes");
  const launch = (i) => page.locator(`.scene-head[data-scene="${scenes[i]}"] [data-role="scene-launch"]`).click();

  // ---- quantized launch: queued first, then playing on the bar line; the master is audible
  await page.locator('[data-quantize="1m"]').click();
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "stopped");
  await launch(0); // plays the transport, then queues the scene for the next bar
  await page.waitForFunction(() => window.app.ws.transport.state.value === "playing");
  await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length > 1, null, { timeout: 15_000 });
  assert.equal((await page.locator('.slot[data-state="playing"]').count()) > 1, true, "slots show their playing state");
  let peak = -Infinity;
  for (let i = 0; i < 12; i++) {
    peak = Math.max(peak, await page.evaluate(() => window.app.ws.cells.levels.value.master));
    await page.waitForTimeout(100);
  }
  console.log(`scene playing, master peak ${peak.toFixed(1)} dBFS, ${await playingCount(page)} clips`);
  assert.ok(peak > -50, `scene is silent (${peak} dBFS)`);

  // ---- queue another scene and withdraw it before its bar line
  let marked = false;
  for (let attempt = 0; attempt < 4 && !marked; attempt++) {
    await launch(2);
    marked = await page
      .waitForFunction(
        () => window.app.ws.cells.session.value.queued.value.length > 0 && document.querySelector('.slot[data-state="queued"]'),
        null,
        { timeout: 700 },
      )
      .then(
        () => true,
        () => false,
      );
    if (!marked) await page.waitForTimeout(600); // the launch landed on a bar line and started at once: try again
  }
  assert.ok(marked, "a scene launched mid-bar waits in the queue and its slots are marked");
  await page.locator('[data-role="cancel-queued"]').click();
  assert.equal(await queuedCount(page), 0);
  await page.waitForFunction(() => !document.querySelector('.slot[data-state="queued"]'), null, { timeout: 2000 }); // slot marks follow the launcher once per frame

  // ---- 回到編曲 returns every playing track to the arrangement
  await page.locator('[data-role="return-arrangement"]').click();
  await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length === 0, null, { timeout: 15_000 });
  await page.waitForFunction(() => !document.querySelector('.slot[data-state="playing"]'), null, { timeout: 2000 });

  // ---- one-shot: clips play once and return to the arrangement by themselves
  await page.locator('[data-play-mode="once"]').click();
  await launch(0);
  await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length > 1, null, { timeout: 15_000 });
  const loops = await session(page, "session.playing.value.map((c) => c.options.value.loop)");
  assert.ok(loops.length > 1 && loops.every((l) => l === false), `one-shot clips must not loop: ${JSON.stringify(loops)}`);
  await page.waitForFunction(
    () => window.app.ws.cells.session.value.playing.value.length === 0 && window.app.ws.cells.session.value.queued.value.length === 0,
    null,
    { timeout: 30_000 },
  );
  await page.waitForFunction(() => !document.querySelector('.slot[data-state="playing"]'), null, { timeout: 2000 }); // one-shot clips handed their tracks back
  await page.locator('[data-role="stop"]').click();
  await page.locator('[data-play-mode="loop"]').click();

  // ---- a slot clip with a project loop region keeps that region through the Loop / One-shot choice
  const region_ = { startBeat: 0.5, endBeat: 1.5 }; // the launcher counts one beat per second of an audio loop
  const looped = await page.evaluate(async (sceneId) => {
    const { sessionFor } = await import("/@id/@audiorective/daw/project");
    const app = window.app;
    const track = app.project.tracks.find((t) => t.kind === "audio" && sessionFor(app.project).clipAt({ trackId: t.id, sceneId }));
    const clip = sessionFor(app.project).clipAt({ trackId: track.id, sceneId });
    app.project.edit("Loop a slot", () => app.project.setClipLoop(clip.id, { startSeconds: 0.5, endSeconds: 1.5 }), { author: app.author });
    await app.ws.flush();
    return { trackId: track.id, clipId: clip.id };
  }, scenes[2]);
  const loopOf = () => page.evaluate(({ trackId, clipId }) => structuredClone(window.app.ws.sessionClip(trackId, clipId).options.value.loop), looped);
  assert.deepEqual(await loopOf(), region_, "the slot clip starts with the project's loop region");
  const slot = page.locator(`.slot[data-clip="${looped.clipId}"]`);
  await page.locator('[data-quantize="none"]').click();
  for (const [mode, expected] of [
    ["loop", region_],
    ["once", false],
    ["loop", region_],
  ]) {
    await page.locator(`[data-play-mode="${mode}"]`).click();
    await slot.click();
    await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length > 0, null, { timeout: 15_000 });
    assert.deepEqual(await loopOf(), expected, `launched with "${mode}" chosen`);
    await page.locator('[data-role="stop"]').click();
    await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length === 0);
  }
  await page.locator('[data-quantize="1m"]').click();
  await page.locator('[data-role="undo"]').click();

  // ---- capture to arrangement: lay Intro then Verse after the end of the song, one Undo step, and render it
  const barBeats = 4;
  const from = 37; // well past the last bar of the 32-bar song, so the region holds only what the capture adds
  const region = { startBeat: (from - 1) * barBeats, endBeat: (from - 1 + 4) * barBeats }; // the first four bars of the capture
  const silent = await renderRange(page, region);
  assert.ok(silent.peak < 0.001, `the region must be empty before the capture (peak ${silent.peak})`);
  const clipsBefore = await page.evaluate(() => window.app.project.tracks.reduce((n, t) => n + t.clips.length, 0));
  await page.locator('[data-role="capture-toggle"]').click();
  await page.locator(`[data-scene-add="${scenes[0]}"]`).click();
  await page.locator(`[data-scene-add="${scenes[1]}"]`).click();
  await page.locator('[data-role="capture-start"]').fill(String(from));
  await page.locator('[data-role="capture-start"]').press("Tab");
  await page.locator('[data-role="capture-run"]').click();
  await waitToast(page, /已擷取 Intro → Verse/);
  const clipsAfter = await page.evaluate(() => window.app.project.tracks.reduce((n, t) => n + t.clips.length, 0));
  assert.ok(clipsAfter > clipsBefore, `capture added clips (${clipsBefore} -> ${clipsAfter})`);
  const rendered = await renderRange(page, region);
  console.log(
    `captured region render: peak ${rendered.peak.toFixed(3)}, rms ${rendered.rms.toFixed(4)} over ${rendered.seconds.toFixed(1)} s (${clipsAfter - clipsBefore} clips added)`,
  );
  assert.ok(rendered.peak > 0.01 && rendered.rms > 0.001, "the captured scenes render audibly");
  await page.locator('[data-role="undo"]').click();
  assert.equal(
    await page.evaluate(() => window.app.project.tracks.reduce((n, t) => n + t.clips.length, 0)),
    clipsBefore,
    "one Undo removes the whole capture",
  );
  await page.locator('[data-role="redo"]').click();
  assert.equal(await page.evaluate(() => window.app.project.tracks.reduce((n, t) => n + t.clips.length, 0)), clipsAfter);
}

/** The external agent's tools, called as the bridge calls them. The person stays in the Arrangement view unless the test says so. */
async function agentTools(page) {
  const call = (name, args = {}) =>
    page.evaluate(
      async ({ name, args }) => {
        const { externalAgentTools } = await import("/src/views/mcp/bridge.ts");
        const result = await externalAgentTools(window.app)
          .find((tool) => tool.name === name)
          .call(args);
        let value = null;
        try {
          value = JSON.parse(result.content);
        } catch {
          /* a refusal is a sentence */
        }
        return { error: !!result.isError, text: result.content, ...value };
      },
      { name, args },
    );
  const good = async (name, args) => {
    const result = await call(name, args);
    assert.equal(result.error, false, `${name} ${JSON.stringify(args)}: ${result.text}`);
    return result;
  };
  const refused = async (name, args, pattern) => {
    const result = await call(name, args);
    assert.equal(result.error, true, `${name} ${JSON.stringify(args)} is refused: ${result.text}`);
    assert.match(result.text, pattern);
    return result;
  };
  const person = () =>
    page.evaluate(async () => {
      const play = await import("/src/views/session/play.ts");
      const { ui } = window.app;
      return { view: ui.view.value, selected: ui.selectedTrackId.value, quantize: play.chosenQuantize.value, loop: play.clipLoop.value };
    });
  /** The playing clip of every track, by track id. */
  const playing = async () =>
    Object.fromEntries((await good("session_status")).tracks.flatMap((t) => (t.playing ? [[t.trackId, t.playing.clipId]] : [])));
  const arrives = (ids) =>
    page.waitForFunction(
      (ids) => {
        const launcher = window.app.ws.cells.session.value;
        const names = launcher.playing.value.map((c) => c.name);
        return ids.every((id) => names.includes(id)) && !launcher.queued.value.length;
      },
      ids,
      { timeout: 30_000 },
    );
  /** The person queues a slot clip far ahead, as a click on the grid does. */
  const personQueues = (trackId, sceneIndex) =>
    page.evaluate(({ trackId, sceneIndex }) => window.app.ws.cells.session.value.tracks[trackId].clips[sceneIndex].launch({ quantize: "8m" }), {
      trackId,
      sceneIndex,
    });

  const song = await page.evaluate(async () => {
    const { sessionFor } = await import("/@id/@audiorective/daw/project");
    const session = sessionFor(window.app.project);
    const tracks = window.app.project.tracks.filter((t) => t.kind !== "bus");
    return {
      scenes: session.scenes.map((s) => s.id),
      tracks: tracks.map((t) => ({ id: t.id, clips: session.scenes.map((s) => session.clipAt({ trackId: t.id, sceneId: s.id })?.id ?? null) })),
    };
  });
  const clipsOf = (scene) => song.tracks.flatMap((t) => (t.clips[scene] ? [t.clips[scene]] : []));
  const before = await person();

  // ---- unknown ids and bad arguments name what is valid; nothing starts
  await refused("session_launch", { sceneId: "nope" }, new RegExp(`Scenes: .*${song.scenes[0]}`));
  await refused("session_launch", { clipIds: ["nope"] }, new RegExp(clipsOf(0)[0]));
  await refused("session_launch", {}, /exactly one/);
  await refused("session_launch", { sceneId: song.scenes[0], quantize: "3x" }, /8m/);
  await refused("session_stop", { trackIds: ["nope"] }, new RegExp(song.tracks[0].id));
  await refused("transport", { action: "rewind" }, /play, pause, stop/);

  const stopped = await good("session_status");
  assert.equal(stopped.transport, "stopped");
  assert.equal(stopped.next, null);
  assert.deepEqual(stopped.position, { bar: 1, beat: 1 });
  assert.equal(stopped.recording, false);
  assert.equal(stopped.tracks.length, song.tracks.length);

  // ---- blocked audio: a plain answer, and nothing changes
  await page.evaluate(async () => {
    await window.app.ctx.suspend();
    window.app.ctx.resume = () => new Promise(() => {});
  });
  await refused("session_launch", { sceneId: song.scenes[0] }, /click/);
  await refused("transport", { action: "play" }, /click/);
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "stopped");
  assert.equal(await queuedCount(page), 0);
  await page.evaluate(async () => {
    delete window.app.ctx.resume;
    await window.app.ctx.resume();
  });

  // ---- a count-in with the transport stopped: nothing may start it
  const phase = (value) => page.evaluate(async (value) => void ((await import("/src/views/record/state.ts")).recordPhase.value = value), value);
  await phase("count-in");
  await refused("session_launch", { sceneId: song.scenes[0] }, /recording/i);
  await refused("transport", { action: "play" }, /recording/i);
  await phase("idle");

  // ---- a launch from stopped starts the transport
  const first = await good("session_launch", { sceneId: song.scenes[1] });
  assert.equal(first.status, "ok");
  assert.equal(first.startedTransport, true);
  assert.equal(first.lands.bar, 1);
  assert.equal(first.launched.length, clipsOf(1).length);
  await arrives(clipsOf(1));
  assert.deepEqual(await person(), before, "the person's view, selection, quantize and loop choice are theirs");

  // ---- mid-bar: the returned bar is where the clips really start
  const bar = (status) => status.position.bar;
  const lineBefore = await good("session_status");
  const line = await good("session_status", { waitFor: "bar" });
  assert.equal(line.timedOut, undefined);
  assert.equal(bar(line), bar(lineBefore) + 1);
  assert.ok(line.position.beat < 1.5, `it answers at the line, not at beat ${line.position.beat}`);
  // a jump of the playhead during the wait: the next line it passes from there
  const jumped = call("session_status", { waitFor: "bar", timeoutSeconds: 8 });
  await page.waitForTimeout(300);
  await page.evaluate(() => window.app.ws.seek(window.app.project.tempoMap.beatToSeconds(1)));
  const after = await jumped;
  assert.equal(after.timedOut, undefined);
  assert.equal(bar(after), 2);
  const mid = await good("session_launch", { sceneId: song.scenes[2] });
  assert.equal(mid.startedTransport, false);
  await arrives(clipsOf(2));
  const started = await good("session_status");
  for (const track of started.tracks.filter((t) => t.playing))
    assert.equal(track.playing.sinceBar, mid.lands.bar, `${track.name} started on the bar session_launch returned`);
  const startBeats = await page.evaluate(() =>
    window.app.ws.cells.session.value.playing.value.map((c) => window.app.ws.transport.timeline.timeToBeat(c.startedAt.value)),
  );
  for (const beat of startBeats) assert.ok(Math.abs(beat - (mid.lands.bar - 1) * 4) < 0.01, `started on the bar line (${beat})`);
  assert.ok(mid.lands.inSeconds > 0 && mid.lands.inSeconds <= started.barSeconds, JSON.stringify(mid.lands));
  assert.equal(started.next["1m"].bar, started.position.bar + 1);

  // ---- a chosen quantize: "2m" lands on an odd bar; a clip list leaves the other tracks alone
  const others = await playing();
  const drums = song.tracks[0];
  const one = await good("session_launch", { clipIds: [drums.clips[0]], quantize: "2m" });
  assert.equal(one.lands.bar % 2, 1, `bar ${one.lands.bar}`);
  assert.deepEqual(one.stopping, []);
  await arrives([drums.clips[0]]);
  assert.deepEqual(await playing(), { ...others, [drums.id]: drums.clips[0] });

  // ---- a change the person queued: conflict, then replaceQueued
  await personQueues(drums.id, 2);
  const conflict = await call("session_launch", { sceneId: song.scenes[1] });
  assert.equal(conflict.error, true);
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.queued[0].clipId, drums.clips[2]);
  assert.equal(await queuedCount(page), 1, "nothing was replaced");
  const forced = await good("session_launch", { sceneId: song.scenes[1], replaceQueued: true });
  assert.equal(forced.replaced[0].clipId, drums.clips[2]);
  await arrives(clipsOf(1));

  // ---- queuedOnly withdraws what waits; what plays keeps playing
  const sounding = await playing();
  await personQueues(drums.id, 2);
  const withdrawn = await good("session_stop", { queuedOnly: true });
  assert.equal(withdrawn.withdrawn[0].clipId, drums.clips[2]);
  assert.equal(await queuedCount(page), 0);
  assert.deepEqual(await playing(), sounding);

  // ---- session_stop: one track goes back to the Arrangement, then all of them
  const some = await good("session_stop", { trackIds: [drums.id], quantize: "none" });
  assert.deepEqual(some.stopping, [drums.id]);
  await page.waitForFunction((id) => !window.app.ws.cells.session.value.tracks[id].playing.value, drums.id);
  const rest = (await good("session_status")).tracks;
  assert.equal(rest.find((t) => t.trackId === drums.id).sounding, "arrangement");
  assert.ok(rest.some((t) => t.sounding === "session"));
  await good("session_stop", {});
  await page.waitForFunction(() => !window.app.ws.cells.session.value.playing.value.length, null, { timeout: 15_000 });
  assert.equal((await good("session_stop", {})).status, "noop");
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "playing", "stopping clips leaves the transport running");

  // ---- the person's own quantize is the default
  await page.evaluate(async () => void ((await import("/src/views/session/play.ts")).chosenQuantize.value = "none"));
  const now = await good("session_launch", { clipIds: [drums.clips[0]] });
  assert.equal(now.lands.inSeconds, 0);
  await page.evaluate(async () => void ((await import("/src/views/session/play.ts")).chosenQuantize.value = "1m"));
  assert.deepEqual(await person(), before);

  // ---- waitFor: a click on the grid ends it; without one it times out
  const quiet = await good("session_status", { waitFor: "change", timeoutSeconds: 1 });
  assert.equal(quiet.timedOut, true);
  await page.locator('[data-view="session"]').click();
  await page.locator(".slot[data-clip]").first().waitFor();
  const waited = call("session_status", { waitFor: "change", timeoutSeconds: 20 });
  await page.waitForTimeout(500); // page time: the wait must have begun before the click
  await page.locator(`.slot[data-clip="${drums.clips[1]}"]`).click();
  assert.equal((await waited).timedOut, undefined);

  // ---- a change that came before the agent could ask for one: the wait ends at once
  const missed = await page.evaluate(async () => {
    const { externalAgentTools } = await import("/src/views/mcp/bridge.ts");
    const tools = externalAgentTools(window.app); // one connection keeps its tools
    const use = async (name, args) => JSON.parse((await tools.find((tool) => tool.name === name).call(args)).content);
    await use("session_status", {});
    window.app.ws.cells.session.value.stopAll({ quantize: "none" });
    await new Promise((done) => setTimeout(done, 300));
    const t0 = performance.now();
    const answer = await use("session_status", { waitFor: "change", timeoutSeconds: 20 });
    return { ms: performance.now() - t0, timedOut: answer.timedOut };
  });
  assert.ok(missed.ms < 2000 && !missed.timedOut, `the wait sat on for ${missed.ms} ms`);

  // ---- a call that answers noop tells nothing about the other tracks: what a person did there is still news
  const news = await page.evaluate(async (clipId) => {
    const { externalAgentTools } = await import("/src/views/mcp/bridge.ts");
    const { launchSlots } = await import("/src/views/session/play.ts");
    const tools = externalAgentTools(window.app);
    const use = async (name, args) => JSON.parse((await tools.find((tool) => tool.name === name).call(args)).content);
    await use("session_status", {});
    await launchSlots(window.app, [{ trackId: "drums", clipId }], { quantize: "none" });
    const between = await use("transport", { action: "play" });
    const t0 = performance.now();
    const answer = await use("session_status", { waitFor: "change", timeoutSeconds: 20 });
    const ms = performance.now() - t0;
    await use("session_stop", { quantize: "none" });
    return { between: between.status, ms, timedOut: answer.timedOut };
  }, drums.clips[1]);
  assert.equal(news.between, "noop");
  assert.ok(news.ms < 2000 && !news.timedOut, `the wait sat on for ${news.ms} ms`);
  await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length === 0);

  // ---- taking back a launch where only the Arrangement plays leaves nothing in the way of the next one
  await good("session_launch", { clipIds: [drums.clips[0]], quantize: "8m" });
  const back = await good("session_stop", { trackIds: [drums.id], quantize: "8m" });
  assert.deepEqual([back.stopping, back.withdrawn.length, back.lands], [[], 1, null]);
  assert.equal((await good("session_launch", { clipIds: [drums.clips[1]], quantize: "none" })).status, "ok");

  // ---- a launch from pause starts afresh, and says what it drops
  const bass = (await good("session_status")).tracks.find((track) => track.trackId === "bass");
  assert.ok(bass);
  await good("session_launch", {
    clipIds: [await page.evaluate(() => document.querySelector('.slot[data-clip][data-track="bass"]').dataset.clip)],
    quantize: "none",
  });
  await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length === 2);
  await good("transport", { action: "pause" });
  const fresh = await good("session_launch", { clipIds: [drums.clips[0]] });
  assert.deepEqual(
    fresh.dropped.map((d) => d.trackId),
    ["bass"],
  );

  // a start would let a launch that waits elsewhere go at once: it is in the way
  await good("transport", { action: "play" });
  await good("session_launch", { clipIds: [drums.clips[1]], quantize: "8m", replaceQueued: true });
  await good("transport", { action: "pause" });
  const bassClip = await page.evaluate(() => document.querySelector('.slot[data-clip][data-track="bass"]').dataset.clip);
  const inTheWay = await call("session_launch", { clipIds: [bassClip] });
  assert.deepEqual([inTheWay.status, inTheWay.queued?.map((q) => q.trackId)], ["conflict", [drums.id]]);
  const instead = await good("session_launch", { clipIds: [bassClip], replaceQueued: true, quantize: "none" });
  assert.deepEqual(
    instead.replaced.map((q) => q.trackId),
    [drums.id],
  );
  await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length === 1);

  // ---- a plug-in that still loads holds nobody up: not the agent, not a click
  await good("transport", { action: "stop" });
  await page.route("**/oxo-synth2.wclap/**", async (route) => {
    await new Promise((done) => setTimeout(done, 4000));
    await route.continue().catch(() => {});
  });
  await page.evaluate(() =>
    window.app.project.edit("Add synth", () => {
      const { id } = window.app.project.addTrack("Slow synth", "midi");
      window.app.project.addDevice(id, {
        kind: "webclap",
        pluginId: "com.oxo.music.oxosynth2",
        name: "Oxo",
        vendor: "t",
        version: "1",
        bundleUrl: "/plugin/oxo-synth2.wclap",
      });
    }),
  );
  const quick = await page.evaluate(async (clipId) => {
    const { launchSlots } = await import("/src/views/session/play.ts");
    const t0 = performance.now();
    await launchSlots(window.app, [{ trackId: "drums", clipId }]);
    return { ms: performance.now() - t0, state: window.app.ws.transport.state.value };
  }, drums.clips[0]);
  assert.ok(quick.ms < 2500 && quick.state === "playing", `the launch waited ${quick.ms} ms for a plug-in`);
  await page.unroute("**/oxo-synth2.wclap/**");
  await page.evaluate(() => window.app.project.undo());

  // ---- a scene that is removed while the launch is getting ready: never another scene's clips
  await good("transport", { action: "stop" });
  const gone = await page.evaluate(async () => {
    const { externalAgentTools } = await import("/src/views/mcp/bridge.ts");
    const { sessionFor } = await import("/@id/@audiorective/daw/project");
    const { project } = window.app;
    const [first, second] = sessionFor(project).scenes;
    const launch = externalAgentTools(window.app)
      .find((tool) => tool.name === "session_launch")
      .call({ sceneId: second.id });
    project.edit("Remove", () => sessionFor(project).removeScene(first.id));
    const { launched } = JSON.parse((await launch).content);
    await new Promise((done) => setTimeout(done, 400));
    const playing = window.app.ws.cells.session.value.playing.value.map((clip) => clip.name).sort();
    window.app.ws.stop();
    project.undo();
    const wanted = project.tracks.flatMap((track) => sessionFor(project).clipAt({ trackId: track.id, sceneId: second.id })?.id ?? []).sort();
    return { playing, wanted, launched: launched.map((l) => l.clipId).sort() };
  });
  assert.deepEqual(gone.playing, gone.wanted);
  assert.deepEqual(gone.launched, gone.wanted);
  await good("transport", { action: "play" });

  // ---- while a slot is recorded, the transport is the person's
  const empty = page.locator('.slot.empty [data-role="slot-record"]').first();
  await empty.click();
  await page.locator(".slot.armed").waitFor();
  assert.equal((await good("session_status")).recording, true);
  await refused("transport", { action: "stop" }, /recording/i);
  await refused("transport", { action: "pause" }, /recording/i);
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "playing");
  await page.locator('[data-role="stop"]').click();
  await page.waitForFunction(() => !document.querySelector(".slot.armed"), null, { timeout: 15_000 });

  // ---- transport: at once, and asking twice changes nothing
  assert.equal((await good("transport", { action: "play" })).status, "applied");
  assert.equal((await good("transport", { action: "play" })).status, "noop");
  assert.equal((await good("transport", { action: "pause" })).transport, "paused");
  assert.equal((await good("transport", { action: "stop" })).transport, "stopped");
  assert.equal((await good("transport", { action: "stop" })).status, "noop");

  // ---- set_skin: read, apply, noop, unknown, and the toast's Undo
  const history = () => page.evaluate(() => [window.app.project.cells.version.value, window.app.project.cells.history.value.undo]);
  const skin = () => page.evaluate(() => [window.app.settings.theme.value, document.documentElement.dataset.theme]);
  const untouched = await history();
  const [original] = await skin();
  const read = await good("set_skin", {});
  assert.equal(read.status, "read");
  assert.equal(read.skin, original);
  assert.ok(read.skins.some((s) => s.id === "gold" && s.name === "黑金"));
  await refused("set_skin", { skin: "neon" }, /midnight, slate, canvas, orchid, gold, system/);
  const applied = await good("set_skin", { skin: "gold" });
  assert.deepEqual([applied.status, applied.previous, applied.active], ["applied", original, "gold"]);
  assert.deepEqual(await skin(), ["gold", "gold"]);
  assert.equal((await good("set_skin", { skin: "gold" })).status, "noop");
  await waitToast(page, /助理把外觀換成「黑金」/);
  await page.locator('[data-role="toast-action"]').click();
  assert.equal((await skin())[0], original, "Undo puts the earlier skin back");
  await good("set_skin", { skin: "slate" });
  await page.evaluate(() => void (window.app.settings.theme.value = "orchid"));
  await page.locator('[data-role="toast-action"]').last().click();
  assert.equal((await skin())[0], "orchid", "Undo leaves a skin the person picked since");
  assert.deepEqual(await history(), untouched, "neither playing nor the skin is in the song's history");
  const inPage = await page.evaluate(
    async () => (await (await import("/src/views/assistant/agent.ts")).callTool(window.app, "set_skin", {})).receipt,
  );
  assert.equal(inPage.status, "read", "the in-page assistant has the studio's tools too");
}
