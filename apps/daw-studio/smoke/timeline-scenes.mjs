// Timeline to Session: the button next to Follow turns sections, blocks of bars, the loop region or the whole song into scenes.
//  - demo song while it plays: four sections become four scenes after the three there are, each exactly as long as its section, a resting track
//    gets a silent slot, the clips fly, the song plays on, the timeline is untouched and one Undo takes everything back
//  - reduced motion: the same result without a flight
//  - a small song without effects: the scene renders what the section renders (mono, stereo, late start, fades, loop, two clips on a track),
//    also far from its place on the timeline, where an empty slot would let other clips through
//  - MIDI: loop passes, notes and a pedal held over the edge, a seconds clip
//  - capture back to the timeline: warped slots land in beats
//  - recordings that end a part of a frame off the bar line, mono clips beside stereo ones and in a song whose tempo moves
//  - the agent's tool: the same scenes, without moving the person to another view
// The parts have a page each and run side by side; `node smoke/timeline-scenes.mjs midi` runs one.
import { assert, newEmptySong, run, waitToast } from "./lib.mjs";

const RATE = 48000;

/** Counts the clips that fly, from now on: a flight is over in half a second, too short to catch in the act on a busy machine. */
const countFlights = (page) =>
  page.evaluate(() => {
    window.__flown = 0;
    new MutationObserver((list) => {
      for (const { addedNodes } of list)
        for (const node of addedNodes) if (node.classList?.contains("clip-flight")) window.__flown += node.querySelectorAll(".slot").length;
    }).observe(document.body, { childList: true });
  });
const landed = (page) => page.waitForFunction(() => window.__flown > 0 && !document.querySelector(".clip-flight"), null, { timeout: 60_000 });

async function demo(page) {
  const timeline = () =>
    page.evaluate(() =>
      JSON.stringify(
        window.app.project.tracks.map((track) => [
          track.id,
          track.clips.map((c) => [c.id, c.time, c.duration, c.kind === "midi" ? c.midi.notes.value : c.sourceOffset]),
        ]),
      ),
    );
  const scenes = () =>
    page.evaluate(async () => {
      const { sessionFor } = await import("/@id/@audiorective/daw/project");
      const { project } = window.app;
      const session = sessionFor(project);
      return session.scenes.map(({ id, name }) => ({
        id,
        name,
        beats: session.sceneBeats(id, { atBeat: 0 }),
        slots: project.tracks.flatMap((track) => {
          const clip = session.clipAt({ trackId: track.id, sceneId: id });
          return clip
            ? [{ track: track.name, kind: clip.kind, name: project.clipName(clip.id) ?? null, warp: !!clip.warp, duration: clip.duration }]
            : [];
        }),
      }));
    });
  const open = () => page.locator('[data-role="to-session"]').click();
  const item = (re) => page.locator(".arr-menu .item").filter({ hasText: re });

  // ---- the demo song, playing
  const before = await timeline();
  await page.evaluate(() => window.app.ws.play());
  await page.waitForFunction(() => window.app.ws.position > 0.5);
  // the corner of the ruler holds its label and buttons in both languages
  for (const lang of ["en", "zh-Hant"]) {
    await page.evaluate((lang) => (window.app.settings.language.value = lang), lang);
    const corner = await page.evaluate(() => {
      const el = document.querySelector(".arr-ruler-row .arr-corner");
      const [label, tools] = el.children;
      return {
        over: tools.getBoundingClientRect().right - el.getBoundingClientRect().right,
        clipped: label.scrollWidth - label.clientWidth,
      };
    });
    assert.ok(corner.over <= 0 && corner.clipped <= 0, `${lang}: the corner of the ruler is too narrow (${JSON.stringify(corner)})`);
  }
  await countFlights(page);
  await open();
  assert.equal(await page.locator(".arr-menu .item").count(), 4);
  await item(/每個段落/).click();
  await landed(page);
  const flown = await page.evaluate(() => window.__flown);
  assert.ok(flown >= 8, `clips fly into the grid (${flown})`);
  await waitToast(page, /已新增 4 個場景/);
  assert.equal(await page.evaluate(() => window.app.ui.view.value), "session");
  assert.deepEqual(
    await page.evaluate(() => ({ state: window.app.ws.transport.state.value, sync: window.app.ws.cells.needsSync.value })),
    { state: "playing", sync: false },
    "the song plays on",
  );
  const made = await scenes();
  assert.deepEqual(
    made.slice(3).map((s) => s.name),
    ["Intro", "Verse", "Chorus", "Outro"],
  );
  const tracksWithClips = await page.evaluate(() => window.app.project.tracks.filter((t) => t.clips.length).length);
  for (const scene of made.slice(3)) {
    assert.equal(scene.slots.length, tracksWithClips, `${scene.name}: every track that has clips has a slot`);
    for (const slot of scene.slots)
      if (slot.kind === "midi" || slot.warp) assert.ok(Math.abs(slot.duration - 32) < 1e-6, `${scene.name} / ${slot.track}: ${slot.duration} beats`);
  }
  assert.ok(
    made.slice(3).some((s) => s.slots.some((slot) => slot.name === "（休息）")),
    "a track that rests in a section has a silent clip",
  );
  assert.equal(
    await page.locator(".session .slot.rest").count(),
    made.flatMap((s) => s.slots).filter((slot) => slot.name === "（休息）").length,
    "and its slot looks like one",
  );
  assert.equal(await timeline(), before, "the timeline is unchanged");
  const history = await page.evaluate(() => window.app.project.cells.history.value.undo);
  assert.equal(history, "時間軸做成 4 個場景");
  await page.evaluate(() => window.app.project.undo());
  assert.equal((await scenes()).length, 3, "one Undo takes every scene back");
  await page.evaluate(() => window.app.project.redo());
  assert.equal((await scenes()).length, 7);
  await page.evaluate(() => window.app.ws.stop());

  // ---- the menu says what is missing; reduced motion has the result without the flight
  await page.evaluate(async () => {
    const { loopRegionExt } = await import("/src/views/arrange/loop-region.ts");
    window.app.project.extension(loopRegionExt).set(null);
    window.app.settings.reduceMotion.value = "on";
  });
  await page.locator('[data-view="arrange"]').click();
  await open();
  assert.ok(await item(/循環區間/).isDisabled(), "no loop region: the item is off");
  assert.match(await item(/循環區間/).innerText(), /沒有循環區間/);
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const { loopRegionExt } = await import("/src/views/arrange/loop-region.ts");
    window.app.project.extension(loopRegionExt).set({ startBeat: 64, endBeat: 72 });
    window.__flown = 0;
  });
  await open();
  await item(/循環區間/).click();
  await waitToast(page, /已新增 1 個場景：第 17–18 小節/);
  assert.equal(await page.evaluate(() => window.__flown), 0, "reduced motion: nothing flies");
  assert.equal((await scenes()).length, 8);
}

async function sound(page) {
  // ---- sound: a small song without effects
  await newEmptySong(page);
  const sound = await page.evaluate(async (rate) => {
    const { project, ws } = window.app;
    const { sessionFor } = await import("/@id/@audiorective/daw/project");
    const { timelineToScenes } = await import("/src/views/session/from-timeline.ts");
    const { renderMixRange, renderSession } = window.__smoke.runtime;
    let seed = 1;
    const noise = (seconds, gain) =>
      Float32Array.from({ length: Math.round(seconds * rate) }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * gain);
    const pcm = (...channels) => ({ sampleRate: rate, channels });
    project.setTempoChanges([{ beat: 0, bpm: 120 }]); // a bar is 2 s
    const audio = (name, volume) => project.addTrack(name, "audio", { volume }).id;
    const late = audio("Late mono", 0.7);
    project.addAudioClip(late, pcm(noise(1, 0.3)), 5, { envelope: { gain: 0.8, fadeIn: 0.2, fadeOut: 0.3 } });
    project.addAudioClip(late, pcm(noise(1.5, 0.3)), 6.5);
    project.addAudioClip(late, pcm(noise(2, 0.9)), 0, { name: "Only in the intro" });
    const stem = audio("Whole stereo stem", 1);
    project.addAudioClip(stem, pcm(noise(16, 0.2), noise(16, 0.2)), 0, { name: "Stem" });
    const looped = audio("Loop", 0.5);
    const loop = project.addAudioClip(looped, pcm(noise(1, 0.3)), 4);
    project.setClipLoop(loop.id, { startSeconds: 0, endSeconds: 0.75 });
    project.resizeClip(loop.id, { end: 7.2 });
    const intro = audio("Only the intro", 1);
    project.addAudioClip(intro, pcm(noise(3, 0.9)), 0);
    await ws.flush();
    const span = { name: "B", startBeat: 8, endBeat: 16 };
    const result = await timelineToScenes(window.app, [span]);
    await ws.flush();
    const version = project.cells.version.value;
    const section = await renderMixRange(ws, { expectedVersion: version, range: span });
    const scene = await renderSession(ws, { scenes: [result.scenes[0].id], tailSeconds: 0 });
    let worst = 0;
    let peak = 0;
    const frames = section.audio.channels[0].length;
    for (const c of [0, 1])
      for (let i = 0; i < frames; i++) {
        peak = Math.max(peak, Math.abs(section.audio.channels[c][i]));
        worst = Math.max(worst, Math.abs(section.audio.channels[c][i] - scene.audio.channels[c][i]));
      }
    const session = sessionFor(project);
    const slot = (trackId) => session.clipAt({ trackId, sceneId: result.scenes[0].id });
    return {
      frames: [frames, scene.audio.channels[0].length],
      worst,
      peak,
      lateChannels: slot(late).channels.length,
      stem: { offset: slot(stem).sourceOffset, whole: slot(stem).sourceLength, name: project.clipName(slot(stem).id) },
      rest: Math.max(...slot(intro).channels[0]),
      beats: session.sceneBeats(result.scenes[0].id),
      notes: result.notes,
      scene: result.scenes[0].id,
      intro,
    };
  }, RATE);
  console.log(`scene against section: worst sample ${sound.worst.toExponential(1)} at peak ${sound.peak.toFixed(2)}`);
  assert.equal(sound.frames[0], sound.frames[1]);
  assert.ok(sound.peak > 0.2, "the section sounds");
  assert.ok(sound.worst < 1e-3, `the scene sounds like its section (${sound.worst})`);
  assert.equal(sound.lateChannels, 1, "mono clips give a mono slot");
  assert.deepEqual(sound.stem, { offset: 4, whole: 16, name: "Stem" }, "a stem that fills the section stays a window of its recording");
  assert.equal(sound.rest, 0);
  assert.equal(sound.beats, 8);
  assert.deepEqual(sound.notes, []);

  // played from bar 1, where the intro's clips are: the scene holds every track that has clips, so none of them comes through
  const live = await page.evaluate(async ({ scene, intro }) => {
    const { ws, project } = window.app;
    const { sessionFor } = await import("/@id/@audiorective/daw/project");
    ws.cells.session.value.launchScene(sessionFor(project).scenes.findIndex(({ id }) => id === scene)); // stopped: it starts with the transport
    await ws.play();
    let rest = -Infinity;
    let sounding = -Infinity;
    while (ws.position < 1.5) {
      const { tracks, master } = ws.cells.levels.value;
      rest = Math.max(rest, tracks[intro] ?? -Infinity);
      sounding = Math.max(sounding, master);
      await new Promise((done) => setTimeout(done, 30));
    }
    const metered = intro in ws.cells.levels.value.tracks;
    ws.stop();
    return { rest, sounding, metered };
  }, sound);
  assert.ok(live.sounding > -40, `the scene sounds (${live.sounding} dBFS)`);
  assert.ok(live.metered);
  assert.equal(live.rest, -Infinity, "a track that rests in the scene stays silent over its clips on the timeline");
}

async function midi(page) {
  // ---- MIDI, with the notes the Arrangement plays as the reference
  await newEmptySong(page);
  const midi = await page.evaluate(async () => {
    const { project, ws } = window.app;
    const { sessionFor } = await import("/@id/@audiorective/daw/project");
    const { timelineToScenes } = await import("/src/views/session/from-timeline.ts");
    project.setTempoChanges([{ beat: 0, bpm: 120 }]);
    const note = (pitch, start, duration, more = {}) => ({ pitch, start, duration, velocity: 0.5, ...more });
    const track = project.addTrack("Keys", "midi").id;
    const bend = {
      pitch: [
        { time: 0, value: 0 },
        { time: 4, value: 400 },
      ],
    };
    const held = project.addMidiClip(
      track,
      {
        duration: 12,
        notes: [note(60, 6, 4, { expression: bend }), note(62, 9, 1)],
        events: [{ time: 5, data: new Uint8Array([0xb0, 64, 127]) }],
      },
      0,
    );
    const loop = project.addMidiClip(track, { duration: 1.5, notes: [note(40, 0, 0.5), note(41, 1, 1)] }, 13);
    project.setClipLoop(loop.id, { startBeat: 0, endBeat: 1.5 });
    project.resizeClip(loop.id, { end: 20 });
    const seconds = project.addMidiClip(track, { duration: 1, timeBase: "seconds", notes: [note(80, 0.25, 0.5)] }, 5);
    const span = { name: "B", startBeat: 8, endBeat: 16 };
    const starts = (clip, offset, toBeat = (v) => v) =>
      clip
        .playbackEvents()
        .filter(({ data }) => (data[0] & 0xf0) === 0x90 && data[2] > 0)
        .map(({ beat, data }) => [data[1], toBeat(clip.time + beat) - offset])
        .filter(([, beat]) => beat >= -1e-9 && beat < 8 - 1e-9);
    const sorted = (list) => list.map(([p, b]) => `${p}@${b.toFixed(4)}`).sort();
    const find = (id) => project.tracks[0].clips.find((c) => c.id === id);
    const expected = sorted([
      [60, 0], // held over the edge: struck again
      ...starts(find(held.id), 8),
      ...starts(find(loop.id), 8),
      ...starts(find(seconds.id), 8, (s) => project.tempoMap.secondsToBeat(s)),
    ]);
    project.setVolumeAutomation(track, [
      { time: 0, value: 1, shape: "linear" },
      { time: 4, value: 0.5, shape: "linear" },
    ]);
    const result = await timelineToScenes(window.app, [span]);
    await ws.flush();
    const slot = sessionFor(project).midiClipAt({ trackId: track, sceneId: result.scenes[0].id });
    const at = (pitch) => slot.midi.notes.value.find((n) => n.pitch === pitch);
    return {
      expected,
      got: sorted(slot.midi.notes.value.map((n) => [n.pitch, n.start])),
      duration: slot.duration,
      held: at(60),
      seconds: at(80),
      pedal: slot
        .playbackEvents()
        .filter(({ data }) => (data[0] & 0xf0) === 0xb0)
        .map(({ beat, data }) => [beat, data[1], data[2]]),
      clips: project.tracks[0].clips.length,
      notes: result.notes,
    };
  });
  assert.deepEqual(midi.got, midi.expected, "the slot strikes the notes the Arrangement strikes");
  assert.equal(midi.duration, 8);
  assert.equal(midi.held.duration, 2);
  assert.ok(Math.abs(midi.held.expression.pitch[0].value - 200) < 1, "a cut note keeps its curve from where it is cut");
  assert.ok(Math.abs(midi.seconds.start - 2.5) < 1e-6 && Math.abs(midi.seconds.duration - 1) < 1e-6, "a seconds clip is written in beats");
  assert.deepEqual(midi.pedal[0], [0, 64, 127], "a pedal held into the section is down at its start");
  assert.deepEqual(midi.pedal.at(-1), [4, 64, 0], "and goes up where its clip ends");
  assert.equal(midi.clips, 3);
  assert.deepEqual(midi.notes, ["「Keys」的自動化曲線留在時間軸，播場景時不會跟著場景走。"]);
}

async function tempo(page) {
  // ---- the tempo moves: audio follows the beat, and comes back to the timeline in beats
  await newEmptySong(page);
  const warped = await page.evaluate(async (rate) => {
    const { project, ws } = window.app;
    const { sessionFor } = await import("/@id/@audiorective/daw/project");
    const { timelineToScenes } = await import("/src/views/session/from-timeline.ts");
    const { captureScenes } = await import("/src/views/session/capture.ts");
    project.setTempoChanges([
      { beat: 0, bpm: 120 },
      { beat: 8, bpm: 60 },
    ]);
    const track = project.addTrack("Audio", "audio").id;
    const tone = Float32Array.from({ length: rate * 12 }, (_, i) => 0.2 * Math.sin(i / 20));
    project.addAudioClip(track, { sampleRate: rate, channels: [tone] }, 0);
    const { scenes, notes } = await timelineToScenes(window.app, [
      { name: "A", startBeat: 0, endBeat: 8 },
      { name: "B", startBeat: 8, endBeat: 16 },
    ]);
    const session = sessionFor(project);
    const slots = scenes.map(({ id }) => session.audioClipAt({ trackId: track, sceneId: id }));
    const end = captureScenes(project, [scenes[0].id, scenes[1].id, scenes[0].id], 32);
    const back = project.tracks[0].clips.filter((c) => c.time >= 32 && c.warp).map((c) => [c.time, c.duration]);
    await ws.flush();
    return { slots: slots.map((c) => [c.duration, c.warp?.mode, c.channels[0].length / rate]), back, end, notes };
  }, RATE);
  const near = (got, want, what) => assert.ok(Math.abs(got - want) < 1e-3, `${what}: ${got}, expected ${want}`);
  warped.slots.forEach(([beats, mode, seconds], i) => {
    near(beats, 8, `slot ${i} beats`);
    assert.equal(mode, "stretch");
    near(seconds, i ? 8 : 4, `slot ${i} seconds`);
  });
  assert.deepEqual(
    warped.back.map(([time, beats]) => [Math.round(time), Math.round(beats * 1000) / 1000]),
    [
      [32, 8],
      [40, 8],
      [48, 8],
    ],
  );
  near(warped.end, 56, "the capture ends");
  assert.match(warped.notes.join(), /速度會變/);
}

/** Recordings end on whole frames, not on bar lines: tempos where a bar is not a whole number of them, clips a frame too long, and clips with no length. */
async function frames(page) {
  await newEmptySong(page);
  const got = await page.evaluate(async (rate) => {
    const { project, ws } = window.app;
    const { sessionFor } = await import("/@id/@audiorective/daw/project");
    const { timelineSpans, timelineToScenes } = await import("/src/views/session/from-timeline.ts");
    const { captureScenes } = await import("/src/views/session/capture.ts");
    const { renderMixRange, renderSession } = window.__smoke.runtime;
    const tone = (seconds, hz, round = Math.round) =>
      Float32Array.from({ length: round(seconds * rate) }, (_, i) => 0.2 * Math.sin((2 * Math.PI * hz * i) / rate));
    const clear = () => {
      for (const { id } of project.tracks) project.removeTrack(id);
      for (const { id } of sessionFor(project).scenes) sessionFor(project).removeScene(id);
    };
    const level = (x, from = 0, to = x.length) => {
      let sum = 0;
      for (let i = from; i < to; i++) sum += x[i] * x[i];
      return 10 * Math.log10(sum / (to - from) + 1e-20);
    };
    const add = (name, more) => project.addTrack(name, "audio", more).id;
    const both = async (span, slot) => {
      const { scenes } = await timelineToScenes(window.app, [span]);
      await ws.flush();
      const section = await renderMixRange(ws, { expectedVersion: project.cells.version.value, range: span });
      const scene = await renderSession(ws, { scenes: [scenes[0].id], tailSeconds: 0 });
      return {
        section: section.audio.channels,
        scene: scene.audio.channels,
        slot: slot && sessionFor(project).clipAt({ trackId: slot, sceneId: scenes[0].id }),
      };
    };

    // ---- a stem over two sections and a track that rests in the second, captured back
    const captured = {};
    for (const bpm of [85, 93, 110, 120, 140, 174]) {
      clear();
      project.setTempoChanges([{ beat: 0, bpm }]);
      const eight = (32 * 60) / bpm;
      const stem = add("Stem");
      project.addAudioClip(stem, { sampleRate: rate, channels: [tone(2 * eight, 220)] }, 0);
      const first = add("First only");
      project.addAudioClip(first, { sampleRate: rate, channels: [tone(eight, 330)] }, 0);
      const keys = project.addTrack("Keys", "midi").id;
      project.addMidiClip(keys, { duration: 64, notes: [] }, 0);
      const { scenes } = await timelineToScenes(window.app, [
        { name: "A", startBeat: 0, endBeat: 32 },
        { name: "B", startBeat: 32, endBeat: 64 },
      ]);
      const end = captureScenes(
        project,
        scenes.map(({ id }) => id),
        128,
      );
      await renderSession(ws, { scenes: scenes.map(({ id }) => id), tailSeconds: 0 });
      captured[bpm] = [end, ...[stem, first, keys].map((id) => project.tracks.find((t) => t.id === id).clips.length - 1)];
    }

    // ---- a loop rounded up to whole frames is eight bars long, and does not sound in the ninth
    clear();
    project.setTempoChanges([{ beat: 0, bpm: 140 }]);
    const loop = add("Loop");
    project.addAudioClip(loop, { sampleRate: rate, channels: [tone((32 * 60) / 140, 220, Math.ceil)] }, 0, { name: "Loop" });
    project.addAudioClip(add("Later"), { sampleRate: rate, channels: [tone(1, 220)] }, (32 * 60) / 140);
    project.setMarkers([
      { time: 0, name: "A" },
      { time: (32 * 60) / 140, name: "B" },
    ]);
    const b = await timelineToScenes(window.app, [timelineSpans(project).sections[1]]);
    const rest = project.clipName(sessionFor(project).clipAt({ trackId: loop, sceneId: b.scenes[0].id }).id);
    project.removeTrack(project.tracks.find((t) => t.name === "Later").id);
    const spans = timelineSpans(project);

    // ---- a clip a frame too long keeps the fade it ends with
    clear();
    project.setTempoChanges([{ beat: 0, bpm: 110 }]);
    const faded = add("Faded");
    project.addAudioClip(faded, { sampleRate: rate, channels: [tone((32 * 60) / 110, 220, Math.ceil)] }, 0, {
      envelope: { gain: 1, fadeIn: 0, fadeOut: 3 },
    });
    const fade = await both({ name: "A", startBeat: 0, endBeat: 32 });
    const last = fade.scene[0].length - rate / 4;

    // the same clip, faded over its whole length: the fades fit the slot
    const whole = [];
    for (const [fadeIn, fadeOut] of [
      [0, 1],
      [1, 0],
      [0.25, 0.75],
    ]) {
      const { id, duration } = project.tracks.find((t) => t.id === faded).clips[0];
      project.setAudioClipEnvelope(id, { gain: 1, fadeIn: duration * fadeIn, fadeOut: duration * fadeOut });
      whole.push((await timelineToScenes(window.app, [{ name: "A", startBeat: 0, endBeat: 32 }])).status);
    }

    // ---- a clip with no length is no clip
    const empty = project.addTrack("Empty", "midi").id;
    project.addMidiClip(empty, { duration: 0, notes: [] }, 2);
    const withEmpty = await timelineToScenes(window.app, [{ name: "A", startBeat: 0, endBeat: 32 }]);

    // ---- a mono and a stereo clip on one track, through an insert; a mono clip in a song whose tempo moves
    clear();
    project.setTempoChanges([{ beat: 0, bpm: 120 }]);
    const mixed = add("Mixed");
    project.setTrackEffects(mixed, [{ id: "eq", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 18000, q: 0.7 }]);
    project.addAudioClip(mixed, { sampleRate: rate, channels: [tone(1, 220)] }, 0.5);
    project.addAudioClip(mixed, { sampleRate: rate, channels: [tone(1, 330), tone(1, 330)] }, 2);
    const mix = await both({ name: "A", startBeat: 0, endBeat: 8 });
    // without an insert, and one over the other: only the mono clip's tone, at 220 Hz
    clear();
    const over = add("Over");
    project.addAudioClip(over, { sampleRate: rate, channels: [tone(3, 220)] }, 0.5);
    project.addAudioClip(over, { sampleRate: rate, channels: [tone(2, 330), tone(2, 330)] }, 2);
    const covered = await both({ name: "A", startBeat: 0, endBeat: 8 });
    const tone220 = (channels, from, to) => {
      let re = 0;
      let im = 0;
      for (let i = Math.round(from * rate); i < Math.round(to * rate); i++) {
        re += channels[0][i] * Math.cos((2 * Math.PI * 220 * i) / rate);
        im += channels[0][i] * Math.sin((2 * Math.PI * 220 * i) / rate);
      }
      return 20 * Math.log10(Math.hypot(re, im));
    };
    const at = (channels, from, to) => level(channels[0], Math.round(from * rate), Math.round(to * rate));
    clear();
    project.setTempoChanges([
      { beat: 0, bpm: 120 },
      { beat: 64, bpm: 90 },
    ]);
    const mono = add("Mono", { pan: 0.5 });
    project.addAudioClip(mono, { sampleRate: rate, channels: [tone(4, 220)] }, 0);
    const moving = await both({ name: "A", startBeat: 0, endBeat: 8 }, mono);
    return {
      captured,
      rest,
      spans: { song: spans.song, blocks: spans.blocks.length },
      fade: [level(fade.section[0], last), level(fade.scene[0], last)],
      withEmpty: withEmpty.status,
      mixed: [at(mix.section, 0.7, 1.3) - at(mix.scene, 0.7, 1.3), at(mix.section, 2.2, 2.8) - at(mix.scene, 2.2, 2.8)],
      moving: [0, 1].map((side) => level(moving.section[side], rate, 3 * rate) - level(moving.scene[side], rate, 3 * rate)),
      warp: moving.slot.warp?.mode,
      whole,
      covered: [
        [0.7, 1.7],
        [2.2, 3.2],
      ].map(([from, to]) => tone220(covered.section, from, to) - tone220(covered.scene, from, to)),
    };
  }, RATE);
  for (const [bpm, result] of Object.entries(got.captured))
    assert.deepEqual(result, [192, 2, 2, 2], `${bpm} BPM: two scenes come back as two clips a track`);
  assert.equal(got.rest, "（休息）", "one frame over the line is not a clip in the next section");
  assert.deepEqual([got.spans.song[0].endBeat, got.spans.blocks], [32, 1], "eight bars and a frame are eight bars");
  assert.ok(Math.abs(got.fade[0] - got.fade[1]) < 0.5 && got.fade[0] < -30, `the fade at the end stays (${got.fade})`);
  assert.equal(got.withEmpty, "done");
  for (const [what, difference] of [...got.mixed.entries(), ...got.moving.entries()].map(([i, d]) => [`${i}`, d]))
    assert.ok(Math.abs(difference) < 0.1, `level ${what} differs by ${difference} dB (${JSON.stringify([got.mixed, got.moving])})`);
  assert.equal(got.warp, "stretch");
  assert.deepEqual(got.whole, ["done", "done", "done"]);
  assert.ok(Math.max(...got.covered.map(Math.abs)) < 0.1, `a mono clip under a stereo one differs by ${got.covered} dB`);
}

/** `timeline_to_scenes`: the same edit by an agent. The person stays where they are and gets a button to look. */
async function agent(page) {
  const call = (name, args) =>
    page.evaluate(
      async ([name, args]) => {
        const { externalAgentTools } = await import("/src/views/mcp/bridge.ts");
        const result = await externalAgentTools(window.app)
          .find((tool) => tool.name === name)
          .call(args);
        return { isError: !!result.isError, text: result.content, data: result.data };
      },
      [name, args],
    );
  const count = () => page.evaluate(async () => (await import("/@id/@audiorective/daw/project")).sessionFor(window.app.project).scenes.length);
  /** Every track of the chorus runs with the transport from bar 1, the recordings that go through a time-stretcher too. */
  const together = async (who) => {
    await page.waitForFunction(() => window.app.ws.cells.session.value.playing.value.length === 12, null, { timeout: 15_000 });
    // how far each clip's place in its material is from the transport's; a stretcher on a busy machine may miss the head, never the beat
    const off = await page.evaluate(() => {
      const { transport, cells } = window.app.ws;
      return cells.session.value.playing.value.map((clip) => Math.abs(transport.beat - clip.position));
    });
    assert.ok(Math.max(...off) < 1e-3, `${who} from a stop: a track is ${Math.max(...off).toFixed(3)} beats off`);
  };
  const wrong = await call("timeline_to_scenes", { from: "chorus" });
  assert.ok(wrong.isError && /sections, blocks, loop, song/.test(wrong.text), wrong.text);
  const made = await call("timeline_to_scenes", { from: "sections" });
  assert.equal(made.data?.status, "applied", made.text);
  assert.deepEqual(
    made.data.scenes.map(({ name, startBar, endBar }) => [name, startBar, endBar]),
    [
      ["Intro", 1, 8],
      ["Verse", 9, 16],
      ["Chorus", 17, 24],
      ["Outro", 25, 32],
    ],
  );
  assert.equal(made.data.notes.length, 1);
  assert.match(made.data.notes[0], /速度會變/, "it says what a scene does in a song whose tempo moves");
  assert.equal(await count(), 7);
  assert.equal(await page.evaluate(() => window.app.ui.view.value), "arrange", "the person stays in their view");
  await countFlights(page);
  await page.locator('[data-role="toast-action"]', { hasText: "看場景" }).click();
  await landed(page);
  assert.equal(await page.evaluate(() => window.app.ui.view.value), "session");
  // the scenes it made can be launched at once
  const launched = await call("session_launch", { sceneId: made.data.scenes[2].id });
  assert.equal(launched.data?.status, "ok", launched.text);
  assert.deepEqual(launched.data.notReady, []);
  await together("an agent's launch");
  assert.equal(launched.data.lands.bar, 1);
  await call("transport", { action: "stop" });
  await page.locator(`.scene-head[data-scene="${made.data.scenes[2].id}"] [data-role="scene-launch"]`).click();
  await together("a click");
  await call("transport", { action: "stop" });
  assert.equal((await call("undo", {})).isError, false);
  assert.equal(await count(), 3, "the agent's Undo takes back its own step");
  await page.evaluate(async () => {
    const { loopRegionExt } = await import("/src/views/arrange/loop-region.ts");
    window.app.project.extension(loopRegionExt).set(null);
  });
  const none = await call("timeline_to_scenes", { from: "loop" });
  assert.ok(none.isError && /It has: sections, blocks, song/.test(none.text), none.text);
}

const parts = { demo, sound, midi, tempo, frames, agent };
const chosen = process.argv[2] ? [parts[process.argv[2]]] : Object.values(parts);
await run("timeline-scenes", async ({ newStudio }) => {
  await Promise.all(chosen.map(async (part) => part(await newStudio())));
});
