import { ManualTickSource } from "@audiorective/clock";
import type { SoundFactory } from "@audiorective/core";
import { afterEach, describe, expect, test } from "vitest";
import {
  Project,
  Workspace,
  defineGenerator,
  generatorDeviceId,
  openWorkspace,
  renderMixRange,
  renderSession,
  saveWorkspace,
  sessionFor,
  type GeneratorDefinition,
  type BeatRange,
  type GeneratorRequest,
  type WorkspaceOptions,
} from "../src";
import { generatorRandom } from "../src/generator";
import { LiveCapture, played } from "./helpers/live-capture";

const RATE = 48_000;
const QUANTUM = 128;

/** The "Freeze a generator into a clip" recipe of docs/daw.md, verbatim in behaviour: keep the two in step. */
function freeze(workspace: Workspace, trackId: string, range: BeatRange, author?: string) {
  const project = workspace.project;
  const length = range.endBeat - range.startBeat;
  const track = project.tracks.find((item) => item.id === trackId);
  const hindering = track?.clips.find((clip) => clip.time < range.endBeat && clip.time + clip.duration > range.startBeat);
  if (hindering) throw new RangeError(`Freeze needs a range that overlaps no clip of the track; clip "${hindering.id}" is in it.`);
  const notes = workspace.generatedNotes(trackId, range).map((note) => {
    const start = note.start - range.startBeat;
    return { ...note, start, duration: Math.min(note.duration, length - start) };
  });
  return project.edit(
    "Freeze generator",
    () => {
      const clip = project.addMidiClip(trackId, { notes, duration: length }, range.startBeat);
      project.setTrackGenerator(trackId, null);
      return clip;
    },
    author === undefined ? {} : { author },
  );
}
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A 1 kHz click 20 ms long: one hit per note, level by velocity. */
const click: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { frequency: 1000 });
  const gain = new GainNode(context, { gain: 0.5 });
  osc.connect(gain);
  return { output: gain, sources: [osc], duration: 0.02 };
};
/** A tone held until its note ends. */
const held: SoundFactory = (context) => new OscillatorNode(context, { frequency: 440 });

/** What a recording generator was asked: every window's request, as the JSON of what a generator can read. */
type Asked = Map<number, string[]>;
const describeRequest = ({ random: _random, ...request }: GeneratorRequest) => JSON.stringify(request);

/** Notes on the beats the seed picks: a note on every beat `k` where `random(k) < density`, at a velocity from `level`, lasting `length` beats. */
function pulse(asked?: Asked, id = "test.pulse") {
  return defineGenerator({
    id,
    name: "Pulse",
    parameters: [
      { id: "density", name: "Density", min: 0, max: 1, default: 1 },
      { id: "level", name: "Level", min: 0, max: 1, default: 1 },
      { id: "length", name: "Length", min: 0.1, max: 8, default: 0.25 },
      { id: "pitch", name: "Pitch", min: 0, max: 127, default: 60, step: 1 },
    ],
    generate: (request) => {
      if (asked) asked.set(request.fromBeat, [...(asked.get(request.fromBeat) ?? []), describeRequest(request)]);
      const { fromBeat, values, random } = request;
      return random(fromBeat) < values.density
        ? [{ pitch: values.pitch, velocity: 0.2 + 0.8 * values.level, start: fromBeat, duration: values.length }]
        : [];
    },
  });
}

/** The beats `[0, count)` a seed picks at `density`. */
const picked = (seed: number, count: number, density: number) => {
  const random = generatorRandom(seed);
  return Array.from({ length: count }, (_, beat) => beat).filter((beat) => random(beat) < density);
};

function song(definition: GeneratorDefinition, settings: Parameters<GeneratorDefinition["settings"]>[0] = {}, bpm = 120) {
  const project = new Project({ bpm });
  const track = project.addTrack("Lead", "midi");
  project.setTrackGenerator(track.id, definition.settings(settings));
  cleanups.push(() => project.dispose());
  return { project, track, instruments: { [track.id]: { sound: click, release: 0.001 } } };
}

/** Offline render of the whole song with actions at given seconds; the transport ticks every 25 ms as live. */
async function playOffline(
  project: Project,
  seconds: number,
  options: WorkspaceOptions,
  setup: (workspace: Workspace) => void = () => undefined,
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
  const pending = [...actions].sort((a, b) => a.at - b.at);
  setup(workspace);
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
  const warnings = [...workspace.cells.warnings.value];
  workspace.dispose();
  return { samples: buffer.getChannelData(0), warnings };
}

/** A live-context Workspace for renders and edits. */
async function open(project: Project, options: WorkspaceOptions) {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, options);
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
  });
  return { workspace, context };
}

async function mix(workspace: Workspace, startSeconds: number, endSeconds: number) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds, endSeconds },
    prerollSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels[0];
}

const onsets = (x: ArrayLike<number>, threshold = 0.02, gap = 0.05) => {
  const found: number[] = [];
  let last = -Infinity;
  for (let i = 0; i < x.length; i++)
    if (Math.abs(x[i]) > threshold) {
      if (i - last > RATE * gap) found.push(i / RATE);
      last = i;
    }
  return found;
};
const peak = (x: ArrayLike<number>, from: number, to: number) => {
  let max = 0;
  for (let i = Math.round(from * RATE); i < Math.min(x.length, Math.round(to * RATE)); i++) max = Math.max(max, Math.abs(x[i]));
  return max;
};
const near = (found: readonly number[], expected: readonly number[], tolerance = 3 / RATE) => {
  expect(found).toHaveLength(expected.length);
  found.forEach((time, index) => expect(Math.abs(time - expected[index])).toBeLessThanOrEqual(tolerance));
};
const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  expect(a.length).toBe(b.length);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i] - b[i]));
  return diff;
};

describe("generated tracks", () => {
  test("generated notes are audible in renderMixRange at their beats, and two renders are identical", async () => {
    const definition = pulse();
    const { project, instruments } = song(definition, { seed: 5, values: { density: 0.5 } });
    const { workspace } = await open(project, { generators: [definition], instruments });
    const expected = picked(5, 8, 0.5);
    expect(expected.length).toBeGreaterThan(1);
    expect(expected.length).toBeLessThan(8);
    const first = await mix(workspace, 0, 4);
    near(
      onsets(first),
      expected.map((beat) => beat / 2),
    );
    expect(maxDiff(first, await mix(workspace, 0, 4))).toBe(0);
    // A range that starts mid-song hears the same notes at the same beats.
    const later = await mix(workspace, 1.5, 4);
    near(
      onsets(later),
      expected.filter((beat) => beat >= 3).map((beat) => beat / 2 - 1.5),
    );
  });

  test("a live-style offline render equals renderMixRange, and generate gets the same request for the same window", async () => {
    const liveAsked: Asked = new Map();
    const renderAsked: Asked = new Map();
    let sink = renderAsked;
    const definition = defineGenerator({
      ...pulse(),
      generate: (request) => {
        sink.set(request.fromBeat, [...(sink.get(request.fromBeat) ?? []), describeRequest(request)]);
        return pulse().generate(request);
      },
    });
    const { project, instruments } = song(definition, { seed: 9, values: { density: 0.6, level: 0.5 } });
    // A chord on another track, so the request carries song notes that differ per window.
    const chords = project.addTrack("Chords", "midi");
    project.addMidiClip(chords.id, { duration: 8, notes: [{ pitch: 64, velocity: 0.5, start: 1, duration: 3 }] }, 2);
    const { workspace } = await open(project, { generators: [definition], instruments });
    const rendered = await mix(workspace, 0, 3);
    sink = liveAsked;
    const { samples, warnings } = await playOffline(project.snapshot(), 3, { generators: [definition], instruments });
    expect(warnings).toEqual([]);
    expect(maxDiff(samples, rendered)).toBeLessThanOrEqual(1e-6);
    expect(onsets(samples).length).toBeGreaterThan(0);
    // Every window both asked got the identical request, and the requests carry the chord.
    const shared = [...liveAsked.keys()].filter((beat) => renderAsked.has(beat));
    expect(shared.length).toBeGreaterThanOrEqual(6);
    for (const beat of shared) expect(new Set([...liveAsked.get(beat)!, ...renderAsked.get(beat)!]).size).toBe(1);
    const atFour = JSON.parse(liveAsked.get(4)![0]) as GeneratorRequest;
    expect(atFour).toMatchObject({ fromBeat: 4, toBeat: 5, seed: 9, values: { density: 0.6, level: 0.5 } });
    expect(atFour.song.notes).toEqual([{ trackId: chords.id, pitch: 64, velocity: 64 / 127, start: 3, duration: 3 }]);
    expect(atFour.song.trackId).toBe(workspace.project.tracks[0].id);
  });

  test("a loop wrap plays the loop's beats again, the same notes each pass", async () => {
    const asked: Asked = new Map();
    const definition = pulse(asked);
    // A seed that plays a beat before the loop and exactly one beat inside it, so a pass is told from silence and from its neighbours.
    const seed = Array.from({ length: 200 }, (_, n) => n).find(
      (n) => picked(n, 2, 0.5).length === 1 && picked(n, 4, 0.5).filter((beat) => beat >= 2).length === 1,
    )!;
    const { project, instruments } = song(definition, { seed, values: { density: 0.5 } });
    const inLoop = picked(seed, 4, 0.5).filter((beat) => beat >= 2);
    const { samples, warnings } = await playOffline(project, 6, { generators: [definition], instruments }, (workspace) => {
      workspace.loop.setRegion({ startBeat: 2, endBeat: 4 });
      workspace.loop.setEnabled(true);
    });
    expect(warnings).toEqual([]);
    // Beats 0 and 1, then beats 2 and 3 over and over: every pass is one second.
    const lead = picked(seed, 2, 0.5).map((beat) => beat / 2);
    const pass = inLoop.map((beat) => beat / 2 - 1);
    const expected = [...lead, ...[1, 2, 3, 4, 5].flatMap((n) => pass.map((time) => time + n))].filter((time) => time < 6);
    near(onsets(samples), expected);
    // The loop's windows were asked once and kept.
    expect(asked.get(2)).toHaveLength(1);
    expect(asked.get(3)).toHaveLength(1);
  });

  test("a seek plays the notes of the new position, and a seek before play starts there", async () => {
    const definition = pulse();
    const { project, instruments } = song(definition, { seed: 21, values: { density: 0.5 } });
    const wanted = picked(21, 16, 0.5);
    const { samples } = await playOffline(project, 3, { generators: [definition], instruments }, (workspace) => workspace.seek(2.25));
    // Position 2.25 s is beat 4.5: the first note is the next picked beat after it.
    near(
      onsets(samples),
      wanted.filter((beat) => beat >= 4.5 && beat / 2 - 2.25 < 3).map((beat) => beat / 2 - 2.25),
    );
    // Seeking while playing: at 1.25 s of the render the playhead jumps to beat 8 (4 s).
    const jumped = await playOffline(project, 3, { generators: [definition], instruments }, undefined, [
      { at: 1.25, run: (workspace) => workspace.seek(4) },
    ]);
    const early = wanted.filter((beat) => beat / 2 < 1.25).map((beat) => beat / 2);
    const after = wanted.filter((beat) => beat >= 8 && beat / 2 - 2.75 < 3).map((beat) => beat / 2 - 2.75);
    const heard = onsets(jumped.samples);
    near(
      heard.filter((time) => time < 1.25 - 1e-3),
      early,
    );
    near(
      heard.filter((time) => time >= 1.25 - 1e-3),
      after,
      0.03,
    );
  });

  test("a parameter lane changes what is generated window by window", async () => {
    const asked: Asked = new Map();
    const definition = pulse(asked);
    const { project, track, instruments } = song(definition);
    project.setParameterAutomation(generatorDeviceId(track.id), "level", [
      { time: 0, value: 0, shape: "linear" },
      { time: 2, value: 1, shape: "hold" },
    ]);
    const { samples } = await playOffline(project, 2.5, { generators: [definition], instruments });
    // A note on every beat (0.5 s); its velocity follows the lane at the start of its beat.
    const level = (beat: number) => Math.min(1, beat / 2 / 2);
    const peaks = [0, 1, 2, 3, 4].map((beat) => peak(samples, beat / 2, beat / 2 + 0.1));
    for (const beat of [0, 1, 2, 3, 4]) {
      const velocity = Math.round((0.2 + 0.8 * level(beat)) * 127) / 127;
      expect(peaks[beat] / peaks[4]).toBeCloseTo(velocity / (Math.round(1 * 127) / 127), 1);
      expect(JSON.parse(asked.get(beat)![0]).values.level).toBeCloseTo(level(beat), 9);
    }
    expect(peaks[0]).toBeLessThan(peaks[2]);
    expect(peaks[2]).toBeLessThan(peaks[4]);
  });

  test("save and reopen render the same, with the generator, its seed and its lane", async () => {
    const definition = pulse();
    const { project, track, instruments } = song(definition, { seed: 12, values: { density: 0.5, length: 0.5 } });
    project.setParameterAutomation(generatorDeviceId(track.id), "level", [
      { time: 0, value: 0.2, shape: "linear" },
      { time: 3, value: 1, shape: "hold" },
    ]);
    const { workspace, context } = await open(project, { generators: [definition], instruments });
    const before = await mix(workspace, 0, 4);
    expect(onsets(before).length).toBeGreaterThan(0);
    const bytes = await saveWorkspace(workspace);
    const reopened = await openWorkspace(context, bytes, { generators: [definition], instruments });
    cleanups.push(() => reopened.dispose());
    expect(reopened.cells.warnings.value).toEqual([]);
    expect(JSON.stringify(reopened.project.tracks[0].generator)).toBe(JSON.stringify(project.tracks[0].generator));
    expect(maxDiff(await mix(reopened, 0, 4), before)).toBe(0);
  });

  test("the freeze recipe writes the generated notes into a clip that renders the same, and Undo puts the generator back", async () => {
    const definition = pulse();
    const { project, track, instruments } = song(definition, { seed: 4, values: { density: 0.5, length: 0.25 } });
    const { workspace } = await open(project, { generators: [definition], instruments });
    const generated = await mix(workspace, 0, 4);
    const clip = freeze(workspace, track.id, { startBeat: 0, endBeat: 8 }, "Ada");
    await workspace.flush();
    const frozen = workspace.project.tracks[0];
    expect(frozen.generator).toBeNull();
    expect(frozen.clips).toHaveLength(1);
    expect(clip.time).toBe(0);
    expect(clip.duration).toBe(8);
    expect(clip.midi.notes.value.map((note) => note.start)).toEqual(picked(4, 8, 0.5));
    expect(workspace.project.cells.history.value.undo).toBe("Freeze generator");
    expect(workspace.project.cells.historyEntries.value[0]).toMatchObject({ label: "Freeze generator", author: "Ada" });
    expect(maxDiff(await mix(workspace, 0, 4), generated)).toBeLessThanOrEqual(1e-6);
    // One step takes it back.
    expect(workspace.project.undo().status).toBe("applied");
    await workspace.flush();
    expect(workspace.project.tracks[0].generator).not.toBeNull();
    expect(workspace.project.tracks[0].clips).toHaveLength(0);
    expect(maxDiff(await mix(workspace, 0, 4), generated)).toBe(0);
  });

  test("generatedNotes returns the notes that start in the range, uncut, the same on every ask, and writes nothing", async () => {
    const definition = pulse();
    const { project, track, instruments } = song(definition, { seed: 4, values: { density: 0.5, length: 0.25 } });
    const { workspace } = await open(project, { generators: [definition], instruments });
    const version = project.cells.version.value;
    const first = workspace.generatedNotes(track.id, { startBeat: 0, endBeat: 8 });
    expect(first.map((note) => note.start)).toEqual(picked(4, 8, 0.5));
    expect(workspace.generatedNotes(track.id, { startBeat: 0, endBeat: 8 })).toEqual(first);
    // A sub-range is the same notes, and a note belongs to the range its start is in.
    const second = workspace.generatedNotes(track.id, { startBeat: 2, endBeat: 5 });
    expect(second).toEqual(first.filter((note) => note.start >= 2 && note.start < 5));
    for (const note of first) expect(Object.keys(note).sort()).toEqual(["duration", "pitch", "start", "velocity"]);
    expect(project.cells.version.value).toBe(version);
    expect(project.tracks[0].generator).not.toBeNull();
    expect(() => workspace.generatedNotes(track.id, { startBeat: 2, endBeat: 2 })).toThrow(RangeError);
  });

  test("the freeze recipe refuses what it cannot write and leaves the song as it was", async () => {
    const definition = pulse();
    const { project, track, instruments } = song(definition);
    const broken = defineGenerator({ ...pulse(undefined, "test.bad"), generate: () => [{ pitch: 60, velocity: 1, start: 99, duration: 1 }] });
    const { workspace } = await open(project, { generators: [definition, broken], instruments });
    const version = project.cells.version.value;
    expect(() => freeze(workspace, track.id, { startBeat: 2, endBeat: 2 })).toThrow(RangeError);
    expect(() => freeze(workspace, "nope", { startBeat: 0, endBeat: 2 })).toThrow(/generatedNotes needs track "nope" to have a generator/);
    project.setTrackGenerator(track.id, broken.settings());
    expect(() => freeze(workspace, track.id, { startBeat: 0, endBeat: 2 })).toThrow(/break its rules/);
    expect(project.tracks[0].clips).toHaveLength(0);
    expect(project.tracks[0].generator?.generator).toBe("test.bad");
    expect(project.cells.version.value).not.toBe(version);
    project.setTrackGenerator(track.id, pulse(undefined, "test.unknown").settings());
    expect(() => freeze(workspace, track.id, { startBeat: 0, endBeat: 2 })).toThrow(/in WorkspaceOptions.generators/);
  });

  test("the freeze recipe refuses a range that overlaps a clip of the track, and the generator stays", async () => {
    const definition = pulse();
    const { project, track, instruments } = song(definition);
    project.addMidiClip(track.id, { duration: 2, notes: [] }, 4);
    const { workspace } = await open(project, { generators: [definition], instruments });
    const version = project.cells.version.value;
    expect(() => freeze(workspace, track.id, { startBeat: 3, endBeat: 5 })).toThrow(/overlaps no clip of the track/);
    expect(project.cells.version.value).toBe(version);
    expect(project.tracks[0].generator).not.toBeNull();
    expect(project.tracks[0].clips).toHaveLength(1);
    expect(freeze(workspace, track.id, { startBeat: 0, endBeat: 4 }).time).toBe(0);
    expect(project.tracks[0].clips).toHaveLength(2);
  });

  test("a missing definition warns once and the track plays its clips only", async () => {
    const definition = pulse();
    const { project, track, instruments } = song(definition);
    project.addMidiClip(track.id, { duration: 4, notes: [{ pitch: 60, velocity: 1, start: 1, duration: 0.25 }] }, 0);
    const { samples, warnings } = await playOffline(project, 2.5, { instruments });
    near(onsets(samples), [0.5]);
    expect(warnings).toEqual([`Track "Lead" generator "test.pulse" is not in the Workspace's generators; the track plays its clips only.`]);
    // Live: one warning however many edits follow, and it goes when the definition is there.
    const { workspace } = await open(project, { instruments });
    expect(workspace.cells.warnings.value).toHaveLength(1);
    expect(workspace.cells.warningEntries.value.map((entry) => entry.code)).toEqual(["generator.not-defined"]);
    project.setDeviceParameter(generatorDeviceId(track.id), "level", 0.5);
    project.setTrackName(track.id, "Lead");
    await workspace.flush();
    expect(workspace.cells.warnings.value).toHaveLength(1);
    // A render refuses what the live Workspace only warns about.
    await expect(mix(workspace, 0, 2)).rejects.toThrow(/unresolved devices/);
  });

  test("a note that spans windows ends where it says, and a loop end or a seek cuts it", async () => {
    // One 3-beat note at beat 1 of every 4 beats (a note per window would hide a missing note-off).
    const definition = defineGenerator({
      id: "test.long",
      name: "Long",
      parameters: [],
      generate: ({ fromBeat }) => (fromBeat % 4 === 1 ? [{ pitch: 60, velocity: 1, start: fromBeat, duration: 3 }] : []),
    });
    const { project, instruments } = song(definition);
    const sustained = { ...instruments, [project.tracks[0].id]: { sound: held, release: 0.001 } };
    const { samples } = await playOffline(project, 5, { generators: [definition], instruments: sustained });
    // Beat 1 to 4 sounds (0.5 s to 2 s), silence until beat 5 (2.5 s) which sounds to the end of the render.
    expect(peak(samples, 0.1, 0.4)).toBeLessThan(1e-4);
    expect(peak(samples, 0.6, 1.9)).toBeGreaterThan(0.1);
    expect(peak(samples, 2.05, 2.45)).toBeLessThan(1e-4);
    expect(peak(samples, 2.6, 4)).toBeGreaterThan(0.1);
    // A loop of beats 0 to 2 ends the note at the loop's end (1 s) on every pass.
    const looped = await playOffline(project, 4, { generators: [definition], instruments: sustained }, (workspace) => {
      workspace.loop.setRegion({ startBeat: 0, endBeat: 2 });
      workspace.loop.setEnabled(true);
    });
    for (const pass of [0, 1, 2]) {
      expect(peak(looped.samples, pass + 0.6, pass + 0.95)).toBeGreaterThan(0.1);
      expect(peak(looped.samples, pass + 0.1, pass + 0.4)).toBeLessThan(1e-4);
    }
    expect(peak(looped.samples, 1.05, 1.45)).toBeLessThan(1e-4);
    // A seek into the middle of the note (beat 2.5, at 1 s of the render) ends it and starts nothing: the next note is beat 5, 1.25 s later.
    const sought = await playOffline(project, 4, { generators: [definition], instruments: sustained }, undefined, [
      { at: 1, run: (workspace) => workspace.seek(1.25) },
    ]);
    expect(peak(sought.samples, 0.6, 0.95)).toBeGreaterThan(0.1);
    expect(peak(sought.samples, 1.05, 2.2)).toBeLessThan(1e-4);
    expect(peak(sought.samples, 2.35, 3.9)).toBeGreaterThan(0.1);
  });

  test("a value changed while playing waits for the next window, and a note already started still ends where it said", async () => {
    const definition = defineGenerator({
      id: "test.tuned",
      name: "Tuned",
      parameters: [{ id: "length", name: "Length", min: 0.5, max: 4, default: 3 }],
      generate: ({ fromBeat, values }) => (fromBeat % 4 === 1 ? [{ pitch: 60, velocity: 1, start: fromBeat, duration: values.length }] : []),
    });
    const { project, track } = song(definition);
    const sustained = { [track.id]: { sound: held, release: 0.001 } };
    const { samples } = await playOffline(project, 4, { generators: [definition], instruments: sustained }, undefined, [
      { at: 0.75, run: (workspace) => workspace.project.setDeviceParameter(generatorDeviceId(track.id), "length", 1) },
    ]);
    // The note of beat 1 (0.5 s) was made with 3 beats: it ends at beat 4 (2 s). The note of beat 5 (2.5 s) lasts 1 beat: it ends at 3 s.
    expect(peak(samples, 1.1, 1.95)).toBeGreaterThan(0.1);
    expect(peak(samples, 2.05, 2.45)).toBeLessThan(1e-4);
    expect(peak(samples, 2.6, 2.95)).toBeGreaterThan(0.1);
    expect(peak(samples, 3.05, 3.9)).toBeLessThan(1e-4);
  });

  test("removing the generator while a note sounds ends it, and nothing more is made", async () => {
    const definition = defineGenerator({
      id: "test.long2",
      name: "Long",
      parameters: [],
      generate: ({ fromBeat }) => (fromBeat % 4 === 1 ? [{ pitch: 60, velocity: 1, start: fromBeat, duration: 3 }] : []),
    });
    const { project, track } = song(definition);
    const sustained = { [track.id]: { sound: held, release: 0.001 } };
    const { samples } = await playOffline(project, 4, { generators: [definition], instruments: sustained }, undefined, [
      { at: 1, run: (workspace) => workspace.project.setTrackGenerator(track.id, null) },
    ]);
    expect(peak(samples, 0.6, 0.95)).toBeGreaterThan(0.1);
    expect(peak(samples, 1.15, 3.9)).toBeLessThan(1e-4);
  });

  test("live playback on a real context is what the offline render makes of the same range", async () => {
    const definition = pulse();
    const { project, instruments } = song(definition, { seed: 8, values: { density: 0.6, level: 0.7 } });
    const { workspace, context } = await open(project, { generators: [definition], instruments });
    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output);
    await workspace.play();
    const startTime = workspace.transport.timeline.beatToTime(0);
    await played(context, (startTime - context.currentTime + 2.2) * 1000);
    workspace.stop();
    const { first, data } = await capture.stop();
    const offset = Math.round(startTime * RATE) - first;
    const offline = await mix(workspace, 0, 2);
    expect(onsets(offline).length).toBeGreaterThan(1);
    let diff = 0;
    for (let i = 0; i < offline.length; i++) diff = Math.max(diff, Math.abs(data[0][offset + i] - offline[i]));
    expect(diff).toBeLessThanOrEqual(1e-6);
  });

  test("renderSession leaves the Arrangement's generator out", async () => {
    const definition = pulse();
    const { project, track, instruments } = song(definition);
    const scene = sessionFor(project).addScene({ name: "A" });
    sessionFor(project).setMidiClip(
      { sceneId: scene.id, trackId: track.id },
      { duration: 4, notes: [{ pitch: 60, velocity: 1, start: 2, duration: 0.25 }] },
    );
    const { workspace } = await open(project, { generators: [definition], instruments });
    const result = await renderSession(workspace, { scenes: [scene.id], tailSeconds: 0 });
    if (result.status !== "rendered") throw new Error(result.status);
    near(onsets(result.audio.channels[0]), [1]);
    expect(project.tracks[0].generator).not.toBeNull();
  });

  test("Workspace options need unique generator IDs, and deviceParameters lists the generator's rows", async () => {
    const definition = pulse();
    const { project, track, instruments } = song(definition);
    const context = new AudioContext({ sampleRate: RATE });
    cleanups.push(() => context.close());
    await expect(Workspace.create(context, project, { generators: [definition, definition], instruments })).rejects.toThrow(/unique IDs/);
    const { workspace } = await open(project, { generators: [definition], instruments });
    expect(workspace.deviceParameters(generatorDeviceId(track.id)).map((row) => [row.id, row.kind, row.value])).toEqual([
      ["density", "generator", 1],
      ["level", "generator", 1],
      ["length", "generator", 0.25],
      ["pitch", "generator", 60],
    ]);
    expect(() => workspace.deviceParameters(generatorDeviceId("nope"))).toThrow(/no generator/);
    expect(workspace.deviceOptions.generators).toEqual([definition]);
  });
});
