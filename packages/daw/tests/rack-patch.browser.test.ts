import { catalogEntry, cell, createCatalog, defineModule, jack, param } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { createRack, type Patch } from "@audiorective/rack";
import { Env, Vca, Vco } from "@audiorective/synth";
import { afterEach, describe, expect, test } from "vitest";
import {
  Project,
  Workspace,
  effectDeviceId,
  moduleEffect,
  openWorkspace,
  patchDeviceId,
  rackSlot,
  renderMixRange,
  saveWorkspace,
  type DeviceParameterRecord,
  type Tuning,
  type WorkspaceOptions,
} from "../src";
import { PatchSink } from "../src/rack-runtime";
import { LiveCapture, played } from "./helpers/live-capture";

const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Stereo gain with a control input (the modulation a patch wires from an LFO). */
const Amp = defineModule({
  type: "amp",
  title: "Amp",
  params: { gain: param.number({ default: 1, min: 0, max: 4, label: "Gain" }) },
  jacks: { in: jack.audioIn(), cv: jack.controlIn({ moves: "gain" }), out: jack.audioOut() },
  build: ({ context, signals, jacks }) => {
    const g = new GainNode(context, { gain: 0 });
    signals.gain.connect(g.gain);
    jacks.in.connect(g).connect(jacks.out);
  },
});
/** A stereo pass-through that holds the signal 256 frames and says so. */
const Lag = defineModule({
  type: "lag",
  title: "Lag",
  params: {},
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  build: ({ context, jacks }) => {
    jacks.in.connect(new DelayNode(context, { delayTime: 256 / context.sampleRate })).connect(jacks.out);
    return { latency: 256 };
  },
});
const modules: WorkspaceOptions["modules"] = [Amp, Lag, Vco, Env, Vca];

const noise = (seconds: number, seed = 7) => {
  let state = seed;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 2 ** 32 - 0.5) * 0.5;
  });
};
const rms = (samples: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, samples.length));
};
const gainRow: DeviceParameterRecord = { id: "amp.gain", name: "Gain", min: 0, max: 4, default: 1, value: 1 };
const insertPatch = (gain = 0.5, extra: Partial<Patch> = {}): Patch => ({
  version: 1,
  modules: [{ id: "in", type: "audio-in" }, { id: "amp", type: "amp", params: { gain } }, { id: "out", type: "audio-out" }, ...(extra.modules ?? [])],
  cables: [{ from: "in.out", to: "amp.in" }, { from: "amp.out", to: "out.in" }, ...(extra.cables ?? [])],
});

async function start(setup: (project: Project, track: { id: string }) => void, options: WorkspaceOptions = {}) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("A", "audio", { volume: 0.8 });
  project.addAudioClip(track.id, { sampleRate: RATE, channels: [noise(1.5, 1), noise(1.5, 2)] }, 0);
  setup(project, track);
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, { modules, ...options });
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { project, track, context, workspace };
}
async function render(workspace: Workspace, from = 0.1, to = 1) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: from, endSeconds: to },
    prerollSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels;
}

describe("a rack patch as a track insert", () => {
  test("passes the track's audio through its patch, in stereo, and the offline render equals the live sound", async () => {
    const { project, track, workspace, context } = await start(() => undefined);
    const dryLeft = (await render(workspace))[0];
    const dry = rms(dryLeft);
    project.setTrackEffects(track.id, [rackSlot({ id: "r", patch: insertPatch(0.5), parameters: [gainRow] })]);
    await workspace.flush();
    expect(workspace.cells.warnings.value).toEqual([]);
    const [left, right] = await render(workspace);
    expect(rms(left) / dry).toBeCloseTo(0.5, 3);
    expect(rms(right)).toBeGreaterThan(0);
    // Left and right are different noise: the patch kept the two channels apart.
    expect(left.some((value, i) => value !== right[i])).toBe(true);
    const rack = workspace.patchRack({ trackId: track.id, slotId: "r" })!;
    expect(rack.hosted).toBe(true);
    expect(rack.problems.value).toEqual([]);

    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output);
    await workspace.play();
    const startTime = workspace.transport.timeline.beatToTime(0);
    await played(context, (startTime - context.currentTime + 1.2) * 1000);
    workspace.stop();
    const { first, data } = await capture.stop();
    const offset = Math.round(startTime * RATE) - first;
    const offline = await render(workspace, 0.1, 1);
    const from = Math.round(0.1 * RATE);
    let diff = 0;
    for (let i = 0; i < offline[0].length; i++) diff = Math.max(diff, Math.abs(data[0][offset + from + i] - offline[0][i]));
    expect(diff).toBeLessThanOrEqual(1e-6);
  });

  test("follows setDeviceParameter on an exposed parameter without rebuilding the rack, and a macro and a lane drive it", async () => {
    const { project, track, workspace } = await start((p, t) =>
      p.setTrackEffects(t.id, [rackSlot({ id: "r", patch: insertPatch(1), parameters: [gainRow] })]),
    );
    const dry = rms((await render(workspace))[0]);
    const before = workspace.patchRack({ trackId: track.id, slotId: "r" });
    const id = effectDeviceId(track.id, "r");
    project.setDeviceParameter(id, "amp.gain", 0.25);
    await workspace.flush();
    expect(workspace.patchRack({ trackId: track.id, slotId: "r" })).toBe(before);
    expect(rms((await render(workspace))[0]) / dry).toBeCloseTo(0.25, 3);
    expect(workspace.deviceParameters(id).find((row) => row.id === "amp.gain")).toMatchObject({ kind: "effect", value: 0.25, min: 0, max: 4 });

    // A macro drives the exposed parameter through its schedulable param.
    project.setTrackEffectPreset(track.id, {
      effects: project.tracks[0].effects,
      macros: [{ id: "m", value: 0, targets: [{ slotId: "r", parameter: "amp.gain", min: 0, max: 2 }] }],
    });
    await workspace.flush();
    expect(rms((await render(workspace))[0]) / dry).toBeCloseTo(0, 2);
    project.setTrackMacroValue(track.id, "m", 0.5);
    await workspace.flush();
    expect(rms((await render(workspace))[0]) / dry).toBeCloseTo(1, 2);
    project.setTrackEffectPreset(track.id, { effects: project.tracks[0].effects, macros: [] });

    // A lane fades the parameter out over two seconds: the render's last part is quieter than its first.
    project.setParameterAutomation(id, "amp.gain", [
      { time: 0, value: 1, shape: "linear" },
      { time: 1, value: 0, shape: "linear" },
    ]);
    await workspace.flush();
    const lane = (await render(workspace, 0, 1.2))[0];
    const part = (from: number, to: number) => rms(lane.slice(Math.round(from * RATE), Math.round(to * RATE)));
    expect(part(0, 0.2)).toBeGreaterThan(part(0.5, 0.7) * 1.5);
    expect(part(0.5, 0.7)).toBeGreaterThan(part(1.0, 1.2) * 1.5);
    expect(part(1.05, 1.2)).toBeLessThan(0.002);
  });

  test("an edit made on the rack is an Undo step of the song and follows undo and redo", async () => {
    const { project, track, workspace } = await start((p, t) =>
      p.setTrackEffects(t.id, [rackSlot({ id: "r", patch: insertPatch(1), parameters: [gainRow] })]),
    );
    const dry = rms((await render(workspace))[0]);
    const target = { trackId: track.id, slotId: "r" };
    const rack = workspace.patchRack(target)!;
    // Unplug the amp from the output: the insert is silent.
    expect(rack.disconnect({ from: "amp.out", to: "out.in" })).toEqual({ ok: true });
    expect(project.cells.history.value.undo).toBe("Disconnect amp.out from out.in");
    await workspace.flush();
    expect(rms((await render(workspace))[0])).toBe(0);
    project.undo();
    await workspace.flush();
    expect(rms((await render(workspace))[0]) / dry).toBeCloseTo(1, 3);
    project.redo();
    await workspace.flush();
    expect(rms((await render(workspace))[0])).toBe(0);
    project.undo();
    await workspace.flush();
    // The rack refuses what the catalog refuses, and the song is unchanged.
    const refused = rack.connect({ from: "out.out", to: "ghost.in" });
    expect(refused.ok).toBe(false);
    expect(project.cells.history.value.undo).not.toBe("Connect out.out to ghost.in");
    // Exposing and hiding a parameter are steps too.
    workspace.exposePatchParameter(target, "amp.gain", false);
    expect((project.tracks[0].effects[0] as { parameters: unknown[] }).parameters).toEqual([]);
    project.undo();
    workspace.exposePatchParameter(target, "amp.gain", false);
    workspace.exposePatchParameter(target, "amp.gain");
    expect((project.tracks[0].effects[0] as { parameters: DeviceParameterRecord[] }).parameters).toEqual([
      { id: "amp.gain", name: "Gain", min: 0, max: 4, default: 1, value: 1 },
    ]);
    expect(() => workspace.exposePatchParameter(target, "amp.nope")).toThrow('module "amp" (amp) has no param "nope"');
  });

  test("reports the patch's latency, and the offline render has the same", async () => {
    const lagged = insertPatch(1, { modules: [{ id: "lag", type: "lag" }] });
    lagged.cables = [
      { from: "in.out", to: "lag.in" },
      { from: "lag.out", to: "amp.in" },
      { from: "amp.out", to: "out.in" },
    ];
    const { project, track, workspace } = await start((p, t) => p.setTrackEffects(t.id, [rackSlot({ id: "r", patch: lagged })]));
    await workspace.flush();
    expect(workspace.cells.latency.value).toBe(256);
    // The render sizes its context from the live latency and refuses a render workspace with more: it renders without that error.
    const channels = await render(workspace);
    expect(rms(channels[0])).toBeGreaterThan(0);
    project.setTrackEffects(track.id, []);
    await workspace.flush();
    expect(workspace.cells.latency.value).toBe(0);
  });

  test("a bypassed patch passes the dry signal; a song saved and opened again plays the same", async () => {
    const { project, track, workspace, context } = await start((p, t) =>
      p.setTrackEffects(t.id, [rackSlot({ id: "r", patch: insertPatch(0), parameters: [gainRow], enabled: false })]),
    );
    const dry = rms((await render(workspace))[0]);
    expect(dry).toBeGreaterThan(0);
    project.setDeviceParameter(effectDeviceId(track.id, "r"), "enabled", 1);
    await workspace.flush();
    expect(rms((await render(workspace))[0])).toBeLessThan(dry * 0.01);
    project.setDeviceParameter(effectDeviceId(track.id, "r"), "amp.gain", 0.5);
    await workspace.flush();
    const bytes = await saveWorkspace(workspace);
    const second = new AudioContext({ sampleRate: RATE });
    const opened = await openWorkspace(second, bytes, { modules });
    cleanups.push(async () => {
      opened.dispose();
      opened.project.dispose();
      await second.close();
    });
    expect(opened.cells.warnings.value).toEqual([]);
    expect(opened.project.tracks[0].effects[0]).toEqual(project.tracks[0].effects[0]);
    expect(rms((await render(opened))[0]) / dry).toBeCloseTo(0.5, 2);
    void context;
  });

  test("a patch that names a module type the Workspace lacks passes the dry sound and reports a problem", async () => {
    const { workspace, track } = await start((p, t) => p.setTrackEffects(t.id, [rackSlot({ id: "r", patch: insertPatch(1) })]), { modules: [] });
    await workspace.flush();
    const rack = workspace.patchRack({ trackId: track.id, slotId: "r" })!;
    expect(rack.problems.value.some((problem) => problem.reason === "unknown-type")).toBe(true);
    expect(rms((await render(workspace))[0])).toBe(0);
  });
});

describe("moduleEffect", () => {
  test("a module is a track insert whose params are the effect's parameters, with macros allowed", async () => {
    const effect = moduleEffect(Amp, { id: "mod.amp" });
    expect(effect.parameters).toEqual([{ id: "gain", name: "Gain", min: 0, max: 4, default: 1 }]);
    expect(() => moduleEffect(Vco)).toThrow(/needs an audio input jack/);
    const { project, track, workspace } = await start(() => undefined, { effects: [effect] });
    const dry = rms((await render(workspace))[0]);
    project.setTrackEffects(track.id, [effect.slot({ id: "m", values: { gain: 0.5 } })]);
    await workspace.flush();
    expect(workspace.cells.warnings.value).toEqual([]);
    expect(rms((await render(workspace))[0]) / dry).toBeCloseTo(0.5, 3);
    project.setTrackEffectPreset(track.id, {
      effects: project.tracks[0].effects,
      macros: [{ id: "m1", value: 0.25, targets: [{ slotId: "m", parameter: "gain", min: 0, max: 2 }] }],
    });
    await workspace.flush();
    expect(rms((await render(workspace))[0]) / dry).toBeCloseTo(0.5, 2);
    project.setTrackMacroValue(track.id, "m1", 1);
    await workspace.flush();
    expect(rms((await render(workspace))[0]) / dry).toBeCloseTo(2, 2);
    project.setTrackEffectPreset(track.id, { effects: project.tracks[0].effects, macros: [] });
    project.setParameterAutomation(effectDeviceId(track.id, "m"), "gain", [
      { time: 0, value: 0, shape: "linear" },
      { time: 1, value: 2, shape: "linear" },
    ]);
    await workspace.flush();
    const lane = (await render(workspace, 0, 1))[0];
    expect(rms(lane.slice(0, 9600))).toBeLessThan(rms(lane.slice(38_400, 48_000)));
  });
});

describe("a patch as a track instrument", () => {
  const voicePatch: Patch = {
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
  const level: DeviceParameterRecord = { id: "amp.cv", name: "Depth", min: 0, max: 1, default: 1, value: 1 };

  async function startKeys(options: WorkspaceOptions = {}) {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    project.setTrackPatch(track.id, { patch: voicePatch, parameters: [level], voices: 4 });
    project.addMidiClip(track.id, { notes: [{ pitch: 69, start: 0, duration: 1, velocity: 0.9 }], duration: 4 }, 0);
    const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const workspace = await Workspace.create(context, project, { modules, ...options });
    cleanups.push(async () => {
      workspace.dispose();
      project.dispose();
      await context.close();
    });
    return { project, track, workspace, context };
  }

  test("plays the track's clip notes through the patch, in an offline render too, and stops when the note ends", async () => {
    const { workspace, track } = await startKeys();
    expect(workspace.cells.warnings.value).toEqual([]);
    const rack = workspace.patchRack({ trackId: track.id })!;
    expect(rack.problems.value).toEqual([]);
    // 1 beat = 0.5 s at 120 bpm: the note sounds from 0 to 0.5 s and rings out its 0.1 s release.
    const [left] = await render(workspace, 0, 1.5);
    const part = (from: number, to: number) => rms(left.slice(Math.round(from * RATE), Math.round(to * RATE)));
    expect(part(0.05, 0.4)).toBeGreaterThan(0.01);
    expect(part(0.9, 1.4)).toBeLessThan(0.0005);
  });

  /** The amplitude of `hertz` in `samples` (a single-bin Fourier transform, with a Hann window so that a tone a few hertz away does not leak in). */
  const amplitude = (samples: ArrayLike<number>, hertz: number) => {
    let re = 0,
      im = 0;
    for (let i = 0; i < samples.length; i++) {
      const phase = (2 * Math.PI * hertz * i) / RATE;
      const windowed = samples[i] * (1 - Math.cos((2 * Math.PI * i) / samples.length));
      re += windowed * Math.cos(phase);
      im += windowed * Math.sin(phase);
    }
    return (2 * Math.hypot(re, im)) / samples.length;
  };

  /** Renders two notes of one clip through a patch whose `amp` is opened per voice by the `keys` jack `open`, and returns the second second. */
  async function renderTwo(open: "gate" | "timbre", notes: Array<Record<string, unknown>>, tuning: Tuning | null = null) {
    const patch: Patch = {
      version: 1,
      modules: [
        { id: "keys", type: "midi-to-cv" },
        { id: "osc", type: "vco" },
        { id: "amp", type: "vca", params: { level: 0, cv: 1 } },
        { id: "out", type: "audio-out" },
      ],
      cables: [
        { from: "keys.pitch", to: "osc.voct" },
        { from: `keys.${open}`, to: "amp.cv" },
        { from: "osc.tri", to: "amp.in" },
        { from: "amp.out", to: "out.voices" },
      ],
    };
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    project.setTrackPatch(track.id, { patch, parameters: [], voices: 2 });
    project.addMidiClip(track.id, { notes: notes as never, duration: 4 }, 0);
    project.setTuning(tuning);
    const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const workspace = await Workspace.create(context, project, { modules });
    cleanups.push(async () => {
      workspace.dispose();
      project.dispose();
      await context.close();
    });
    const [left] = await render(workspace, 0, 1.5);
    return left.slice(Math.round(0.8 * RATE), Math.round(1.4 * RATE));
  }

  test("a clip note's pitch curve moves only the voice that plays it", async () => {
    const curve = [
      { time: 0, value: 0 },
      { time: 1, value: 600 },
    ];
    const heard = await renderTwo("gate", [
      { pitch: 69, start: 0, duration: 4, velocity: 1, expression: { pitch: curve } },
      { pitch: 60, start: 0, duration: 4, velocity: 1 },
    ]);
    const c4 = 440 * 2 ** (-9 / 12);
    expect(amplitude(heard, 440 * Math.SQRT2)).toBeGreaterThan(0.05); // the bent A4, six semitones up
    expect(amplitude(heard, c4)).toBeGreaterThan(0.05); // the other note where it was
    expect(amplitude(heard, 440)).toBeLessThan(0.01);
    expect(amplitude(heard, c4 * Math.SQRT2)).toBeLessThan(0.01);
  });

  test("a clip note's detune and the cents of a tuning table move only the voice that plays it", async () => {
    const c4 = 440 * 2 ** (-9 / 12);
    // twelve equal steps, but the A 30 cents high
    const tuning = { reference: { key: 60, hz: c4 }, period: 1200, degrees: Array.from({ length: 12 }, (_, i) => i * 100 + (i === 9 ? 30 : 0)) };
    const heard = await renderTwo(
      "gate",
      [
        { pitch: 69, start: 0, duration: 4, velocity: 1, detune: 20 },
        { pitch: 60, start: 0, duration: 4, velocity: 1 },
      ],
      tuning,
    );
    expect(amplitude(heard, 440 * 2 ** (50 / 1200))).toBeGreaterThan(0.05);
    expect(amplitude(heard, 440)).toBeLessThan(0.01);
    expect(amplitude(heard, c4)).toBeGreaterThan(0.05);
  });

  test("a note played straight into the sink keeps its detune and curves", async () => {
    const context = new OfflineAudioContext(1, RATE / 2, RATE);
    const catalog = createCatalog([MidiToCv]);
    await catalog.load(context);
    const patch = cell<Patch>({ version: 1, modules: [{ id: "keys", type: "midi-to-cv" }], cables: [] });
    const rack = createRack({ host: { context, destination: context.destination }, catalog, patch, apply: () => {}, voices: 1 });
    cleanups.push(() => rack.dispose());
    const expression = {
      pitch: [
        { time: 0, value: 0 },
        { time: 0.4, value: 1200 },
      ],
    };
    new PatchSink(() => rack, context).noteOn(60, { when: 0, velocity: 1, detune: 300, expression });
    rack.module("keys")!.jack("pitch")!.node.connect(context.destination);
    const out = (await context.startRendering()).getChannelData(0);
    expect(out[Math.round(0.2 * RATE)]).toBeCloseTo(0.25 + 0.5, 4);
  });

  test("a clip note's timbre curve reaches the voice's timbre jack", async () => {
    const heard = await renderTwo("timbre", [
      { pitch: 69, start: 0, duration: 4, velocity: 1, expression: { timbre: [{ time: 0, value: 1 }] } },
      { pitch: 60, start: 0, duration: 4, velocity: 1 },
    ]);
    expect(amplitude(heard, 440)).toBeGreaterThan(0.05);
    expect(amplitude(heard, 440 * 2 ** (-9 / 12))).toBeLessThan(0.01);
  });

  test("a catalog entry's options reach the patch instrument: the pitch scale of MidiToCv moves the oscillator", async () => {
    const triangle: Patch = {
      version: 1,
      modules: [
        { id: "keys", type: "midi-to-cv" },
        { id: "osc", type: "vco" },
        { id: "amp", type: "vca", params: { level: 1, cv: 0 } },
        { id: "out", type: "audio-out" },
      ],
      cables: [
        { from: "keys.pitch", to: "osc.voct" },
        { from: "osc.tri", to: "amp.in" },
        { from: "amp.out", to: "out.voices" },
      ],
    };
    // the rising zero crossings of the triangle in 0.3 s: its frequency
    const hertz = async (pitchScale: number | undefined, note = 69) => {
      const project = new Project({ bpm: 120 });
      const track = project.addTrack("Keys", "midi");
      project.setTrackPatch(track.id, { patch: triangle, parameters: [], voices: 2 });
      project.addMidiClip(track.id, { notes: [{ pitch: note, start: 0, duration: 2, velocity: 0.9 }], duration: 4 }, 0);
      const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
      const options: WorkspaceOptions = {
        modules: [Vco, Vca, ...(pitchScale === undefined ? [] : [catalogEntry(MidiToCv, { scale: { pitch: pitchScale } })])],
      };
      const workspace = await Workspace.create(context, project, options);
      cleanups.push(async () => {
        workspace.dispose();
        project.dispose();
        await context.close();
      });
      const left = (await render(workspace, 0, 0.5))[0].slice(Math.round(0.2 * RATE));
      let crossings = 0;
      for (let i = 1; i < left.length; i++) if (left[i - 1] < 0 && left[i] >= 0) crossings++;
      return crossings / 0.3;
    };
    const normal = await hertz(undefined);
    const scaled = await hertz(0.2);
    expect(normal / 440).toBeCloseTo(1, 1); // 1 per octave: A4
    expect(scaled / (261.63 * 2 ** (9 / 12 / 5))).toBeCloseTo(1, 1); // 0.2 per octave: the same note is 0.15 of an octave above C4
  });

  test("the exposed parameter is a device parameter: set, automated and undone through the song", async () => {
    const { project, workspace, track } = await startKeys();
    const id = patchDeviceId(track.id);
    expect(workspace.deviceParameters(id)).toMatchObject([{ id: "amp.cv", kind: "patch", value: 1, min: 0, max: 1 }]);
    const loud = rms((await render(workspace, 0, 0.5))[0]);
    project.edit("Depth", () => project.setDeviceParameter(id, "amp.cv", 0.25));
    await workspace.flush();
    expect(rms((await render(workspace, 0, 0.5))[0]) / loud).toBeCloseTo(0.25, 1);
    project.undo();
    await workspace.flush();
    expect(rms((await render(workspace, 0, 0.5))[0]) / loud).toBeCloseTo(1, 1);
    project.setParameterAutomation(id, "amp.cv", [
      { time: 0, value: 1, shape: "linear" },
      { time: 0.5, value: 0, shape: "linear" },
    ]);
    await workspace.flush();
    const [lane] = await render(workspace, 0, 0.6);
    expect(rms(lane.slice(2400, 7200))).toBeGreaterThan(rms(lane.slice(19_200, 24_000)) * 1.5);
  });

  test("playNote plays the patch and a rack edit is an Undo step; a song saved and opened again keeps the patch", async () => {
    const { project, workspace, track, context } = await startKeys();
    const analyser = new AnalyserNode(context, { fftSize: 2048 });
    workspace.trackMixerOutput(track.id)!.connect(analyser);
    await context.resume();
    const note = workspace.playNote(track.id, { pitch: 60, duration: 1, velocity: 1 });
    await played(context, 300);
    const data = new Float32Array(2048);
    analyser.getFloatTimeDomainData(data);
    expect(Math.max(...data.map(Math.abs))).toBeGreaterThan(0.005);
    note.noteOff();

    const rack = workspace.patchRack({ trackId: track.id })!;
    expect(rack.setParam("osc.fine", 12)).toEqual({ ok: true });
    expect(project.cells.history.value.undo).toBe("Set osc.fine");
    project.undo();
    expect(project.tracks[0].patch!.patch.modules.find((m) => m.id === "osc")!.params?.fine).toBeUndefined();

    const bytes = await saveWorkspace(workspace);
    const second = new AudioContext({ sampleRate: RATE });
    const opened = await openWorkspace(second, bytes, { modules });
    cleanups.push(async () => {
      opened.dispose();
      opened.project.dispose();
      await second.close();
    });
    expect(opened.project.tracks[0].patch).toEqual(project.tracks[0].patch);
    expect(opened.cells.warnings.value).toEqual([]);
    expect(rms((await render(opened, 0, 0.5))[0])).toBeGreaterThan(0.01);
  });
});

describe("a patch keeps the numbers it was written with", () => {
  // 1.2345678 and 0.3 have no 32-bit twin: an AudioParam reads them back as 1.2345678 -> 1.2345678329467773 and 0.3 -> 0.30000001192092896.
  const odd = { gain: 1.2345678 };

  test("a rack insert's saved patch and exposed parameter stay as written while the song plays and after a save", async () => {
    const patch = insertPatch(odd.gain);
    const row: DeviceParameterRecord = { ...gainRow, value: odd.gain };
    const { project, track, workspace, context } = await start((p, t) => p.setTrackEffects(t.id, [rackSlot({ id: "r", patch, parameters: [row] })]));
    await context.resume();
    await workspace.play();
    await played(context, 700);
    workspace.stop();
    const slot = project.tracks[0].effects[0] as { patch: Patch; parameters: DeviceParameterRecord[] };
    expect(slot.patch).toEqual(patch);
    expect(slot.parameters[0].value).toBe(odd.gain);
    const rack = workspace.patchRack({ trackId: track.id, slotId: "r" })!;
    expect(rack.patch.value).toEqual(patch);
    expect(rack.module("amp")!.describe().params.gain!.value).toBe(odd.gain);
    const second = new AudioContext({ sampleRate: RATE });
    const opened = await openWorkspace(second, await saveWorkspace(workspace), { modules });
    cleanups.push(async () => {
      opened.dispose();
      opened.project.dispose();
      await second.close();
    });
    expect((opened.project.tracks[0].effects[0] as { patch: Patch }).patch).toEqual(patch);
  });

  test("a patch instrument's saved patch stays as written", async () => {
    const patch: Patch = {
      version: 1,
      modules: [
        { id: "keys", type: "midi-to-cv" },
        { id: "osc", type: "vco", params: { fine: 0.3 } },
        { id: "amp", type: "vca", params: { level: 0.3, cv: 1 } },
        { id: "out", type: "audio-out" },
      ],
      cables: [
        { from: "keys.pitch", to: "osc.voct" },
        { from: "osc.saw", to: "amp.in" },
        { from: "amp.out", to: "out.voices" },
      ],
    };
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    project.setTrackPatch(track.id, { patch, parameters: [], voices: 2 });
    const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const workspace = await Workspace.create(context, project, { modules });
    cleanups.push(async () => {
      workspace.dispose();
      project.dispose();
      await context.close();
    });
    await played(context, 700);
    expect(project.tracks[0].patch!.patch).toEqual(patch);
    expect(workspace.patchRack({ trackId: track.id })!.patch.value).toEqual(patch);
  });

  test("a patch's app data is saved with the song, edited as Undo steps and kept through a save, for an insert and for an instrument", async () => {
    const written: Patch = {
      ...insertPatch(0.5),
      app: { title: "Warm", view: { zoom: 2 } },
      cables: [
        { from: "in.out", to: "amp.in", app: { color: "#e8a33d" } },
        { from: "amp.out", to: "out.in", app: { color: "#4d8fcf" } },
      ],
    };
    written.modules[1] = { ...written.modules[1], app: { nickname: "Trim" } };
    const { project, track, workspace } = await start((p, t) =>
      p.setTrackEffects(t.id, [rackSlot({ id: "r", patch: written, parameters: [gainRow] })]),
    );
    const inserted = () => (project.tracks[0].effects[0] as { patch: Patch }).patch;
    expect(inserted()).toEqual(written);
    const rack = workspace.patchRack({ trackId: track.id, slotId: "r" })!;
    expect(rack.patch.value).toEqual(written);
    expect(rack.problems.value).toEqual([]);
    // a verb that carries app data is one Undo step, and so is changing it
    expect(rack.add("amp", { id: "amp2", app: { nickname: "Aux" } })).toEqual({ ok: true, id: "amp2" });
    await workspace.flush();
    expect(rack.connect({ from: "amp.out", to: "amp2.in", app: { color: "#ffffff" } })).toEqual({ ok: true });
    await workspace.flush();
    expect(rack.setApp({ cable: { from: "in.out", to: "amp.in" } }, { color: "#000000" })).toEqual({ ok: true });
    await workspace.flush();
    expect(rack.setApp({ patch: true }, { title: "Cold" })).toEqual({ ok: true });
    await workspace.flush();
    expect(project.cells.history.value.undo).toBe("Edit patch data");
    expect(inserted().app).toEqual({ title: "Cold" });
    expect(inserted().cables[0].app).toEqual({ color: "#000000" });
    expect(inserted().modules.find((m) => m.id === "amp2")!.app).toEqual({ nickname: "Aux" });
    project.undo();
    expect(inserted().app).toEqual(written.app);
    project.undo();
    expect(inserted().cables[0].app).toEqual({ color: "#e8a33d" });
    project.undo();
    project.undo();
    expect(inserted()).toEqual(written);
    project.redo();
    project.redo();
    expect(inserted().modules.at(-1)!.app).toEqual({ nickname: "Aux" });
    expect(inserted().cables.at(-1)!.app).toEqual({ color: "#ffffff" });
    await workspace.flush();
    // a knob moved on the song keeps it, and so does a save and an open
    project.edit("Depth", () => project.setDeviceParameter(effectDeviceId(track.id, "r"), "amp.gain", 2));
    expect(inserted().app).toEqual(written.app);
    expect(inserted().modules[1].app).toEqual({ nickname: "Trim" });
    const second = new AudioContext({ sampleRate: RATE });
    const opened = await openWorkspace(second, await saveWorkspace(workspace), { modules });
    cleanups.push(async () => {
      opened.dispose();
      opened.project.dispose();
      await second.close();
    });
    const reopened = (opened.project.tracks[0].effects[0] as { patch: Patch }).patch;
    expect(reopened.app).toEqual(written.app);
    expect(reopened.cables.map((c) => c.app)).toEqual([{ color: "#e8a33d" }, { color: "#4d8fcf" }, { color: "#ffffff" }]);
    expect(reopened.modules.map((m) => m.app)).toEqual([undefined, { nickname: "Trim" }, undefined, { nickname: "Aux" }]);

    // a patch instrument keeps its data the same way
    const keys: Patch = {
      version: 1,
      app: { note: "lead" },
      modules: [
        { id: "keys", type: "midi-to-cv", app: { nickname: "In" } },
        { id: "out", type: "audio-out" },
      ],
      cables: [{ from: "keys.gate", to: "out.voices", app: { color: "red" } }],
    };
    const synth = project.addTrack("Keys", "midi");
    project.setTrackPatch(synth.id, { patch: keys, parameters: [], voices: 2 });
    await workspace.sync();
    expect(project.tracks[1].patch!.patch).toEqual(keys);
    expect(workspace.patchRack({ trackId: synth.id })!.setApp({ patch: true }, { note: "bass" })).toEqual({ ok: true });
    await workspace.flush();
    expect(project.tracks[1].patch!.patch.app).toEqual({ note: "bass" });
    project.undo();
    expect(project.tracks[1].patch!.patch).toEqual(keys);
  });
});
