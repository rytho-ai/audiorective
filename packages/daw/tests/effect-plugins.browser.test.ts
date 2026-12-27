import type { SoundFactory } from "@audiorective/core";
import type { Patch } from "@audiorective/rack";
import { Env, Vca, Vco } from "@audiorective/synth";
import { afterEach, describe, expect, test } from "vitest";
import {
  Project,
  Workspace,
  instrumentDevice,
  openDawProject,
  openWorkspace,
  renderMixRange,
  renderSession,
  renderStems,
  saveWorkspace,
  sessionFor,
  type DeviceRole,
  type WorkspaceOptions,
} from "../src";
import { LiveCapture, played } from "./helpers/live-capture";
import { fillSession } from "./session-slots";

// An effect plug-in on a MIDI track works on the sound of the track's built-in instrument; the notes go to the first instrument plug-in.
const RATE = 48_000;
const path = (file: string) => "/@fs" + new URL(file, import.meta.url).pathname.replace(/^\/@fs/, "");
const workletUrl = path("../../host/dist/webclap-worklet.js");
const synth = { bundleUrl: path("../../../apps/daw-studio/public/plugin/oxo-synth2.wclap"), pluginId: "com.oxo.music.oxosynth2" };
/** Moves every frequency up by 50 Hz, so 440 Hz in is 490 Hz out. */
const shifter = {
  bundleUrl: path("../../../apps/daw-studio/public/plugin/signalsmith-basics.wclap"),
  pluginId: "uk.co.signalsmith.basics.freq-shifter",
};
/** Looks ahead, so it reports latency. */
const limiter = { bundleUrl: shifter.bundleUrl, pluginId: "uk.co.signalsmith.basics.limiter" };
const bundles = [synth, shifter, limiter];
const resolveBundle: WorkspaceOptions["resolveBundle"] = (device) => bundles.find(({ pluginId }) => pluginId === device.pluginId)?.bundleUrl;

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const tone: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { frequency: 440 });
  const gain = new GainNode(context, { gain: 0.3 });
  osc.connect(gain);
  return { output: gain, sources: [osc] };
};
const zones = [
  {
    rootNote: 69,
    audio: { sampleRate: RATE, channels: [Float32Array.from({ length: RATE * 3 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE))] },
  },
];
const voice: Patch = {
  version: 1,
  modules: [
    { id: "keys", type: "midi-to-cv" },
    { id: "osc", type: "vco" },
    { id: "env", type: "env", params: { attack: 0.005, decay: 0.1, sustain: 0.8, release: 0.1 } },
    { id: "amp", type: "vca", params: { level: 0, cv: 1 } },
    { id: "out", type: "audio-out" },
  ],
  cables: [
    { from: "keys.pitch", to: "osc.voct" },
    { from: "keys.gate", to: "env.gate" },
    { from: "env.env", to: "amp.cv" },
    { from: "osc.saw", to: "amp.in" },
    { from: "amp.out", to: "out.voices" },
  ],
};
type Sound = "sampler" | "patch" | "instruments" | "none";

/** One MIDI track with a held A4, the given built-in sound, and the plug-ins in order. */
async function song(sound: Sound, plugins: ReadonlyArray<typeof synth & { role?: DeviceRole }>) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  project.addMidiClip(track.id, { duration: 8, notes: [{ pitch: 69, velocity: 1, start: 0, duration: 4 }] }, 0);
  if (sound === "sampler") project.setTrackSampler(track.id, { zones });
  if (sound === "patch") project.setTrackPatch(track.id, { patch: voice, parameters: [], voices: 2 });
  for (const { bundleUrl, pluginId, role } of plugins)
    project.addDevice(track.id, { kind: "webclap", pluginId, name: pluginId, vendor: "", version: "", bundleUrl, ...(role ? { role } : {}) });
  const options: WorkspaceOptions = {
    workletUrl,
    modules: [Vco, Env, Vca],
    ...(sound === "instruments" ? { instruments: { [track.id]: { sound: tone } } } : {}),
  };
  const { workspace, context } = await open(project, options);
  cleanups.push(() => project.dispose());
  return { project, workspace, context, trackId: track.id, options };
}
async function open(project: Project, options: WorkspaceOptions) {
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project, options);
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
  });
  expect(workspace.cells.warnings.value).toEqual([]);
  return { workspace, context };
}

/** Amplitude at one frequency over the part of the note that is steady. */
function level(channel: ArrayLike<number>, frequency: number, from = 0.5, to = 1.5): number {
  let [re, im] = [0, 0];
  const [a, b] = [Math.round(from * RATE), Math.round(to * RATE)];
  for (let i = a; i < b; i++) {
    const phase = (2 * Math.PI * frequency * i) / RATE;
    re += channel[i] * Math.cos(phase);
    im += channel[i] * Math.sin(phase);
  }
  return (2 * Math.hypot(re, im)) / (b - a);
}
async function rendered(workspace: Workspace) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startBeat: 0, endBeat: 4 },
  });
  if (result.status !== "rendered") throw new Error(result.status);
  const [left] = result.audio.channels;
  return { dry: level(left, 440), shifted: level(left, 490) };
}

describe("an effect plug-in on a MIDI track without an instrument plug-in", () => {
  test.each(["sampler", "patch", "instruments"] as const)("works on the sound of its %s", async (sound) => {
    const before = await rendered((await song(sound, [])).workspace);
    expect(before.dry).toBeGreaterThan(0.05);
    expect(before.shifted).toBeLessThan(before.dry / 50);
    const { workspace } = await song(sound, [shifter]);
    const after = await rendered(workspace);
    expect(after.shifted).toBeGreaterThan(before.dry / 2);
    expect(after.dry).toBeLessThan(after.shifted / 5);
  });

  test("a stem and a Session clip pass it too, and its stem has no warning about a missing instrument", async () => {
    const { workspace, project, trackId } = await song("sampler", [shifter]);
    const stems = await renderStems(workspace, { expectedVersion: project.cells.version.value, range: { startBeat: 0, endBeat: 4 } });
    if (stems.status !== "rendered") throw new Error(stems.status);
    expect(level(stems.stems[0].audio.channels[0], 490)).toBeGreaterThan(0.05);
    expect(stems.warnings).toEqual([]);
    fillSession(project, trackId, [{ duration: 4, notes: [{ pitch: 69, velocity: 1, start: 0, duration: 4 }] }]);
    await workspace.flush();
    const scenes = [sessionFor(project).scenes[0].id];
    const session = await renderSession(workspace, { scenes, tailSeconds: 0 });
    if (session.status !== "rendered") throw new Error(session.status);
    expect(level(session.audio.channels[0], 490)).toBeGreaterThan(0.05);
  });

  test("a note played by hand is heard through it", async () => {
    const { workspace, context, trackId } = await song("sampler", [shifter]);
    await context.resume();
    const analyser = new AnalyserNode(context, { fftSize: 16384 });
    workspace.output.connect(analyser);
    const note = workspace.playNote(trackId, { pitch: 69, velocity: 1 });
    await played(context, 700);
    const wave = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(wave);
    note.noteOff();
    const seconds = wave.length / RATE;
    expect(level(wave, 490, 0, seconds)).toBeGreaterThan(0.05);
    expect(level(wave, 440, 0, seconds)).toBeLessThan(0.02);
  });
});

describe("an instrument plug-in on a MIDI track", () => {
  test("plays the notes wherever it stands among the effects, in place of the sampler", async () => {
    const energy = async (sound: Sound, plugins: ReadonlyArray<typeof synth>) => {
      const { workspace } = await song(sound, plugins);
      const result = await renderMixRange(workspace, {
        expectedVersion: workspace.project.cells.version.value,
        range: { startBeat: 0, endBeat: 4 },
      });
      if (result.status !== "rendered") throw new Error(result.status);
      return result.audio.channels[0];
    };
    const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
    const alone = await energy("none", [synth]);
    expect(rms(alone)).toBeGreaterThan(0.005);
    for (const plugins of [
      [synth, shifter],
      [shifter, synth],
    ]) {
      const [bare, sampled] = [await energy("none", plugins), await energy("sampler", plugins)];
      expect(rms(bare)).toBeGreaterThan(0.005);
      expect(Math.abs(rms(sampled) / rms(bare) - 1)).toBeLessThan(0.05); // the sampler adds nothing
    }
  });

  test("is not early when a plug-in with latency stands in front of it", async () => {
    const project = new Project({ bpm: 120 });
    const add = (name: string, pan: number, plugins: ReadonlyArray<typeof synth>) => {
      const track = project.addTrack(name, "midi");
      project.setTrackPan(track.id, pan);
      project.addMidiClip(track.id, { duration: 4, notes: [{ pitch: 60, velocity: 1, start: 1, duration: 1 }] }, 0);
      for (const { bundleUrl, pluginId } of plugins)
        project.addDevice(track.id, { kind: "webclap", pluginId, name: pluginId, vendor: "", version: "", bundleUrl });
    };
    add("Behind", -1, [limiter, synth]);
    add("Alone", 1, [synth]);
    cleanups.push(() => project.dispose());
    const { workspace } = await open(project, { workletUrl });
    expect(workspace.host(project.tracks[0].devices[0].id)!.latency.value).toBeGreaterThan(100);
    const result = await renderMixRange(workspace, { expectedVersion: project.cells.version.value, range: { startBeat: 0, endBeat: 4 } });
    if (result.status !== "rendered") throw new Error(result.status);
    const [left, right] = result.audio.channels.map((channel) => channel.findIndex((v) => Math.abs(v) > 1e-3));
    expect(left).toBeGreaterThan(0);
    expect(Math.abs(left - right)).toBeLessThan(5);
  });

  test("takes the notes from the sampler when it is added, and gives them back when it goes, with the effect in place", async () => {
    const { workspace, project, trackId } = await song("sampler", [shifter]);
    const device = await workspace.addWebClapDevice(trackId, synth.bundleUrl);
    expect(device.role).toBe("instrument");
    expect(instrumentDevice(project.tracks[0])?.id).toBe(device.id);
    project.edit("Remove", () => project.removeDevice(device.id));
    await workspace.flush();
    expect(instrumentDevice(project.tracks[0])).toBeUndefined();
    expect((await rendered(workspace)).shifted).toBeGreaterThan(0.05);
  });
});

describe("a change of the order right before the start", () => {
  test.each(["suspended", "running"] as const)("does not take the first notes of the song, with a %s context", async (state) => {
    const project = new Project({ bpm: 120 });
    const sound = { sampleRate: RATE, channels: [Float32Array.from({ length: RATE * 2 }, (_, i) => 0.3 * Math.cos((2 * Math.PI * 440 * i) / RATE))] };
    // The same clip on two sides: the right one has no plug-ins and shows where the song starts.
    const [left, right] = [-1, 1].map((pan) => {
      const track = project.addTrack(pan < 0 ? "Left" : "Right", "audio");
      project.setTrackPan(track.id, pan);
      project.addAudioClip(track.id, sound, 0);
      return track;
    });
    for (let i = 0; i < 2; i++) project.addDevice(left.id, { kind: "webclap", ...shifter, name: "Shifter", vendor: "", version: "", role: "effect" });
    cleanups.push(() => project.dispose());
    const { workspace, context } = await open(project, { workletUrl });
    const capture = await LiveCapture.on(context, workspace.output);
    if (state === "suspended") await context.suspend();
    else await context.resume();
    project.edit("Move", () => project.moveDevice(project.tracks[0].devices[1].id, 0));
    if (state === "suspended") await workspace.flush();
    await workspace.play();
    await played(context, 700);
    const [l, r] = (await capture.stop()).data as [Float32Array, Float32Array];
    const start = r.findIndex((v) => Math.abs(v) > 0.01);
    const peak = (x: Float32Array, from: number, ms: number) =>
      x.slice(from, from + (ms * RATE) / 1000).reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(peak(l, start, 20) / peak(l, start + RATE / 4, 100)).toBeGreaterThan(0.9);
    expect(right.id).not.toBe(left.id);
  });
});

describe("quick changes of the chain while the song plays", () => {
  test("leave each effect wired once, in the order of the song", async () => {
    // Every effect that is wired adds 50 Hz, so the pitch counts them; the level shows one that is fed twice or not at all.
    const { project, workspace, context, trackId } = await song("instruments", [shifter, shifter, shifter]);
    await context.resume();
    const analyser = new AnalyserNode(context, { fftSize: 16384 });
    workspace.output.connect(analyser);
    const heard = (frequency: number) => {
      const wave = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(wave);
      return level(wave, frequency, 0, wave.length / RATE);
    };
    const note = workspace.playNote(trackId, { pitch: 69, velocity: 1 });
    await played(context, 700);
    const before = heard(590);
    expect(before).toBeGreaterThan(0.05);
    const devices = () => project.tracks[0].devices;
    const move = () => project.edit("Move", () => project.moveDevice(devices().at(-1)!.id, 0));
    const remove = () => project.edit("Remove", () => project.removeDevice(devices()[0].id));
    // Each change lands while the one before still fades, and a change of order also while the sound makes way for another.
    for (const change of [move, move, remove, () => project.undo(), move, remove, move, () => project.undo(), () => project.undo(), move]) {
      change();
      await played(context, 15);
    }
    await workspace.flush();
    await played(context, 900);
    expect(devices()).toHaveLength(3);
    expect(heard(590) / before).toBeCloseTo(1, 1);
    for (const fewer of [440, 490, 540]) expect(heard(fewer)).toBeLessThan(before / 20);
    note.noteOff();
  });
});

describe("what a plug-in says it is", () => {
  test("is written into the song when it loads, without an Undo step or a new version, over what the song said", async () => {
    // Songs saved before roles existed call every plug-in of a MIDI track an instrument.
    const { project, workspace } = await song("sampler", [{ ...shifter, role: "instrument" }]);
    expect(project.tracks[0].devices[0].role).toBe("effect");
    expect((await rendered(workspace)).shifted).toBeGreaterThan(0.05);
    const bare = new Project();
    const track = bare.addTrack("Keys", "midi");
    bare.addDevice(track.id, { kind: "webclap", ...synth, name: "Synth", vendor: "", version: "" });
    const [version, history] = [bare.cells.version.value, bare.cells.history.value];
    await open(bare, { workletUrl });
    cleanups.push(() => bare.dispose());
    expect(bare.tracks[0].devices[0].role).toBe("instrument");
    expect([bare.cells.version.value, bare.cells.history.value]).toEqual([version, history]);
  });

  test("is in the saved file, and the song sounds the same when it is opened again", async () => {
    const { workspace } = await song("sampler", [shifter]);
    const before = await rendered(workspace);
    const bytes = await saveWorkspace(workspace);
    const read = openDawProject(bytes).project;
    expect(read.tracks[0].devices.map(({ pluginId, role }) => [pluginId, role])).toEqual([[shifter.pluginId, "effect"]]);
    read.dispose();
    const context = new AudioContext({ sampleRate: RATE });
    const reopened = await openWorkspace(context, bytes, { workletUrl, resolveBundle });
    cleanups.push(async () => {
      reopened.dispose();
      await context.close();
    });
    expect(reopened.cells.warnings.value).toEqual([]);
    const after = await rendered(reopened);
    expect(after.shifted / before.shifted).toBeCloseTo(1, 1);
  });

  test.each(["midi", "audio", "bus"] as const)("a saved song loads each plug-in of a track of kind %s once", async (kind) => {
    const project = new Project();
    const track = project.addTrack("T", kind);
    for (const { bundleUrl, pluginId } of [limiter, shifter])
      project.addDevice(track.id, { kind: "webclap", pluginId, name: pluginId, vendor: "", version: "", bundleUrl });
    cleanups.push(() => project.dispose());
    const { workspace } = await open(project, { workletUrl });
    const bytes = await saveWorkspace(workspace);
    const context = new AudioContext({ sampleRate: RATE });
    let loads = 0;
    const reopened = await openWorkspace(context, bytes, { workletUrl, resolveBundle: (device) => (loads++, resolveBundle!(device)) });
    cleanups.push(async () => {
      reopened.dispose();
      await context.close();
    });
    expect(loads).toBe(2);
  });
});
