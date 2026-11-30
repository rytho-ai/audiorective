import { ManualTickSource, type TickWindow, type Timeline } from "@audiorective/clock";
import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  Project,
  Workspace,
  defineGenerator,
  renderMixRange,
  renderSession,
  sessionFor,
  tuningFrequency,
  type Tuning,
  type WorkspaceOptions,
} from "../src";
import { LoopFold } from "../src/arrangement-loop";
import { ClipScheduler } from "../src/clip-scheduler";
import { mcpTools } from "../src/mcp";
import { SamplerSink } from "../src/midi-sink";
import type { TrackRuntime } from "../src/track-runtime";

/** What a table does to the sound: the built-in sampler and a device that takes MIDI, from the Arrangement, the Session, a generator and an offline render. */
const RATE = 48_000;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Exact 12-TET C4: a table built on it lands on the semitones exactly. */
const C4 = 440 * 2 ** (-9 / 12);
const edo = (divisions: number, hz = C4): Tuning => ({
  reference: { key: 60, hz },
  period: 1200,
  degrees: Array.from({ length: divisions }, (_, i) => (i * 1200) / divisions),
});

/** A 440 Hz sine that a note of pitch 69 plays at its natural pitch. */
function sine(seconds = 6): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.round(seconds * RATE), sampleRate: RATE, numberOfChannels: 1 });
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.sin((2 * Math.PI * 440 * i) / RATE);
  return buffer;
}
function hertz(data: Float32Array, from: number, to: number): number {
  const crossings: number[] = [];
  for (let i = Math.round(from * RATE) + 1; i < Math.round(to * RATE); i++)
    if (data[i - 1]! < 0 && data[i]! >= 0) crossings.push(i - 1 + -data[i - 1]! / (data[i]! - data[i - 1]!));
  return ((crossings.length - 1) * RATE) / (crossings[crossings.length - 1]! - crossings[0]!);
}
/** The distance in cents between a measured and an expected frequency. */
const off = (measured: number, expected: number) => 1200 * Math.log2(measured / expected);

async function workspaceOf(project: Project, options: WorkspaceOptions = {}) {
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet, ...options });
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
    project.dispose();
  });
  return workspace;
}
async function render(workspace: Workspace, startSeconds: number, endSeconds: number, trackIds?: string[]) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds, endSeconds },
    prerollSeconds: 0,
    ...(trackIds ? { trackIds } : {}),
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels[0]!;
}

/** One 4-beat (2 s at 120 BPM) note of `key` on a sampler track that plays a 440 Hz sine at key 69. */
function oneNote(key: number) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  project.addMidiClip(track.id, { duration: 8, notes: [{ pitch: key, velocity: 1, start: 0, duration: 4 }] }, 0);
  return { project, track, instruments: { [track.id]: { sound: sine(), rootNote: 69 } } };
}
const heard = async (song: ReturnType<typeof oneNote>, options: WorkspaceOptions = {}) =>
  hertz(await render(await workspaceOf(song.project, { instruments: song.instruments, ...options }), 0, 1.8), 0.2, 1.6);

describe("the built-in sampler plays a note at what the table gives its key", () => {
  test("no table: a key sounds at its 12-TET pitch, and the sampler is handed no detune", async () => {
    const seen: unknown[] = [];
    const original = SamplerSink.prototype.scheduleMidi;
    vi.spyOn(SamplerSink.prototype, "scheduleMidi").mockImplementation(function (this: SamplerSink, data, when, note) {
      if ((data[0] & 0xf0) === 0x90) seen.push([data[1], note]);
      return original.call(this, data, when, note);
    });
    const song = oneNote(61);
    expect(Math.abs(off(await heard(song), 440 * 2 ** (-8 / 12)))).toBeLessThan(2);
    expect(seen[0]).toEqual([61, undefined]);
  }, 60_000);

  test("a 24-EDO song table: key 61 is a quarter tone above C4, and key 62 is a semitone above it", async () => {
    const a = oneNote(61);
    a.project.setTuning(edo(24));
    expect(Math.abs(off(await heard(a), tuningFrequency(edo(24), 61)))).toBeLessThan(2);
    const b = oneNote(62);
    b.project.setTuning(edo(24));
    expect(Math.abs(off(await heard(b), tuningFrequency(edo(24), 62)))).toBeLessThan(2);
  }, 90_000);

  test("the sampler is handed the sounding semitone and the remainder as detune, stacked on the note's own", async () => {
    const seen: Array<[number, unknown]> = [];
    const original = SamplerSink.prototype.scheduleMidi;
    vi.spyOn(SamplerSink.prototype, "scheduleMidi").mockImplementation(function (this: SamplerSink, data, when, note) {
      if ((data[0] & 0xf0) === 0x90) seen.push([data[1]!, note]);
      return original.call(this, data, when, note);
    });
    const song = oneNote(61);
    song.project.setTuning(edo(24));
    await heard(song);
    // 24-EDO from C4: key 61 is 50 cents above C4, between semitones 60 and 61: the tie goes up, so semitone 61 and -50 cents.
    expect(seen[0]).toEqual([61, { detune: -50, expression: {} }]);
  }, 60_000);

  test("a large offset changes the sounding pitch instead of bending it: a table that puts a key two octaves up", async () => {
    const song = oneNote(61);
    song.project.setTuning({ reference: { key: 60, hz: C4 }, period: 2400, degrees: [0] });
    const measured = await heard(song);
    expect(Math.abs(off(measured, C4 * 4))).toBeLessThan(2);
  }, 60_000);

  test("a track's own table wins over the song's, and clearing it follows the song again", async () => {
    const song = oneNote(61);
    song.project.setTuning(edo(24));
    song.project.setTrackTuning(song.track.id, edo(19));
    expect(Math.abs(off(await heard(song), tuningFrequency(edo(19), 61)))).toBeLessThan(2);
  }, 60_000);

  test("a track that holds 12-EDO from A4 plays plain 12-TET while the song has a table", async () => {
    const song = oneNote(61);
    song.project.setTuning(edo(24));
    song.project.setTrackTuning(song.track.id, edo(12, 261.6255653005986));
    expect(Math.abs(off(await heard(song), 440 * 2 ** (-8 / 12)))).toBeLessThan(2);
  }, 60_000);

  test("a table set while the song plays is heard from the next render, and undo puts the old sound back", async () => {
    const song = oneNote(61);
    const workspace = await workspaceOf(song.project, { instruments: song.instruments });
    const plain = hertz(await render(workspace, 0, 1.8), 0.2, 1.6);
    song.project.edit("Tune", () => song.project.setTuning(edo(24)));
    const tuned = hertz(await render(workspace, 0, 1.8), 0.2, 1.6);
    expect(off(plain, tuningFrequency(null, 61))).toBeCloseTo(0, 0);
    expect(Math.abs(off(tuned, tuningFrequency(edo(24), 61)))).toBeLessThan(2);
    song.project.undo();
    expect(Math.abs(off(hertz(await render(workspace, 0, 1.8), 0.2, 1.6), tuningFrequency(null, 61)))).toBeLessThan(2);
  }, 90_000);
});

/** An offline Workspace played live (the transport ticks every 25 ms) with actions at given seconds; returns the first channel. */
async function live(
  project: Project,
  instruments: WorkspaceOptions["instruments"],
  seconds: number,
  actions: Array<{ at: number; run: (w: Workspace) => void }>,
) {
  const frames = Math.round(seconds * RATE);
  const context = new OfflineAudioContext(2, frames, RATE);
  const ticks = new ManualTickSource();
  const workspace = await Workspace.create(context as unknown as AudioContext, project, {
    destination: context.destination,
    tickSource: ticks,
    workletUrl: worklet,
    instruments,
  });
  const pending = [...actions].sort((a, b) => a.at - b.at);
  await workspace.play();
  ticks.tick();
  await workspace.renderSettled();
  let index = 1;
  let previous = 0;
  const next = () => {
    previous = Math.max(Math.ceil((index++ * 0.025 * RATE) / 128) * 128, previous + 128);
    return previous < frames ? previous : undefined;
  };
  let stop = next();
  let suspended = stop === undefined ? undefined : context.suspend((stop - 64) / RATE);
  const rendering = context.startRendering();
  while (stop !== undefined && suspended) {
    await suspended;
    while (pending.length && pending[0]!.at <= stop / RATE) pending.shift()!.run(workspace);
    ticks.tick();
    await workspace.renderSettled();
    stop = next();
    suspended = stop === undefined ? undefined : context.suspend((stop - 64) / RATE);
    await context.resume();
  }
  const buffer = await rendering;
  workspace.dispose();
  return buffer.getChannelData(0);
}

describe("a Session clip and a generator sound the table too", () => {
  test("a Session clip launched live plays at the table, also when the table was set after the clip was built", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    const session = sessionFor(project);
    const scene = session.addScene({ name: "A" });
    session.setMidiClip({ sceneId: scene.id, trackId: track.id }, { duration: 8, notes: [{ pitch: 61, velocity: 1, start: 0, duration: 8 }] });
    cleanups.push(() => project.dispose());
    const instruments = { [track.id]: { sound: sine(), rootNote: 69 } };
    const launch = (w: Workspace) => w.cells.session.value.tracks[track.id]!.clips[0]!.launch();
    const audio = await live(project, instruments, 4, [
      // The Session is built with its clips first, then the table arrives.
      { at: 0.05, run: (w) => void w.cells.session.value },
      { at: 0.1, run: () => project.setTuning(edo(24)) },
      { at: 0.5, run: launch },
    ]);
    // The launch is quantized to the next bar (2 s): the clip sounds from 2 s.
    expect(Math.abs(off(hertz(audio, 2.3, 3.8), tuningFrequency(edo(24), 61)))).toBeLessThan(2);
  }, 90_000);

  test("renderSession plays a Session clip at the table's pitch", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    const session = sessionFor(project);
    const scene = session.addScene({ name: "A" });
    session.setMidiClip({ sceneId: scene.id, trackId: track.id }, { duration: 4, notes: [{ pitch: 61, velocity: 1, start: 0, duration: 4 }] });
    project.setTuning(edo(24));
    const workspace = await workspaceOf(project, { instruments: { [track.id]: { sound: sine(), rootNote: 69 } } });
    const result = await renderSession(workspace, { scenes: [scene.id], tailSeconds: 0 });
    if (result.status !== "rendered") throw new Error(result.status);
    expect(Math.abs(off(hertz(result.audio.channels[0]!, 0.2, 1.8), tuningFrequency(edo(24), 61)))).toBeLessThan(2);
  }, 90_000);

  test("a generated note under a table sounds at the table's pitch, and with no table at its own", async () => {
    const line = defineGenerator({
      id: "test.line",
      name: "Line",
      parameters: [],
      generate: ({ fromBeat }) => (fromBeat === 0 ? [{ pitch: 61, velocity: 1, start: 0, duration: 4 }] : []),
    });
    const make = () => {
      const project = new Project({ bpm: 120 });
      const track = project.addTrack("Gen", "midi");
      project.setTrackGenerator(track.id, line.settings());
      return { project, track, instruments: { [track.id]: { sound: sine(), rootNote: 69 } } };
    };
    const plain = make();
    expect(Math.abs(off(await heard(plain, { generators: [line] }), tuningFrequency(null, 61)))).toBeLessThan(2);
    const tuned = make();
    tuned.project.setTrackTuning(tuned.track.id, edo(24));
    expect(Math.abs(off(await heard(tuned, { generators: [line] }), tuningFrequency(edo(24), 61)))).toBeLessThan(2);
  }, 90_000);
});

/** A device that takes MIDI, standing in for a WebCLAP plug-in: it records every message and does not apply expression itself. */
function device() {
  const sent: Array<{ data: number[]; when: number }> = [];
  const host = {
    scheduleMidi(data: Uint8Array, when: number) {
      sent.push({ data: [...data], when });
      return { cancel() {}, onEnded() {} };
    },
    noteOn: () => ({}),
    noteOff: () => ({}),
    allNotesOff() {},
    messagesHandled: () => Promise.resolve(),
  };
  return { host, sent };
}

/** Runs one arrangement window of one MIDI track through the scheduler, 120 BPM (a beat is 0.5 s), as a Workspace would: the track's table is on its runtime. */
async function schedule(project: Project, host: unknown, tuning: Tuning | null, from = 0, to = 8) {
  const context = new OfflineAudioContext(1, 128, RATE);
  const scheduler = new ClipScheduler(context as unknown as AudioContext, () => {});
  const track = project.tracks[0]!;
  const runtime = { kind: "midi", clips: track.clips, controllerLanes: [], midi: host, deviceKeys: [], tuning } as unknown as TrackRuntime;
  const map = project.tempoMap;
  const timeline = {
    beatToTime: (beat: number) => map.beatToSeconds(beat),
    timeToBeat: (time: number) => map.secondsToBeat(time),
  } as unknown as Timeline;
  const window = {
    beat: { start: from, end: to },
    time: { current: map.beatToSeconds(from), lookAheadEnd: map.beatToSeconds(to) },
    own() {},
  } as unknown as TickWindow<Record<never, never>>;
  scheduler.scheduleArrangement([runtime], window, map, timeline, new LoopFold(from, from, null));
  await scheduler.settled();
}

describe("a device that takes MIDI receives the table as MPE", () => {
  const song = (notes: object[]) => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    project.addMidiClip(track.id, { duration: 8, notes: notes as never }, 0);
    cleanups.push(() => project.dispose());
    return project;
  };
  const bend = (cents: number) => {
    const value = Math.round(8192 + (cents / 4800) * 8192);
    return [value & 0x7f, value >> 7];
  };

  test("24-EDO: a quarter-tone key goes out at the sounding semitone on its own channel with a bend for the remainder, and the note-off matches", async () => {
    const { host, sent } = device();
    await schedule(
      song([
        { id: "a", pitch: 61, velocity: 1, start: 0, duration: 2 },
        { id: "b", pitch: 62, velocity: 1, start: 0, duration: 2 },
      ]),
      host,
      edo(24),
    );
    // Key 62 sounds semitone 61 exactly: a plain note on channel 1. Key 61 sounds semitone 61 with -50 cents: its own channel (2) and a bend.
    const on = (channel: number) => sent.find(({ data }) => data[0] === (0x90 | channel));
    expect(on(0)!.data).toEqual([0x90, 61, 127]);
    expect(on(1)!.data).toEqual([0x91, 61, 127]);
    expect(sent.find(({ data }) => data[0] === 0xe1)!.data).toEqual([0xe1, ...bend(-50)]);
    expect(sent.find(({ data }) => data[0] === 0xb1 && data[1] === 6)!.data).toEqual([0xb1, 6, 48]);
    // Each note ends on the channel it started on, at the pitch it started at, one second later.
    expect(sent.find(({ data }) => data[0] === 0x81)!).toMatchObject({ data: [0x81, 61, 0], when: 1 });
    expect(sent.find(({ data }) => data[0] === 0x80)!).toMatchObject({ data: [0x80, 61, 0], when: 1 });
  });

  test("the bend is the remainder only: a table that moves a key by an octave does not bend by an octave", async () => {
    const { host, sent } = device();
    await schedule(song([{ id: "a", pitch: 61, velocity: 1, start: 0, duration: 2 }]), host, {
      reference: { key: 60, hz: C4 },
      period: 1200,
      degrees: [0],
    });
    expect(sent.map(({ data }) => data[0]! & 0xf0)).not.toContain(0xe0);
    expect(sent[0]!.data).toEqual([0x90, 72, 127]);
    expect(sent.find(({ data }) => (data[0] & 0xf0) === 0x80)!.data).toEqual([0x80, 72, 0]);
  });

  test("a note's own detune adds to the remainder", async () => {
    const { host, sent } = device();
    await schedule(song([{ id: "a", pitch: 61, velocity: 1, start: 0, duration: 2, detune: 20 }]), host, edo(24));
    expect(sent.find(({ data }) => data[0] === 0xe1)!.data).toEqual([0xe1, ...bend(-30)]);
  });

  test("no table, or a table that lands every key on a semitone: exactly the plain messages of before", async () => {
    const notes = [
      { id: "a", pitch: 60, velocity: 0.8, start: 0, duration: 1 },
      { id: "b", pitch: 62, velocity: 0.5, start: 1, duration: 1, channel: 2 },
    ];
    const plain = device();
    await schedule(song(notes), plain.host, null);
    const same = device();
    await schedule(song(notes), same.host, edo(12));
    expect(plain.sent.map(({ data, when }) => [...data, +when.toFixed(4)])).toEqual([
      [0x90, 60, 102, 0],
      [0x80, 60, 0, 0.5],
      [0x92, 62, 64, 0.5],
      [0x82, 62, 0, 1],
    ]);
    expect(same.sent).toEqual(plain.sent);
  });

  test("a generated note reaches a device as MPE on its own channel, and ends on it", async () => {
    const line = defineGenerator({
      id: "test.line2",
      name: "Line",
      parameters: [],
      generate: ({ fromBeat }) => (fromBeat === 0 ? [{ pitch: 61, velocity: 1, start: 0, duration: 2 }] : []),
    });
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Gen", "midi");
    project.setTrackGenerator(track.id, line.settings());
    cleanups.push(() => project.dispose());
    const { GeneratorPlayback } = await import("../src/generator-playback");
    const generator = new GeneratorPlayback(track.id, {
      project: () => project,
      definitions: () => [line],
      touched: () => new Set(),
      warn: () => {},
    });
    const { host, sent } = device();
    const context = new OfflineAudioContext(1, 128, RATE);
    const scheduler = new ClipScheduler(context as unknown as AudioContext, () => {});
    const runtime = {
      kind: "midi",
      clips: [],
      controllerLanes: [],
      midi: host,
      deviceKeys: [],
      tuning: edo(24),
      generator,
    } as unknown as TrackRuntime;
    const map = project.tempoMap;
    const timeline = {
      beatToTime: (beat: number) => map.beatToSeconds(beat),
      timeToBeat: (time: number) => map.secondsToBeat(time),
    } as unknown as Timeline;
    const window = { beat: { start: 0, end: 8 }, time: { current: 0, lookAheadEnd: 4 }, own() {} } as unknown as TickWindow<Record<never, never>>;
    scheduler.scheduleArrangement([runtime], window, map, timeline, new LoopFold(0, 0, null));
    await scheduler.settled();
    expect(sent.find(({ data }) => data[0] === 0x91)!.data).toEqual([0x91, 61, 127]);
    expect(sent.find(({ data }) => data[0] === 0xe1)!.data).toEqual([0xe1, ...bend(-50)]);
    expect(sent.find(({ data }) => data[0] === 0x81)!).toMatchObject({ data: [0x81, 61, 0], when: 1 });
  });
});

describe("read_project shows the tables", () => {
  test("the song's table and each track's own table, or null", async () => {
    const project = new Project({ bpm: 120 });
    const keys = project.addTrack("Keys", "midi");
    project.addTrack("Bass", "midi");
    const context = new AudioContext({ sampleRate: RATE });
    const workspace = await Workspace.create(context, project);
    cleanups.push(async () => {
      workspace.dispose();
      project.dispose();
      await context.close();
    });
    const tools = mcpTools(workspace);
    const read = async () => decode((await tools.find((tool) => tool.name === "read_project")!.call({})).content) as Record<string, any>;
    expect((await read()).tuning).toBeNull();
    const table: Tuning = { reference: { key: 60, hz: 261.63 }, period: 1200, degrees: [0, 120, 270, 540, 670, 785, 950] };
    const applied = await tools
      .find((tool) => tool.name === "apply_edits")!
      .call({
        expectedVersion: project.cells.version.value,
        label: "Tune",
        ops: [
          { type: "setTuning", tuning: table },
          { type: "setTrackTuning", trackId: keys.id, tuning: edo(24, 261.63) },
        ],
      });
    expect(JSON.parse(applied.content).status).toBe("applied");
    const view = await read();
    expect(view.tuning).toEqual(table);
    expect(view.tracks.map((track: { tuning: unknown }) => track.tuning)).toEqual([edo(24, 261.63), null]);
    const refused = await tools
      .find((tool) => tool.name === "apply_edits")!
      .call({
        expectedVersion: project.cells.version.value,
        label: "Bad",
        ops: [{ type: "setTuning", tuning: { reference: { key: 60, hz: 261.63 }, period: 1200, degrees: [5] } }],
      });
    expect(JSON.parse(refused.content).status).toBe("rejected");
  }, 60_000);
});
