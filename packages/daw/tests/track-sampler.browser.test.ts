import { ManualTickSource } from "@audiorective/clock";
import type { SoundFactory } from "@audiorective/core";
import { unzipSync } from "fflate";
import { afterEach, describe, expect, test } from "vitest";
import {
  Project,
  Workspace,
  defineGenerator,
  exportAudioFallbackTo,
  openWorkspace,
  renderMixRange,
  renderSession,
  renderStems,
  saveWorkspace,
  sessionFor,
  tuningFrequency,
  type Tuning,
  type TrackSamplerInput,
  type WorkspaceOptions,
} from "../src";
import { fillSession } from "./session-slots";

const RATE = 48_000;
const QUANTUM = 128;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const bundle = "/@fs" + new URL("../../../apps/daw-studio/public/plugin/oxo-synth2.wclap", import.meta.url).pathname.replace(/^\/@fs/, "");
const pluginId = "com.oxo.music.oxosynth2";
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A decaying sine burst: `hz` at a level `gain`, `seconds` long, deterministic. */
const burst = (hz: number, seconds: number, gain = 0.6) =>
  Float32Array.from(
    { length: Math.round(seconds * RATE) },
    (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / RATE) * Math.exp((-6 * i) / (seconds * RATE)),
  );
/** The same burst as page-made sound, for `instruments`. */
const pageBurst =
  (hz: number, seconds: number, gain = 0.6): SoundFactory =>
  (context) => {
    const buffer = new AudioBuffer({ length: Math.round(seconds * RATE), sampleRate: RATE, numberOfChannels: 1 });
    buffer.copyToChannel(burst(hz, seconds, gain), 0);
    const source = new AudioBufferSourceNode(context, { buffer });
    return { output: source, sources: [source], duration: seconds };
  };

const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let diff = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff = Math.max(diff, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  return diff;
};
const peak = (x: ArrayLike<number>, from = 0, to = Infinity) => {
  let best = 0;
  for (let i = Math.max(0, Math.round(from * RATE)); i < Math.min(x.length, Math.round(to * RATE)); i++) best = Math.max(best, Math.abs(x[i]));
  return best;
};
const hertz = (data: ArrayLike<number>, from: number, to: number): number => {
  const crossings: number[] = [];
  for (let i = Math.round(from * RATE) + 1; i < Math.round(to * RATE); i++)
    if (data[i - 1] < 0 && data[i] >= 0) crossings.push(i - 1 + -data[i - 1] / (data[i] - data[i - 1]));
  return ((crossings.length - 1) * RATE) / (crossings[crossings.length - 1] - crossings[0]);
};
const cents = (measured: number, expected: number) => 1200 * Math.log2(measured / expected);

const pitchedSampler: TrackSamplerInput = {
  zones: [
    {
      id: "tone",
      name: "Tone",
      audio: { sampleRate: RATE, channels: [burst(440, 1.5)] },
      rootNote: 69,
      lowNote: 0,
      highNote: 127,
      release: 0.05,
      volume: 0.9,
    },
  ],
};
const kitSampler: TrackSamplerInput = {
  zones: [
    { id: "kick", name: "Kick", audio: { sampleRate: RATE, channels: [burst(80, 0.25, 0.9)] }, lowNote: 36, highNote: 36 },
    { id: "snare", name: "Snare", audio: { sampleRate: RATE, channels: [burst(900, 0.2, 0.7), burst(700, 0.2, 0.7)] }, lowNote: 38, highNote: 38 },
    { id: "hat", name: "Hat", audio: { sampleRate: RATE, channels: [burst(5000, 0.08, 0.4)] }, lowNote: 42, highNote: 42, release: 0.01 },
  ],
};

/** Keys (a held tone, a chord and a run), Drums (a pattern of the three kit keys) and a Session scene on Keys. 120 BPM: a beat is 0.5 s. */
function song() {
  const project = new Project({ bpm: 120 });
  const keys = project.addTrack("Keys", "midi", { pan: -0.3 });
  const drums = project.addTrack("Drums", "midi", { volume: 0.8 });
  project.addMidiClip(
    keys.id,
    {
      duration: 8,
      notes: [
        { pitch: 69, velocity: 1, start: 0, duration: 2 },
        { pitch: 72, velocity: 0.6, start: 1, duration: 1 },
        { pitch: 76, velocity: 0.8, start: 3, duration: 0.5 },
      ],
    },
    0,
  );
  project.addMidiClip(
    drums.id,
    {
      duration: 8,
      notes: [36, 42, 38, 42, 36, 36, 38, 42].map((pitch, i) => ({ pitch, velocity: 0.5 + (i % 3) * 0.25, start: i, duration: 0.25 })),
    },
    0,
  );
  fillSession(project, keys.id, [{ duration: 4, notes: [{ pitch: 69, velocity: 1, start: 0, duration: 1 }] }]);
  fillSession(project, drums.id, [
    {
      duration: 4,
      notes: [
        { pitch: 36, velocity: 1, start: 0, duration: 0.25 },
        { pitch: 38, velocity: 1, start: 2, duration: 0.25 },
      ],
    },
  ]);
  project.setTrackSampler(keys.id, pitchedSampler);
  project.setTrackSampler(drums.id, kitSampler);
  return { project, keys, drums };
}

async function workspaceOf(project: Project, options: WorkspaceOptions = {}) {
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project, options);
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
    project.dispose();
  });
  return { workspace, context };
}
async function render(workspace: Workspace, range: { startBeat: number; endBeat: number } = { startBeat: 0, endBeat: 12 }, trackIds?: string[]) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range,
    prerollSeconds: 0,
    ...(trackIds ? { trackIds } : {}),
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels.map((channel) => Float32Array.from(channel));
}

/** Offline play of the Workspace with actions at given seconds; the transport ticks every 25 ms as live. */
async function playOffline(
  project: Project,
  seconds: number,
  options: WorkspaceOptions = {},
  actions: Array<{ at: number; run: (workspace: Workspace) => void }> = [],
) {
  const frames = Math.round(seconds * RATE);
  const context = new OfflineAudioContext(2, frames, RATE);
  const ticks = new ManualTickSource();
  const workspace = await Workspace.create(context as unknown as AudioContext, project, {
    destination: context.destination,
    tickSource: ticks,
    ...options,
  });
  expect(workspace.cells.warnings.value).toEqual([]);
  const pending = [...actions].sort((a, b) => a.at - b.at);
  while (pending[0]?.at === 0) pending.shift()!.run(workspace);
  await workspace.play();
  ticks.tick();
  await workspace.renderSettled();
  let index = 1;
  let previous = 0;
  const next = () => {
    previous = Math.max(Math.ceil((index++ * 0.025 * RATE) / QUANTUM) * QUANTUM, previous + QUANTUM);
    return previous < frames ? previous : undefined;
  };
  let stop = next();
  let suspended = stop === undefined ? undefined : context.suspend((stop - QUANTUM / 2) / RATE);
  const rendering = context.startRendering();
  while (stop !== undefined && suspended) {
    await suspended;
    while (pending.length && pending[0].at <= stop / RATE) pending.shift()!.run(workspace);
    ticks.tick();
    await workspace.renderSettled();
    stop = next();
    suspended = stop === undefined ? undefined : context.suspend((stop - QUANTUM / 2) / RATE);
    await context.resume();
  }
  const buffer = await rendering;
  workspace.dispose();
  return buffer.getChannelData(0);
}

describe("a song whose MIDI tracks play their saved samplers", () => {
  test("sounds with no instruments given, and saves, opens in a fresh Workspace and renders identically", async () => {
    const { project, keys, drums } = song();
    const { workspace, context } = await workspaceOf(project);
    expect(workspace.cells.warnings.value).toEqual([]);
    const original = await render(workspace);
    expect(peak(original[0])).toBeGreaterThan(0.2);
    // Each track is heard on its own.
    for (const id of [keys.id, drums.id]) expect(peak((await render(workspace, undefined, [id]))[0])).toBeGreaterThan(0.1);

    const bytes = await saveWorkspace(workspace);
    // The samples are WAV entries of the archive, not text in the state.
    const files = unzipSync(bytes);
    expect(Object.keys(files).filter((path) => path.startsWith("audiorective/sampler/"))).toHaveLength(4);
    expect(files["audiorective/state.json"].length).toBeLessThan(4000);

    const reopened = await openWorkspace(context, bytes);
    cleanups.push(() => reopened.dispose());
    expect(reopened.cells.warnings.value).toEqual([]);
    expect(reopened.project.tracks.map((track) => track.sampler?.zones.length)).toEqual([1, 3]);
    const again = await render(reopened);
    expect(maxDiff(original[0], again[0])).toBeLessThanOrEqual(1e-6);
    expect(maxDiff(original[1], again[1])).toBeLessThanOrEqual(1e-6);
    // And again from the reopened song's own save.
    const third = await openWorkspace(context, await saveWorkspace(reopened));
    cleanups.push(() => third.dispose());
    expect(maxDiff(original[0], (await render(third))[0])).toBeLessThanOrEqual(1e-6);
  }, 60_000);

  test("without the sampler the same song is silent, so the sound came from the file", async () => {
    const { project, keys, drums } = song();
    project.setTrackSampler(keys.id, null);
    project.setTrackSampler(drums.id, null);
    const { workspace } = await workspaceOf(project);
    expect(peak((await render(workspace))[0])).toBe(0);
  }, 30_000);

  test("a drum kit plays each zone on its key only: kick low, snare mid, hat bright, other keys silent", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Kit", "midi");
    project.addMidiClip(
      track.id,
      {
        notes: [
          { pitch: 36, velocity: 1, start: 0, duration: 0.25 },
          { pitch: 38, velocity: 1, start: 2, duration: 0.25 },
          { pitch: 42, velocity: 1, start: 4, duration: 0.25 },
          { pitch: 40, velocity: 1, start: 6, duration: 0.25 },
        ],
        duration: 8,
      },
      0,
    );
    project.setTrackSampler(track.id, kitSampler);
    const { workspace } = await workspaceOf(project);
    const [left] = await render(workspace, { startBeat: 0, endBeat: 8 });
    expect(Math.abs(cents(hertz(left, 0.02, 0.2), 80))).toBeLessThan(30);
    expect(Math.abs(cents(hertz(left, 1.02, 1.15), 900))).toBeLessThan(30);
    expect(peak(left, 2.0, 2.1)).toBeGreaterThan(0.05);
    // Key 40 has no zone: nothing there, and each zone sounds at its natural pitch (rootNote defaults to its own key).
    expect(peak(left, 3.0, 3.5)).toBe(0);
  }, 30_000);

  test("Session clips, renderSession, renderStems and the audio fallback play the saved sampler", async () => {
    const { project, keys, drums } = song();
    const { workspace } = await workspaceOf(project);
    const scene = sessionFor(project).scenes[0]!.id;
    const session = await renderSession(workspace, { scenes: [scene], tailSeconds: 0.2 });
    if (session.status !== "rendered") throw new Error(session.status);
    expect(peak(session.audio.channels[0])).toBeGreaterThan(0.2);

    const stems = await renderStems(workspace, { tailSeconds: 0.2 });
    if (stems.status !== "rendered") throw new Error(stems.status);
    expect(stems.warnings).toEqual([]);
    for (const id of [keys.id, drums.id]) expect(peak(stems.stems.find((stem) => stem.trackId === id)!.audio.channels[0])).toBeGreaterThan(0.1);

    const parts: Uint8Array[] = [];
    await exportAudioFallbackTo(workspace, new WritableStream({ write: (chunk) => void parts.push(chunk) }));
    const files = unzipSync(new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer()));
    const wavs = Object.entries(files).filter(([name]) => name.endsWith(".wav"));
    expect(wavs.length).toBeGreaterThanOrEqual(2);
    for (const [, bytes] of wavs) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let top = 0;
      for (let at = 44; at + 4 <= bytes.length; at += 4) top = Math.max(top, Math.abs(view.getFloat32(at, true)));
      expect(top).toBeGreaterThan(0.1);
    }

    // The live Session: launching the clip sounds it through the saved sampler.
    const launched = await playOffline(
      (() => {
        const copy = song();
        copy.project.removeTrack(copy.drums.id);
        return copy.project;
      })(),
      3,
      {},
      [{ at: 0.1, run: (w) => w.cells.session.value.tracks[w.project.tracks[0].id]!.clips[0]!.launch() }],
    );
    expect(peak(launched, 2.0, 2.4)).toBeGreaterThan(0.1);
  }, 90_000);

  test("a generator's notes play the saved sampler", async () => {
    const definition = defineGenerator({
      id: "test.beat",
      name: "Beat",
      parameters: [],
      generate: ({ fromBeat }) => (fromBeat % 2 === 0 ? [{ pitch: 36, velocity: 1, start: fromBeat, duration: 0.25 }] : []),
    });
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Gen", "midi");
    project.setTrackGenerator(track.id, definition.settings({}));
    project.setTrackSampler(track.id, kitSampler);
    const samples = await playOffline(project, 3, { generators: [definition] });
    expect(peak(samples, 0.9, 1.2)).toBeGreaterThan(0.2);
  }, 30_000);
});

describe("precedence: a device, then an instruments entry, then the saved sampler", () => {
  test("an instruments entry wins over the saved sampler, and equals a song with only that entry", async () => {
    const { project, keys } = song();
    const instruments = { [keys.id]: { sound: pageBurst(1000, 0.4), rootNote: 69 } };
    const withBoth = await render((await workspaceOf(project, { instruments })).workspace, undefined, [keys.id]);
    const bare = song();
    bare.project.setTrackSampler(bare.keys.id, null);
    const only = await render((await workspaceOf(bare.project, { instruments: { [bare.keys.id]: instruments[keys.id] } })).workspace, undefined, [
      bare.keys.id,
    ]);
    expect(peak(only[0])).toBeGreaterThan(0.1);
    expect(maxDiff(withBoth[0], only[0])).toBeLessThanOrEqual(1e-6);
    // Without the entry the saved sampler sounds, and differently.
    const saved = await render((await workspaceOf(song().project)).workspace, undefined, [keys.id]);
    expect(maxDiff(saved[0], only[0])).toBeGreaterThan(0.05);
  }, 60_000);

  test("a function for instruments that picks nothing leaves the track on its saved sampler", async () => {
    const { project, keys } = song();
    const { workspace } = await workspaceOf(project, { instruments: () => undefined });
    expect(peak((await render(workspace, undefined, [keys.id]))[0])).toBeGreaterThan(0.1);
  }, 30_000);

  test("a track's first device wins over both; removing the saved sampler changes nothing for it", async () => {
    const make = (withSampler: boolean, withInstrument: boolean) => {
      const project = new Project({ bpm: 120 });
      const track = project.addTrack("Synth", "midi");
      project.addMidiClip(track.id, { duration: 8, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 2 }] }, 0);
      project.addDevice(track.id, { kind: "webclap", pluginId, name: "Synth", vendor: "", version: "", bundleUrl: bundle });
      if (withSampler) project.setTrackSampler(track.id, pitchedSampler);
      const instruments = withInstrument ? { [track.id]: { sound: pageBurst(1000, 0.4) } } : undefined;
      return { project, track, instruments };
    };
    const plain = make(false, false);
    const reference = await render((await workspaceOf(plain.project, { workletUrl: worklet })).workspace, { startBeat: 0, endBeat: 4 });
    expect(peak(reference[0])).toBeGreaterThan(0.01);
    for (const [sampler, instrument] of [
      [true, false],
      [true, true],
    ] as const) {
      const other = make(sampler, instrument);
      const { workspace } = await workspaceOf(other.project, { workletUrl: worklet, instruments: other.instruments });
      expect(workspace.cells.warnings.value).toEqual([]);
      const heard = await render(workspace, { startBeat: 0, endBeat: 4 });
      expect(maxDiff(heard[0], reference[0])).toBeLessThanOrEqual(1e-6);
    }
  }, 90_000);
});

describe("overlapping zones", () => {
  test("a note sounds every zone that holds it, layered", async () => {
    const make = (zones: TrackSamplerInput["zones"]) => {
      const project = new Project({ bpm: 120 });
      const track = project.addTrack("Layer", "midi");
      project.addMidiClip(track.id, { duration: 8, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 1 }] }, 0);
      project.setTrackSampler(track.id, { zones });
      return project;
    };
    const a = { id: "a", audio: { sampleRate: RATE, channels: [burst(300, 0.6, 0.3)] }, rootNote: 60, volume: 1 };
    const b = { id: "b", audio: { sampleRate: RATE, channels: [burst(450, 0.6, 0.3)] }, rootNote: 60, lowNote: 50, highNote: 70 };
    const alone = async (zone: typeof a) => render((await workspaceOf(make([zone]))).workspace, { startBeat: 0, endBeat: 4 });
    const [onlyA, onlyB] = [await alone(a), await alone(b)];
    const both = await render((await workspaceOf(make([a, b]))).workspace, { startBeat: 0, endBeat: 4 });
    // The layered render is the sum of the two zones played alone.
    const sum = onlyA[0].map((value, i) => value + onlyB[0][i]);
    expect(maxDiff(both[0], sum)).toBeLessThan(1e-5);
    expect(peak(both[0])).toBeGreaterThan(peak(onlyA[0]));
    // A note outside b's range sounds only zone a.
    const project = make([a, b]);
    project.setTrackSampler(project.tracks[0].id, {
      zones: [
        { id: "a", rootNote: 60 },
        { id: "b", rootNote: 60, lowNote: 61, highNote: 70 },
      ],
    });
    const split = await render((await workspaceOf(project)).workspace, { startBeat: 0, endBeat: 4 });
    expect(maxDiff(split[0], onlyA[0])).toBeLessThan(1e-5);
  }, 60_000);
});

describe("tuning and expression", () => {
  const edo24: Tuning = {
    reference: { key: 60, hz: tuningFrequency(null, 60) },
    period: 1200,
    degrees: Array.from({ length: 24 }, (_, i) => i * 50),
  };
  const oneNote = (key: number, detune?: number) => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Tone", "midi");
    project.addMidiClip(track.id, { duration: 8, notes: [{ pitch: key, velocity: 1, start: 0, duration: 4, ...(detune ? { detune } : {}) }] }, 0);
    const sine = new Float32Array(Math.round(6 * RATE));
    for (let i = 0; i < sine.length; i++) sine[i] = Math.sin((2 * Math.PI * 440 * i) / RATE);
    project.setTrackSampler(track.id, { zones: [{ id: "sine", audio: { sampleRate: RATE, channels: [sine] }, rootNote: 69 }] });
    return { project, track };
  };
  const heard = async (song: { project: Project }) =>
    hertz((await render((await workspaceOf(song.project)).workspace, { startBeat: 0, endBeat: 3.6 }))[0], 0.2, 1.6);

  test("a plain key sounds its 12-TET pitch, and a song table moves it", async () => {
    expect(Math.abs(cents(await heard(oneNote(61)), 440 * 2 ** (-8 / 12)))).toBeLessThan(2);
    const tuned = oneNote(61);
    tuned.project.setTuning(edo24);
    expect(Math.abs(cents(await heard(tuned), tuningFrequency(edo24, 61)))).toBeLessThan(2);
    const own = oneNote(61);
    own.project.setTuning(edo24);
    own.project.setTrackTuning(own.track.id, null);
    expect(Math.abs(cents(await heard(own), tuningFrequency(edo24, 61)))).toBeLessThan(2);
  }, 60_000);

  test("a note's detune bends the stored sampler by that many cents", async () => {
    expect(Math.abs(cents(await heard(oneNote(69, 100)), 440 * 2 ** (100 / 1200)))).toBeLessThan(2);
  }, 30_000);
});

describe("live edits", () => {
  test("setting the sampler while the song plays sounds from the next note; removing it silences the track", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Live", "midi");
    project.addMidiClip(track.id, { duration: 16, notes: [0, 2, 4, 6].map((start) => ({ pitch: 36, velocity: 1, start, duration: 0.25 })) }, 0);
    const samples = await playOffline(project, 4.5, {}, [
      { at: 0.4, run: () => project.setTrackSampler(track.id, kitSampler) },
      { at: 2.4, run: () => project.setTrackSampler(track.id, null) },
    ]);
    // Notes at 0 s and 3 s: the first is before the sampler exists and the last after it went.
    expect(peak(samples, 0, 0.3)).toBe(0);
    expect(peak(samples, 1.0, 1.3)).toBeGreaterThan(0.2);
    expect(peak(samples, 2.0, 2.3)).toBeGreaterThan(0.2);
    expect(peak(samples, 3.0, 4.4)).toBeLessThan(1e-4);
    project.dispose();
  }, 60_000);

  test("changing a zone's range while playing applies to the next note", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Live", "midi");
    project.addMidiClip(track.id, { duration: 16, notes: [0, 2, 4].map((start) => ({ pitch: 36, velocity: 1, start, duration: 0.25 })) }, 0);
    project.setTrackSampler(track.id, kitSampler);
    // The kick moves to key 40 (its sample kept by id); the other zones are given again as they were.
    const moved = kitSampler.zones.map(({ audio: _audio, ...zone }) => (zone.id === "kick" ? { ...zone, lowNote: 40, highNote: 40 } : zone));
    const samples = await playOffline(project, 3.5, {}, [{ at: 0.6, run: () => project.setTrackSampler(track.id, { zones: moved }) }]);
    expect(peak(samples, 0, 0.3)).toBeGreaterThan(0.2);
    expect(peak(samples, 1.0, 2.9)).toBe(0);
    project.dispose();
  }, 60_000);

  test("an undo that restores the sampler plays it again", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Live", "midi");
    project.addMidiClip(track.id, { duration: 16, notes: [0, 2, 4].map((start) => ({ pitch: 36, velocity: 1, start, duration: 0.25 })) }, 0);
    project.edit("Kit", () => project.setTrackSampler(track.id, kitSampler));
    const samples = await playOffline(project, 3.5, {}, [
      { at: 0.4, run: () => project.edit("Clear", () => project.setTrackSampler(track.id, null)) },
      { at: 1.4, run: () => project.undo() },
    ]);
    expect(peak(samples, 0, 0.3)).toBeGreaterThan(0.2);
    expect(peak(samples, 1.0, 1.3)).toBe(0);
    expect(peak(samples, 2.0, 2.3)).toBeGreaterThan(0.2);
    project.dispose();
  }, 60_000);
});

describe("a sample that cannot be decoded", () => {
  test("opens with a warning in cells.warnings, the other zones play", async () => {
    const { project, drums } = song();
    const { workspace, context } = await workspaceOf(project);
    const bytes = await saveWorkspace(workspace);
    const files = unzipSync(bytes);
    const { zipSync, strToU8 } = await import("fflate");
    files[`audiorective/sampler/${drums.id}/snare.wav`] = strToU8("this is not audio");
    const reopened = await openWorkspace(context, zipSync(files));
    cleanups.push(() => reopened.dispose());
    expect(reopened.cells.warnings.value.some((message) => message.includes("snare") && message.includes("could not be read"))).toBe(true);
    expect(reopened.project.tracks[1].sampler!.zones.map((zone) => zone.id)).toEqual(["kick", "hat"]);
    expect(peak((await render(reopened, undefined, [drums.id]))[0])).toBeGreaterThan(0.1);
  }, 60_000);
});

describe("opening from a Blob", () => {
  test("a Blob source opens the same song", async () => {
    const { project } = song();
    const { workspace, context } = await workspaceOf(project);
    const bytes = await saveWorkspace(workspace);
    const reopened = await openWorkspace(context, new Blob([bytes as BlobPart]));
    cleanups.push(() => reopened.dispose());
    expect(reopened.cells.warnings.value).toEqual([]);
    expect(reopened.project.tracks.map((track) => track.sampler?.zones.map((zone) => zone.id))).toEqual([["tone"], ["kick", "snare", "hat"]]);
  }, 30_000);
});

describe("choke groups", () => {
  // Open hat (key 46) rings 2 s; a closed hat (key 42) at beat 1 (0.5 s) cuts it when both are in group "hat".
  const make = (group: string | undefined, closedGroup = group) => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Hats", "midi");
    project.addMidiClip(
      track.id,
      {
        duration: 8,
        notes: [
          { pitch: 46, velocity: 1, start: 0, duration: 3 },
          { pitch: 42, velocity: 1, start: 1, duration: 0.25 },
        ],
      },
      0,
    );
    project.setTrackSampler(track.id, {
      zones: [
        {
          id: "open",
          audio: { sampleRate: RATE, channels: [Float32Array.from({ length: 2 * RATE }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 600 * i) / RATE))] },
          lowNote: 46,
          highNote: 46,
          release: 0.02,
          ...(group ? { chokeGroup: group } : {}),
        },
        {
          id: "closed",
          audio: {
            sampleRate: RATE,
            channels: [Float32Array.from({ length: 0.05 * RATE }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 3000 * i) / RATE))],
          },
          lowNote: 42,
          highNote: 42,
          ...(closedGroup ? { chokeGroup: closedGroup } : {}),
        },
      ],
    });
    return { project, track };
  };

  test("a closed hat cuts the open hat's ring in a render, and not without a shared group", async () => {
    const free = await render((await workspaceOf(make(undefined).project)).workspace, { startBeat: 0, endBeat: 4 });
    const grouped = await render((await workspaceOf(make("hat").project)).workspace, { startBeat: 0, endBeat: 4 });
    const apart = await render((await workspaceOf(make("hat", "other").project)).workspace, { startBeat: 0, endBeat: 4 });
    // Before the closed hat the two are identical; after its fade (0.02 s) the open hat is silent only when grouped.
    expect(maxDiff(free[0].subarray(0, Math.round(0.49 * RATE)), grouped[0].subarray(0, Math.round(0.49 * RATE)))).toBeLessThan(1e-6);
    expect(peak(free[0], 0.6, 1.5)).toBeGreaterThan(0.3);
    expect(peak(grouped[0], 0.6, 1.5)).toBeLessThan(1e-3);
    expect(peak(apart[0], 0.6, 1.5)).toBeGreaterThan(0.3);
    // The closed hat itself still sounds.
    expect(peak(grouped[0], 0.5, 0.55)).toBeGreaterThan(0.05);
  }, 60_000);

  test("it is the same in renderStems and after save and open", async () => {
    const { project, track } = make("hat");
    const { workspace, context } = await workspaceOf(project);
    const stems = await renderStems(workspace, { tailSeconds: 0 });
    if (stems.status !== "rendered") throw new Error(stems.status);
    const stem = stems.stems.find((candidate) => candidate.trackId === track.id)!.audio.channels[0];
    expect(peak(stem, 0.6, 1.5)).toBeLessThan(1e-3);
    expect(peak(stem, 0.5, 0.55)).toBeGreaterThan(0.05);
    const reopened = await openWorkspace(context, await saveWorkspace(workspace));
    cleanups.push(() => reopened.dispose());
    const again = await render(reopened, { startBeat: 0, endBeat: 4 });
    expect(peak(again[0], 0.6, 1.5)).toBeLessThan(1e-3);
  }, 60_000);

  test("it cuts live too, and a note in another group does not", async () => {
    const live = await playOffline(make("hat").project, 2);
    expect(peak(live, 0.6, 1.5)).toBeLessThan(1e-3);
    expect(peak(live, 0.5, 0.55)).toBeGreaterThan(0.05);
    const free = await playOffline(make("hat", "other").project, 2);
    expect(peak(free, 0.6, 1.5)).toBeGreaterThan(0.3);
  }, 60_000);

  test("a hit does not cut its own zone, only the other zones of the group", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Hats", "midi");
    project.addMidiClip(
      track.id,
      {
        duration: 8,
        notes: [
          { pitch: 46, velocity: 1, start: 0, duration: 3 },
          { pitch: 46, velocity: 1, start: 1, duration: 0.25 },
        ],
      },
      0,
    );
    project.setTrackSampler(track.id, {
      zones: [
        {
          id: "open",
          audio: { sampleRate: RATE, channels: [Float32Array.from({ length: 2 * RATE }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 600 * i) / RATE))] },
          lowNote: 46,
          highNote: 46,
          chokeGroup: "hat",
        },
      ],
    });
    const out = await render((await workspaceOf(project)).workspace, { startBeat: 0, endBeat: 4 });
    expect(peak(out[0], 0.6, 1.5)).toBeGreaterThan(0.3);
  }, 60_000);
});
