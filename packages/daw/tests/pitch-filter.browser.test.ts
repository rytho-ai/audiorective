/** Per-pitch mute and solo of a MIDI track (`setPitchMute`, `setPitchSolo`): playback only, so every check compares a render with a render of a clip that never had the muted notes. */
import { ManualTickSource } from "@audiorective/clock";
import type { SoundFactory } from "@audiorective/core";
import { afterEach, describe, expect, test } from "vitest";
import {
  Project,
  Workspace,
  defineGenerator,
  renderMixRange,
  renderSession,
  renderStems,
  sessionFor,
  type ProjectMidiData,
  type WorkspaceOptions,
} from "../src";
import { fillSession } from "./session-slots";

const RATE = 48_000;
const QUANTUM = 128;
const KICK = 36;
const SNARE = 38;
const HAT = 42;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A 1 kHz click 20 ms long: one hit per note. */
const click: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { frequency: 1000 });
  const gain = new GainNode(context, { gain: 0.5 });
  osc.connect(gain);
  return { output: gain, sources: [osc], duration: 0.02 };
};
/** A tone held until its note ends. */
const held: SoundFactory = (context) => new OscillatorNode(context, { frequency: 440 });

type Hit = { pitch: number; start: number };
/** 120 BPM: a beat is 0.5 s. Kick on 0 and 2, snare on 1 and 3, hat on every half beat. */
const KITS: Hit[] = [
  ...[0, 2].map((start) => ({ pitch: KICK, start })),
  ...[1, 3].map((start) => ({ pitch: SNARE, start })),
  ...[0.5, 1.5, 2.5, 3.5].map((start) => ({ pitch: HAT, start })),
];
const drums = (without: readonly number[] = []): ProjectMidiData => ({
  duration: 4,
  notes: KITS.filter(({ pitch }) => !without.includes(pitch)).map(({ pitch, start }) => ({ pitch, velocity: 0.9, start, duration: 0.25 })),
});

function song(clip: ProjectMidiData | null = drums(), sound: SoundFactory = click) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Drums", "midi");
  if (clip) project.addMidiClip(track.id, clip, 0);
  cleanups.push(() => project.dispose());
  return { project, track, instruments: { [track.id]: { sound, release: 0.001 } } };
}

async function open(project: Project, options: WorkspaceOptions) {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, options);
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
  });
  return workspace;
}

async function mix(workspace: Workspace, endSeconds = 2) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0, endSeconds },
    prerollSeconds: 0,
    tailSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels[0];
}

/** An offline run of the live transport (a tick every 25 ms) with actions at given seconds. */
async function play(
  project: Project,
  seconds: number,
  options: WorkspaceOptions,
  actions: Array<{ at: number; run: (workspace: Workspace) => void }> = [],
  setup: (workspace: Workspace) => void = () => undefined,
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
  workspace.dispose();
  return buffer.getChannelData(0);
}

const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  expect(a.length).toBe(b.length);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i] - b[i]));
  return diff;
};
const peak = (x: ArrayLike<number>, from: number, to: number) => {
  let max = 0;
  for (let i = Math.round(from * RATE); i < Math.min(x.length, Math.round(to * RATE)); i++) max = Math.max(max, Math.abs(x[i]));
  return max;
};

describe("offline renders follow the pitch filter", () => {
  test("muting the snare renders like a clip without snare notes, and unmuting brings it back", async () => {
    const reference = await mix(await open(...refSong(drums([SNARE]))));
    const { project, track, instruments } = song();
    const workspace = await open(project, { instruments });
    const full = await mix(workspace);
    expect(maxDiff(full, reference)).toBeGreaterThan(0.1);
    workspace.setPitchMute(track.id, SNARE, true);
    expect(maxDiff(await mix(workspace), reference)).toBeLessThanOrEqual(1e-6);
    workspace.setPitchMute(track.id, SNARE, false);
    expect(maxDiff(await mix(workspace), full)).toBe(0);
    // Nothing of the song changed: no version, no Undo step.
    expect(project.cells.history.value.undo).toBeUndefined();
  }, 30_000);

  test("soloing the kick leaves only the kick; a muted pitch stays silent even when soloed", async () => {
    const kickOnly = await mix(await open(...refSong({ duration: 4, notes: drums().notes.filter(({ pitch }) => pitch === KICK) })));
    const { project, track, instruments } = song();
    const workspace = await open(project, { instruments });
    workspace.setPitchSolo(track.id, KICK, true);
    expect(maxDiff(await mix(workspace), kickOnly)).toBeLessThanOrEqual(1e-6);
    // A second soloed pitch joins it.
    workspace.setPitchSolo(track.id, SNARE, true);
    expect(maxDiff(await mix(workspace), await mix(await open(...refSong(drums([HAT])))))).toBeLessThanOrEqual(1e-6);
    workspace.setPitchSolo(track.id, SNARE, false);
    workspace.setPitchMute(track.id, KICK, true);
    expect(peak(await mix(workspace), 0, 2)).toBeLessThan(1e-6);
  }, 30_000);

  test("renderStems and renderSession follow the filter too", async () => {
    const { project, track, instruments } = song();
    const sessionClip = fillSession(project, track.id, [drums()]);
    void sessionClip;
    const reference = song(drums([SNARE]));
    fillSession(reference.project, reference.track.id, [drums([SNARE])]);
    const workspace = await open(project, { instruments });
    const expected = await open(reference.project, { instruments: reference.instruments });
    workspace.setPitchMute(track.id, SNARE, true);
    const stems = await renderStems(workspace, { tailSeconds: 0, includeMix: false });
    const referenceStems = await renderStems(expected, { tailSeconds: 0, includeMix: false });
    if (stems.status !== "rendered" || referenceStems.status !== "rendered") throw new Error("expected a render");
    expect(maxDiff(stems.stems[0].audio.channels[0], referenceStems.stems[0].audio.channels[0])).toBeLessThanOrEqual(1e-6);
    const scene = sessionFor(project).scenes[0].id;
    const referenceScene = sessionFor(reference.project).scenes[0].id;
    const session = await renderSession(workspace, { scenes: [scene], tailSeconds: 0 });
    const referenceSession = await renderSession(expected, { scenes: [referenceScene], tailSeconds: 0 });
    if (session.status !== "rendered" || referenceSession.status !== "rendered") throw new Error("expected a render");
    expect(peak(session.audio.channels[0], 0, 2)).toBeGreaterThan(0.1);
    expect(maxDiff(session.audio.channels[0], referenceSession.audio.channels[0])).toBeLessThanOrEqual(1e-6);
  }, 60_000);
});

/** The `open` arguments of a song that holds `clip` (a reference without the muted notes). */
function refSong(clip: ProjectMidiData): [Project, WorkspaceOptions] {
  const { project, instruments } = song(clip);
  return [project, { instruments }];
}

describe("live playback follows the pitch filter", () => {
  test("a pitch muted before play, and one muted while playing, are dropped; the rest is untouched", async () => {
    const reference = await play(...refPlay(drums([SNARE]), 2.2));
    const fresh = song();
    const before = await play(fresh.project, 2.2, { instruments: fresh.instruments }, [], (w) => w.setPitchMute(fresh.track.id, SNARE, true));
    expect(maxDiff(before, reference)).toBeLessThanOrEqual(1e-6);
    const live = song();
    // The beat-1 snare (0.5 s) is already in the look-ahead when it is muted at 0.45 s; the beat-3 one (1.5 s) is scheduled later.
    const during = await play(live.project, 2.2, { instruments: live.instruments }, [
      { at: 0.45, run: (w) => w.setPitchMute(live.track.id, SNARE, true) },
    ]);
    expect(maxDiff(during, reference)).toBeLessThanOrEqual(1e-6);
  }, 60_000);

  test("soloing while playing silences the other pitches, and unmuting while playing brings the next notes back", async () => {
    const kickOnly = await play(...refPlay({ duration: 4, notes: drums().notes.filter(({ pitch }) => pitch === KICK) }, 2.2));
    const solo = song();
    const soloed = await play(solo.project, 2.2, { instruments: solo.instruments }, [
      { at: 0.2, run: (w) => w.setPitchSolo(solo.track.id, KICK, true) },
    ]);
    // The kick on beat 0 sounded before the solo; the hat of 0.25 s is in the look-ahead when it comes, and from then only the kick of beat 2 (1.0 s) sounds, like a kick-only clip.
    expect(maxDiff(soloed, kickOnly)).toBeLessThanOrEqual(1e-6);
    const un = song();
    const back = await play(
      un.project,
      2.2,
      { instruments: un.instruments },
      [{ at: 0.9, run: (w) => w.setPitchMute(un.track.id, SNARE, false) }],
      (w) => w.setPitchMute(un.track.id, SNARE, true),
    );
    // Snare hits on beat 1 (0.5 s) stay muted; the one on beat 3 (1.5 s) sounds again.
    const full = await play(...refPlay(drums(), 2.2));
    expect(peak(back, 0.5, 0.52)).toBeLessThan(peak(full, 0.5, 0.52) / 20);
    expect(maxDiff(back.slice(Math.round(1.4 * RATE)), full.slice(Math.round(1.4 * RATE)))).toBeLessThanOrEqual(1e-6);
  }, 60_000);

  test("a note of a pitch muted while it sounds is released at once", async () => {
    const note = { duration: 8, notes: [{ pitch: SNARE, velocity: 0.9, start: 0, duration: 4 }] };
    const { project, track, instruments } = song(note, held);
    const x = await play(project, 3, { instruments }, [{ at: 1, run: (w) => w.setPitchMute(track.id, SNARE, true) }]);
    expect(peak(x, 0.2, 0.9)).toBeGreaterThan(0.1);
    expect(peak(x, 1.1, 3)).toBeLessThan(0.001);
    const control = song(note, held);
    const sounding = await play(control.project, 3, { instruments: control.instruments });
    expect(peak(sounding, 1.1, 3)).toBeGreaterThan(0.1);
  }, 60_000);

  test("a generator's notes follow the filter", async () => {
    const pulse = defineGenerator({
      id: "test.pulse",
      name: "Pulse",
      parameters: [],
      generate: ({ fromBeat }) => [
        { pitch: KICK, velocity: 0.9, start: fromBeat, duration: 0.25 },
        ...(fromBeat % 2 === 1 ? [{ pitch: SNARE, velocity: 0.9, start: fromBeat, duration: 0.25 }] : []),
      ],
    });
    const make = () => {
      const { project, track, instruments } = song(null);
      project.setTrackGenerator(track.id, pulse.settings({}));
      return { project, track, instruments };
    };
    const open1 = make();
    const full = await play(open1.project, 2.2, { instruments: open1.instruments, generators: [pulse] });
    const one = make();
    const muted = await play(one.project, 2.2, { instruments: one.instruments, generators: [pulse] }, [], (w) =>
      w.setPitchMute(one.track.id, SNARE, true),
    );
    const two = make();
    const soloed = await play(two.project, 2.2, { instruments: two.instruments, generators: [pulse] }, [], (w) =>
      w.setPitchSolo(two.track.id, KICK, true),
    );
    expect(maxDiff(full, muted)).toBeGreaterThan(0.1);
    expect(maxDiff(muted, soloed)).toBeLessThanOrEqual(1e-6);
    // The render of the generated song follows the live filter too.
    const renderMake = make();
    const workspace = await open(renderMake.project, { instruments: renderMake.instruments, generators: [pulse] });
    workspace.setPitchMute(renderMake.track.id, SNARE, true);
    expect(maxDiff(await mix(workspace), muted.subarray(0, 2 * RATE))).toBeLessThanOrEqual(1e-6);
  }, 60_000);
});

function refPlay(clip: ProjectMidiData, seconds: number): [Project, number, WorkspaceOptions] {
  const { project, instruments } = song(clip);
  return [project, seconds, { instruments }];
}

describe("a plug-in track", () => {
  const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
  const bundle = "/@fs" + new URL("../../../apps/daw-studio/public/plugin/oxo-synth2.wclap", import.meta.url).pathname.replace(/^\/@fs/, "");
  const rms = (x: Float32Array, from: number, to: number) => {
    let energy = 0;
    for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) energy += x[i] * x[i];
    return Math.sqrt(energy / Math.max(1, Math.round((to - from) * RATE)));
  };

  test("a held note of a muted pitch is released on the device, and a muted note-on is never sent", async () => {
    const make = () => {
      const project = new Project({ bpm: 120 });
      const track = project.addTrack("Synth", "midi");
      project.addDevice(track.id, {
        kind: "webclap",
        pluginId: "com.oxo.music.oxosynth2",
        name: "Synth",
        vendor: "",
        version: "",
        bundleUrl: bundle,
      });
      project.addMidiClip(
        track.id,
        {
          duration: 16,
          notes: [
            { pitch: 48, velocity: 0.9, start: 0, duration: 16 },
            { pitch: 72, velocity: 0.9, start: 6, duration: 2 },
          ],
        },
        0,
      );
      cleanups.push(() => project.dispose());
      return { project, track };
    };
    const control = make();
    const heard = await play(control.project, 7, { workletUrl: worklet });
    expect(rms(heard, 0.5, 1.5)).toBeGreaterThan(0.01);
    const filtered = make();
    const x = await play(filtered.project, 7, { workletUrl: worklet }, [{ at: 1.5, run: (w) => w.setPitchMute(filtered.track.id, 48, true) }]);
    expect(rms(x, 0.5, 1.4)).toBeGreaterThan(0.01);
    // The release tail of the synth has faded well before 2.9 s; the held note would still be at full level.
    expect(rms(heard, 2.5, 2.9)).toBeGreaterThan(0.01);
    expect(rms(x, 2.5, 2.9)).toBeLessThan(rms(heard, 2.5, 2.9) / 10);
    // The note on 72 starts at 3 s: muted too, it stays silent, while heard it sounds.
    const both = make();
    const quiet = await play(both.project, 7, { workletUrl: worklet }, [], (w) => {
      w.setPitchMute(both.track.id, 48, true);
      w.setPitchMute(both.track.id, 72, true);
    });
    expect(rms(quiet, 0, 7)).toBeLessThan(1e-4);
    expect(rms(heard, 3.1, 3.9)).toBeGreaterThan(0.01);
  }, 60_000);
});

describe("Session clips follow the pitch filter", () => {
  /** The Session holds the kit in scene 0; the Arrangement is off. A launch at 0.01 s starts on the next bar line, 2 s. */
  function session(clip: ProjectMidiData, sound: SoundFactory = click) {
    const { project, track, instruments } = song(null, sound);
    fillSession(project, track.id, [clip]);
    return { project, track, instruments };
  }
  const launch = (trackId: string) => (w: Workspace) => w.cells.session.value.tracks[trackId]!.clips[0]!.launch();

  test("a muted pitch is dropped from a launched clip, before and while it plays", async () => {
    const ref = session(drums([SNARE]));
    const reference = await play(ref.project, 4.2, { instruments: ref.instruments, arrangement: false }, [{ at: 0.01, run: launch(ref.track.id) }]);
    const before = session(drums());
    const muted = await play(
      before.project,
      4.2,
      { instruments: before.instruments, arrangement: false },
      [{ at: 0.01, run: launch(before.track.id) }],
      (w) => w.setPitchMute(before.track.id, SNARE, true),
    );
    expect(maxDiff(muted, reference)).toBeLessThanOrEqual(1e-6);
    expect(peak(muted, 2, 4)).toBeGreaterThan(0.1);
    expect(peak(muted, 0, 1.9)).toBeLessThan(1e-6);
    const live = session(drums());
    const during = await play(live.project, 4.2, { instruments: live.instruments, arrangement: false }, [
      { at: 0.01, run: launch(live.track.id) },
      { at: 2.4, run: (w) => w.setPitchMute(live.track.id, SNARE, true) },
    ]);
    expect(maxDiff(during, reference)).toBeLessThanOrEqual(1e-6);
  }, 60_000);

  test("soloing in a launched clip and muting a note that sounds in it", async () => {
    const kick = session({ duration: 4, notes: drums().notes.filter(({ pitch }) => pitch === KICK) });
    const reference = await play(kick.project, 4.2, { instruments: kick.instruments, arrangement: false }, [
      { at: 0.01, run: launch(kick.track.id) },
    ]);
    const soloed = session(drums());
    const x = await play(
      soloed.project,
      4.2,
      { instruments: soloed.instruments, arrangement: false },
      [{ at: 0.01, run: launch(soloed.track.id) }],
      (w) => w.setPitchSolo(soloed.track.id, KICK, true),
    );
    expect(maxDiff(x, reference)).toBeLessThanOrEqual(1e-6);
    const note = session({ duration: 8, notes: [{ pitch: SNARE, velocity: 0.9, start: 0, duration: 8 }] }, held);
    const long = await play(note.project, 4.2, { instruments: note.instruments, arrangement: false }, [
      { at: 0.01, run: launch(note.track.id) },
      { at: 3, run: (w) => w.setPitchMute(note.track.id, SNARE, true) },
    ]);
    expect(peak(long, 2.2, 2.9)).toBeGreaterThan(0.1);
    expect(peak(long, 3.1, 4.2)).toBeLessThan(0.001);
  }, 60_000);
});

describe("the control", () => {
  test("rows are tracked, sorted and frozen; nothing is saved; open() clears them; the option seeds them", async () => {
    const { project, track, instruments } = song();
    const other = project.addTrack("Bus", "bus");
    const workspace = await open(project, { instruments });
    const version = project.cells.version.value;
    expect(workspace.cells.pitchFilters.value).toEqual({});
    const seen: unknown[] = [];
    const stop = workspace.cells.pitchFilters.subscribe((value) => seen.push(value));
    workspace.setPitchMute(track.id, HAT, true);
    workspace.setPitchMute(track.id, KICK, true);
    workspace.setPitchSolo(track.id, SNARE, true);
    const row = workspace.cells.pitchFilters.value[track.id];
    expect(row).toEqual({ muted: [KICK, HAT], solo: [SNARE] });
    expect(Object.isFrozen(row)).toBe(true);
    const length = seen.length;
    workspace.setPitchMute(track.id, KICK, true);
    expect(seen).toHaveLength(length);
    workspace.setPitchMute(track.id, KICK, false);
    workspace.setPitchMute(track.id, HAT, false);
    workspace.setPitchSolo(track.id, SNARE, false);
    expect(workspace.cells.pitchFilters.value).toEqual({});
    stop();
    // Nothing reaches the song or the file.
    workspace.setPitchMute(track.id, HAT, true);
    expect(project.cells.history.value.undo).toBeUndefined();
    expect(project.cells.version.value).toBe(version);
    // open() replaces the song and the filters with it.
    const next = new Project({ bpm: 100 });
    cleanups.push(() => next.dispose());
    await workspace.open(next);
    expect(workspace.cells.pitchFilters.value).toEqual({});
    const seeded = await open(project, { instruments, pitchFilters: { [track.id]: { muted: [], solo: [KICK] } } });
    expect(seeded.cells.pitchFilters.value[track.id]).toEqual({ muted: [], solo: [KICK] });
    seeded.clearPitchFilters();
    expect(seeded.cells.pitchFilters.value).toEqual({});
    expect(() => seeded.setPitchMute(other.id, 1, true)).toThrow(/needs the id of a MIDI track/);
  }, 30_000);

  test("a bad track or pitch throws", async () => {
    const { project, track, instruments } = song();
    const workspace = await open(project, { instruments });
    expect(() => workspace.setPitchMute("nope", KICK, true)).toThrow(/Workspace setPitchMute needs the id of a MIDI track; "nope" is not one\./);
    expect(() => workspace.setPitchSolo("nope", KICK, true)).toThrow(/Workspace setPitchSolo needs the id of a MIDI track/);
    for (const pitch of [-1, 128, 1.5, NaN])
      expect(() => workspace.setPitchSolo(track.id, pitch, true)).toThrow(/pitch must be an integer from 0 to 127/);
  });
});
