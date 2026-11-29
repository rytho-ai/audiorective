import type { TickWindow, Timeline } from "@audiorective/clock";
import type { SoundFactory } from "@audiorective/core";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Project, Workspace, renderMixRange, type WorkspaceOptions } from "../src";
import { LoopFold } from "../src/arrangement-loop";
import { ClipScheduler } from "../src/clip-scheduler";
import { SamplerSink } from "../src/midi-sink";
import type { TrackRuntime } from "../src/track-runtime";

/**
 * Detune, curves and seconds clips through the running arrangement: the built-in sampler plays a note's cents and curves, a device that takes MIDI receives
 * MPE, and a seconds clip keeps its place in seconds when the tempo changes.
 */
const RATE = 48_000;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** `seconds` of a 440 Hz sine that a note of pitch 69 plays at its natural pitch. */
function sine(seconds = 4): AudioBuffer {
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
const cents = (measured: number) => 1200 * Math.log2(measured / 440);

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

function pitched(note: object, timeBase: "beats" | "seconds" = "beats", duration = 8) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  project.addMidiClip(track.id, { duration, timeBase, notes: [{ pitch: 69, velocity: 1, start: 0, duration: 4, ...note }] as never }, 0);
  return { project, track, instruments: { [track.id]: { sound: sine(), rootNote: 69 } } };
}

describe("the built-in sampler plays a note's detune and curves from the arrangement", () => {
  test("a note with detune +50 renders 50 cents higher, a plain note at its pitch", async () => {
    const detuned = pitched({ detune: 50 });
    const plain = pitched({});
    const hearD = await render(await workspaceOf(detuned.project, { instruments: detuned.instruments }), 0, 1.5);
    const hearP = await render(await workspaceOf(plain.project, { instruments: plain.instruments }), 0, 1.5);
    expect(Math.abs(cents(hertz(hearP, 0.2, 1.2)))).toBeLessThan(2);
    expect(Math.abs(cents(hertz(hearD, 0.2, 1.2)) - 50)).toBeLessThan(2);
  }, 60_000);

  test("a glide in beats ends 100 cents higher; the curve follows the tempo, not the seconds of the file", async () => {
    // 4 beats at 120 BPM are 2 s; the glide is 0 -> +100 over the first 2 beats (1 s).
    const song = pitched({
      expression: {
        pitch: [
          { time: 0, value: 0 },
          { time: 2, value: 100 },
        ],
      },
    });
    const audio = await render(await workspaceOf(song.project, { instruments: song.instruments }), 0, 2);
    expect(Math.abs(cents(hertz(audio, 0.05, 0.2)))).toBeLessThan(25);
    expect(Math.abs(cents(hertz(audio, 1.2, 1.9)) - 100)).toBeLessThan(2);
  }, 60_000);

  test("the sampler is handed the note's detune and the curves in seconds from the note's start", async () => {
    const song = pitched({ detune: 20, expression: { gain: [{ time: 2, value: 0 }] } });
    const seen: Array<[number, unknown]> = [];
    const original = SamplerSink.prototype.scheduleMidi;
    vi.spyOn(SamplerSink.prototype, "scheduleMidi").mockImplementation(function (this: SamplerSink, data, when, note) {
      if ((data[0] & 0xf0) === 0x90) seen.push([when, note]);
      return original.call(this, data, when, note);
    });
    await render(await workspaceOf(song.project, { instruments: song.instruments }), 0, 0.5);
    expect(seen[0]![1]).toEqual({ detune: 20, expression: { gain: [{ time: 1, value: 0 }] } });
  }, 60_000);
});

describe("a seconds clip keeps its place when the tempo changes", () => {
  const click: SoundFactory = (context) => {
    const osc = new OscillatorNode(context, { frequency: 1000 });
    const gain = new GainNode(context, { gain: 0.5 });
    osc.connect(gain);
    return { output: gain, sources: [osc], duration: 0.02 };
  };
  const onset = (data: Float32Array) => data.findIndex((sample) => Math.abs(sample) > 0.01) / RATE;

  test("the beats clip lands later at the slower tempo, the seconds clip at the same second", async () => {
    const project = new Project({ bpm: 120 });
    const beats = project.addTrack("Beats", "midi");
    const secs = project.addTrack("Seconds", "midi");
    project.addMidiClip(beats.id, { duration: 8, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 0.25 }] }, 4);
    project.addMidiClip(secs.id, { duration: 4, timeBase: "seconds", notes: [{ pitch: 60, velocity: 1, start: 0, duration: 0.25 }] }, 2);
    const workspace = await workspaceOf(project, { instruments: { [beats.id]: { sound: click }, [secs.id]: { sound: click } } });
    const before = [onset(await render(workspace, 0, 4, [beats.id])), onset(await render(workspace, 0, 4, [secs.id]))];
    expect(before[0]).toBeCloseTo(2, 2);
    expect(before[1]).toBeCloseTo(2, 2);
    project.setTempoChanges([{ beat: 1, bpm: 60 }]);
    // Beat 4 is now 0.5 s + 3 s = 3.5 s; the seconds clip is still at 2 s.
    const after = [onset(await render(workspace, 0, 5, [beats.id])), onset(await render(workspace, 0, 5, [secs.id]))];
    expect(after[0]).toBeCloseTo(3.5, 2);
    expect(after[1]).toBeCloseTo(2, 2);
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

/** Runs one arrangement window of one MIDI track through the scheduler, 120 BPM (a beat is 0.5 s). */
async function schedule(project: Project, host: unknown, from: number, to: number, begins = false) {
  const context = new OfflineAudioContext(1, 128, RATE);
  const scheduler = new ClipScheduler(context as unknown as AudioContext, () => {});
  const track = project.tracks[0]!;
  const runtime = { kind: "midi", clips: track.clips, controllerLanes: [], midi: host, deviceKeys: [] } as unknown as TrackRuntime;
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
  if (begins) scheduler.requestChase();
  scheduler.scheduleArrangement([runtime], window, map, timeline, new LoopFold(from, from, null));
  await scheduler.settled();
}

describe("a device that takes MIDI receives MPE for notes with detune or expression", () => {
  const song = () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    project.addMidiClip(
      track.id,
      {
        duration: 8,
        notes: [
          { id: "a", pitch: 60, velocity: 1, start: 0, duration: 2, detune: 50 },
          {
            id: "b",
            pitch: 64,
            velocity: 1,
            start: 1,
            duration: 2,
            expression: {
              pitch: [
                { time: 0, value: 0 },
                { time: 1, value: -200 },
              ],
            },
          },
          { id: "p", pitch: 67, velocity: 0.5, start: 0, duration: 1 },
        ],
      },
      0,
    );
    cleanups.push(() => project.dispose());
    return project;
  };
  const bend = (value: number) => [value & 0x7f, value >> 7];

  test("each sounding note has its own channel, the bend range is set first, and a plain note stays on channel 1", async () => {
    const { host, sent } = device();
    await schedule(song(), host, 0, 8);
    const on = (channel: number) => sent.find(({ data }) => data[0] === (0x90 | channel));
    expect(on(0)!.data).toEqual([0x90, 67, 64]);
    expect(on(1)!.data).toEqual([0x91, 60, 127]);
    expect(on(2)!.data).toEqual([0x92, 64, 127]);
    expect(
      sent
        .filter(({ data }) => (data[0] & 15) === 1)
        .slice(0, 6)
        .map(({ data }) => data),
    ).toEqual([
      [0xb1, 101, 0],
      [0xb1, 100, 0],
      [0xb1, 6, 48],
      [0xb1, 38, 0],
      [0xb1, 101, 127],
      [0xb1, 100, 127],
    ]);
    // +50 cents of a 48 semitone range is 8192 + 50/4800 * 8192 = 8277.
    expect(sent.find(({ data }) => data[0] === 0xe1)!.data).toEqual([0xe1, ...bend(8277)]);
    // The curve of note b falls 200 cents over a beat (0.5 s): a bend every 10 ms to -200 cents (8192 - 341).
    const bends = sent.filter(({ data }) => data[0] === 0xe2);
    expect(bends.length).toBeGreaterThan(45);
    expect(bends[0]!.data.slice(1)).toEqual(bend(8192));
    expect(bends.at(-1)!.data.slice(1)).toEqual(bend(8192 - 341));
    // Each note ends on its own channel, at the right time.
    expect(sent.find(({ data }) => data[0] === 0x81)!.when).toBeCloseTo(1, 6);
    expect(sent.find(({ data }) => data[0] === 0x82)!.when).toBeCloseTo(1.5, 6);
    expect(sent.find(({ data }) => data[0] === 0x80)!.when).toBeCloseTo(0.5, 6);
    // Note a is not on channel 1 (index 0): it has its own.
    expect(sent.filter(({ data }) => (data[0] === 0x90 || data[0] === 0x80) && data[1] === 60)).toHaveLength(0);
  });

  test("a run that starts after a channel's first use sends its bend range again, before anything else", async () => {
    const { host, sent } = device();
    await schedule(song(), host, 1.2, 8, true);
    const first = sent.slice(0, 12).map(({ data }) => data.join(","));
    expect(first).toContain("177,101,0");
    expect(sent.slice(0, 6).every(({ when }) => when === sent[0]!.when)).toBe(true);
  });

  test("a song without detune or expression sends exactly the plain notes", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    project.addMidiClip(
      track.id,
      {
        duration: 4,
        notes: [
          { pitch: 60, velocity: 0.8, start: 0, duration: 1 },
          { pitch: 62, velocity: 0.5, start: 1, duration: 1, channel: 2 },
        ],
      },
      0,
    );
    cleanups.push(() => project.dispose());
    const { host, sent } = device();
    await schedule(project, host, 0, 8);
    expect(sent.map(({ data, when }) => [...data, +when.toFixed(4)])).toEqual([
      [0x90, 60, 102, 0],
      [0x80, 60, 0, 0.5],
      [0x92, 62, 64, 0.5],
      [0x82, 62, 0, 1],
    ]);
  });
});
