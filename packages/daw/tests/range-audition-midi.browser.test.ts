import type { SoundFactory } from "@audiorective/core";
import { afterEach, expect, test, vi } from "vitest";
import { Project, Workspace, type MidiClip } from "../src";
import { played } from "./helpers/live-capture";

const RATE = 48_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A 1 kHz click 20 ms long, made with plain Web Audio. */
const click: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { frequency: 1000 });
  const gain = new GainNode(context, { gain: 0.5 });
  osc.connect(gain);
  return { output: gain, sources: [osc], duration: 0.02 };
};

/** The instrument a MIDI track plays into, which the Arrangement and the audition both send to. */
const sinkOf = (workspace: Workspace, trackId: string) =>
  (workspace as unknown as { tracks: Map<string, { midi: { scheduleMidi: (...args: unknown[]) => unknown; allNotesOff: () => void } }> }).tracks.get(
    trackId,
  )!.midi;

type Sent = { data: number[]; when: number };
type Note = { pitch: number; start: number; duration: number };

/** 120 BPM, so a beat is 0.5 s. Each MIDI track holds one clip at beat 0 with the given notes (in beats). */
async function setup(tracks: Array<{ notes: Note[]; duration?: number }>, withAudio = false) {
  const project = new Project({ bpm: 120 });
  const midi = tracks.map((spec) => {
    const track = project.addTrack("Keys", "midi");
    const clip = project.addMidiClip(track.id, { notes: spec.notes.map((note) => ({ ...note, velocity: 0.8 })), duration: spec.duration ?? 8 }, 0);
    return { track, clip };
  });
  const audio = withAudio ? project.addTrack("Take", "audio") : undefined;
  if (audio) project.addAudioClip(audio.id, { sampleRate: RATE, channels: [new Float32Array(4 * RATE).fill(0.1)] }, 0);
  const context = new AudioContext({ sampleRate: RATE });
  const instruments = Object.fromEntries(midi.map(({ track }) => [track.id, { sound: click }]));
  const workspace = await Workspace.create(context, project, { instruments });
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  // Record every message the track's instrument is sent, in call order.
  const logs = midi.map(({ track }) => {
    const sink = sinkOf(workspace, track.id);
    const log: Sent[] = [];
    const original = sink.scheduleMidi.bind(sink);
    sink.scheduleMidi = (data, when, ...rest) => {
      log.push({ data: [...(data as ArrayLike<number>)], when: when as number });
      return original(data, when, ...rest);
    };
    return log;
  });
  return { project, workspace, context, midi, logs, audio };
}

const ons = (log: Sent[], pitch: number) => log.filter(({ data }) => (data[0] & 0xf0) === 0x90 && data[1] === pitch && data[2] > 0);
const offs = (log: Sent[], pitch: number) => log.filter(({ data }) => (data[0] & 0xf0) === 0x80 && data[1] === pitch);
const peak = (data: Float32Array) => data.reduce((max, value) => Math.max(max, Math.abs(value)), 0);

async function heard(workspace: Workspace, trackId: string, ms: number): Promise<number> {
  const analyser = new AnalyserNode(workspace.context, { fftSize: 2048 });
  workspace.trackMixerOutput(trackId)!.connect(analyser);
  const data = new Float32Array(analyser.fftSize);
  let loudest = 0;
  const end = performance.now() + ms;
  while (performance.now() < end) {
    analyser.getFloatTimeDomainData(data);
    loudest = Math.max(loudest, peak(data));
    await wait(5);
  }
  workspace.trackMixerOutput(trackId)!.disconnect(analyser);
  return loudest;
}

test("a MIDI-only range sounds through the track and leaves the Arrangement where it was", async () => {
  const { workspace, midi, logs } = await setup([{ notes: [{ pitch: 60, start: 0.5, duration: 0.5 }] }]);
  const track = midi[0].track;
  const position = workspace.position;
  const listening = heard(workspace, track.id, 900);
  await workspace.auditionRange({ start: 0, end: 1.5 });
  expect(workspace.cells.auditioningRange.value).toEqual({ start: 0, end: 1.5, trackIds: [track.id] });
  expect(await listening).toBeGreaterThan(0.005);
  expect(ons(logs[0], 60).length).toBeGreaterThan(0);
  expect(offs(logs[0], 60).length).toBeGreaterThan(0);
  // The note-on is half a second into the range, placed by the tempo map.
  const [first, second] = ons(logs[0], 60);
  expect(offs(logs[0], 60)[0].when - first.when).toBeCloseTo(0.25, 2);
  if (second) expect(second.when - first.when).toBeCloseTo(1.5, 2);
  expect(workspace.player.isPlaying.value).toBe(false);
  expect(workspace.position).toBe(position);
});

test("trackIds picks the tracks that sound; audio and MIDI mix", async () => {
  const note = [{ pitch: 60, start: 0, duration: 0.5 }];
  const { workspace, midi, logs } = await setup([{ notes: note }, { notes: note }], true);
  const starts = vi.spyOn(AudioBufferSourceNode.prototype, "start");
  await workspace.auditionRange({ start: 0, end: 1 }, { trackIds: [midi[1].track.id] });
  await played(workspace.context, 300);
  expect(logs[0]).toHaveLength(0);
  expect(ons(logs[1], 60).length).toBeGreaterThan(0);
  expect(starts).not.toHaveBeenCalled();
  await workspace.auditionRange({ start: 0, end: 1 });
  await played(workspace.context, 300);
  expect(ons(logs[0], 60).length).toBeGreaterThan(0);
  expect(starts).toHaveBeenCalled();
});

test("a wrap ends the note held at the range end and does not retrigger one begun before the range", async () => {
  // Range 0.5..1.5 s is beats 1..3. 64 starts at beat 0 and ends at beat 2; 60 starts at beat 2.5 and is held through the range end.
  const { workspace, logs } = await setup([
    {
      notes: [
        { pitch: 64, start: 0, duration: 2 },
        { pitch: 60, start: 2.5, duration: 2 },
      ],
    },
  ]);
  await workspace.auditionRange({ start: 0.5, end: 1.5 });
  await played(workspace.context, 2600);
  const log = logs[0];
  expect(ons(log, 64)).toHaveLength(0);
  const passes = ons(log, 60);
  expect(passes.length).toBeGreaterThanOrEqual(2);
  // The note-on is 0.75 s into a pass; the next pass starts 1 s after this one, where the note-off of the held note goes.
  const passStart = passes[0].when - 0.75;
  const wrapOff = offs(log, 60).find(({ when }) => Math.abs(when - (passStart + 1)) < 0.01);
  expect(wrapOff).toBeDefined();
  expect(passes[1].when - passes[0].when).toBeCloseTo(1, 2);
  // The note-off goes before the next pass's note-on in call order.
  expect(log.indexOf(wrapOff!)).toBeLessThan(log.indexOf(passes[1]));
});

test("stop ends the sounding notes now, on that instrument only", async () => {
  const { workspace, context, midi, logs } = await setup([{ notes: [{ pitch: 60, start: 0, duration: 3 }] }]);
  await workspace.auditionRange({ start: 0, end: 2 });
  await played(workspace.context, 400);
  const before = logs[0].length;
  expect(ons(logs[0], 60).length).toBeGreaterThan(0);
  const allNotesOff = vi.spyOn(sinkOf(workspace, midi[0].track.id), "allNotesOff");
  workspace.stopRangeAudition();
  expect(workspace.cells.auditioningRange.value).toBeNull();
  const after = logs[0].slice(before);
  const off = after.find(({ data }) => (data[0] & 0xf0) === 0x80 && data[1] === 60);
  expect(off).toBeDefined();
  expect(off!.when).toBeLessThanOrEqual(context.currentTime + 0.01);
  expect(allNotesOff).not.toHaveBeenCalled();
  // Nothing else is sent once it has stopped.
  const settled = logs[0].length;
  await played(workspace.context, 300);
  expect(logs[0].length).toBe(settled);
});

test("a new audition replaces a running one and ends its notes", async () => {
  const { workspace, logs } = await setup([{ notes: [{ pitch: 60, start: 0, duration: 3 }] }], true);
  await workspace.auditionRange({ start: 0, end: 2 });
  await played(workspace.context, 400);
  const before = logs[0].length;
  await workspace.auditionRange({ start: 3, end: 4 });
  expect(logs[0].slice(before).some(({ data }) => (data[0] & 0xf0) === 0x80 && data[1] === 60)).toBe(true);
  const audioClip = workspace.project.tracks.find((track) => track.kind === "audio")!.clips[0];
  await workspace.auditionRange({ start: 0, end: 2 });
  await played(workspace.context, 400);
  const again = logs[0].length;
  await workspace.auditionAudioClip(audioClip.id);
  expect(workspace.cells.auditioningRange.value).toBeNull();
  expect(logs[0].slice(again).some(({ data }) => (data[0] & 0xf0) === 0x80 && data[1] === 60)).toBe(true);
});

test("a note edit in an auditioned clip stops the audition and releases its notes", async () => {
  const { workspace, midi, logs } = await setup([{ notes: [{ pitch: 60, start: 0, duration: 3 }] }]);
  await workspace.auditionRange({ start: 0, end: 2 });
  await played(workspace.context, 400);
  const before = logs[0].length;
  (midi[0].clip as MidiClip).midi.setNotes([{ pitch: 62, start: 0, duration: 1, velocity: 0.8 }]);
  expect(workspace.cells.auditioningRange.value).toBeNull();
  expect(logs[0].slice(before).some(({ data }) => (data[0] & 0xf0) === 0x80 && data[1] === 60)).toBe(true);
});

test("a clip edit on the track stops the audition", async () => {
  const { workspace, project, midi, logs } = await setup([{ notes: [{ pitch: 60, start: 0, duration: 3 }] }]);
  await workspace.auditionRange({ start: 0, end: 2 });
  await played(workspace.context, 300);
  const before = logs[0].length;
  project.addMidiClip(midi[0].track.id, { notes: [], duration: 1 }, 20);
  await played(workspace.context, 300);
  expect(workspace.cells.auditioningRange.value).toBeNull();
  expect(logs[0].slice(before).some(({ data }) => (data[0] & 0xf0) === 0x80 && data[1] === 60)).toBe(true);
});

test("the errors say what is missing", async () => {
  const { workspace, project, midi } = await setup([{ notes: [{ pitch: 60, start: 0, duration: 1 }] }]);
  const bus = project.addTrack("Bus", "bus");
  await expect(workspace.auditionRange({ start: 1, end: 1 })).rejects.toThrow(RangeError);
  await expect(workspace.auditionRange({ start: 0, end: 1 }, { trackIds: [bus.id] })).rejects.toThrow(
    "Workspace range audition needs existing audio or MIDI tracks.",
  );
  await expect(workspace.auditionRange({ start: 0, end: 1 }, { trackIds: ["nope"] })).rejects.toThrow(
    "Workspace range audition needs existing audio or MIDI tracks.",
  );
  await expect(workspace.auditionRange({ start: 100, end: 101 })).rejects.toThrow("Workspace range audition needs a clip in the selected range.");
  expect(workspace.cells.auditioningRange.value).toBeNull();
  // A MIDI track without an instrument.
  const context = new AudioContext({ sampleRate: RATE });
  const bare = new Project({ bpm: 120 });
  const track = bare.addTrack("Keys", "midi");
  bare.addMidiClip(track.id, { notes: [{ pitch: 60, start: 0, duration: 1, velocity: 0.8 }], duration: 4 }, 0);
  const other = await Workspace.create(context, bare);
  cleanups.push(async () => {
    other.dispose();
    bare.dispose();
    await context.close();
  });
  await expect(other.auditionRange({ start: 0, end: 1 })).rejects.toThrow(
    `Workspace range audition needs an instrument on MIDI track "${track.id}".`,
  );
  expect(midi).toHaveLength(1);
});
