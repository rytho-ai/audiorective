import { ManualTickSource } from "@audiorective/clock";
import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Project, Workspace, mixerDeviceId, openWorkspace, effectDeviceId, renderMixRange, saveWorkspace, type ProjectTrack } from "../src";
import { mcpTools, type McpToolResult } from "../src/mcp";
import { recordGesture } from "./helpers/gesture-recipe";
import { LiveCapture, played } from "./helpers/live-capture";

/**
 * Lanes of every automatable value, heard: built-in effects, the track mixer (pan, sends) and a WebCLAP plug-in, in live play and in offline renders, plus the
 * recipe that keeps a knob movement as automation (`workspace.suspendAutomation` plus direct writes, see helpers/gesture-recipe.ts).
 */
const RATE = 48_000;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const bundle = "/@fs" + new URL("../../../apps/daw-studio/public/plugin/oxo-synth2.wclap", import.meta.url).pathname.replace(/^\/@fs/, "");
// The WebCLAP test plug-in (oxo-synth2): 0..127 parameters, `amp gain` scales the level.
const AMP_GAIN = "29";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const noise = (seconds: number, seed = 7) => {
  let state = seed;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 2 ** 32 - 0.5) * 0.5;
  });
};
const rms = (samples: ArrayLike<number>, from = 0, to = samples.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, to - from));
};
/** The level of `channel` over `span` seconds centred on project second `at`, for a render that starts at project second `start`. */
const level = (channel: Float32Array, start: number, at: number, span = 0.15) =>
  rms(channel, Math.max(0, Math.round((at - span / 2 - start) * RATE)), Math.round((at + span / 2 - start) * RATE));
const lane = (points: Array<[number, number, ("linear" | "hold")?]>) =>
  points.map(([time, value, shape]) => ({ time, value, shape: shape ?? ("linear" as const) }));
/** The equal-power gains of a mono source panned to `pan`. */
const law = (pan: number) => ({ left: Math.cos(((pan + 1) * Math.PI) / 4), right: Math.sin(((pan + 1) * Math.PI) / 4) });

/** A live Workspace on a song with one mono noise track, a bus and whatever `setup` adds. */
async function start(setup: (project: Project, track: ProjectTrack, bus: ProjectTrack) => void, seconds = 3, options: { effects?: never } = {}) {
  void options;
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("A", "audio");
  const bus = project.addTrack("Bus", "bus");
  project.addAudioClip(track.id, { sampleRate: RATE, channels: [noise(seconds)] }, 0);
  setup(project, track, bus);
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { project, track, bus, context, workspace, mixer: mixerDeviceId(track.id) };
}
/** The offline render of project seconds `from` to `to`, both channels. */
async function render(workspace: Workspace, from = 0.2, to = 2.8) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: from, endSeconds: to },
    prerollSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels;
}

describe("a pan lane", () => {
  test("moves the balance over an offline render as the equal-power law says", async () => {
    const { project, workspace, mixer } = await start(() => undefined);
    const centre = await render(workspace);
    const centreLevel = level(centre[0], 0.2, 1.5, 1);
    project.setParameterAutomation(
      mixer,
      "pan",
      lane([
        [0, -1],
        [3, 1, "hold"],
      ]),
    );
    await workspace.flush();
    const out = await render(workspace);
    for (const second of [0.5, 1.5, 2.5]) {
      const { left, right } = law(-1 + (2 * second) / 3);
      expect(level(out[0], 0.2, second) / centreLevel).toBeCloseTo(left / Math.SQRT1_2, 1);
      expect(level(out[1], 0.2, second) / centreLevel).toBeCloseTo(right / Math.SQRT1_2, 1);
    }
  }, 30_000);

  test("wins over the stored pan, and removing it brings the stored pan back", async () => {
    const { project, workspace, track, mixer } = await start(() => undefined);
    project.setTrackPan(track.id, 1);
    const right = await render(workspace);
    expect(level(right[0], 0.2, 1.5) / level(right[1], 0.2, 1.5)).toBeLessThan(0.05);
    project.setParameterAutomation(mixer, "pan", lane([[0, -1, "hold"]]));
    await workspace.flush();
    const left = await render(workspace);
    expect(level(left[1], 0.2, 1.5) / level(left[0], 0.2, 1.5)).toBeLessThan(0.05);
    // A write of the stored pan while the lane plays does not reach the sound.
    project.setTrackPan(track.id, 0.5);
    await workspace.flush();
    expect(level((await render(workspace))[1], 0.2, 1.5) / level(left[0], 0.2, 1.5)).toBeLessThan(0.05);
    project.setParameterAutomation(mixer, "pan", []);
    await workspace.flush();
    const back = await render(workspace);
    expect(level(back[1], 0.2, 1.5) / level(back[0], 0.2, 1.5)).toBeGreaterThan(1.5);
  }, 30_000);
});

describe("a send lane", () => {
  test("changes the bus level over time", async () => {
    const { project, workspace, mixer, bus, track } = await start((p, t, b) =>
      p.setTrackRouting(t.id, { outputBusId: null, sends: [{ busId: b.id, gain: 0 }] }),
    );
    void track;
    const dry = await render(workspace);
    const base = level(dry[0], 0.2, 1.5, 1);
    project.setParameterAutomation(
      mixer,
      `send:${bus.id}`,
      lane([
        [0, 0],
        [3, 2, "hold"],
      ]),
    );
    await workspace.flush();
    expect(workspace.cells.warnings.value).toEqual([]);
    const out = await render(workspace);
    for (const second of [0.5, 1.5, 2.5]) expect(level(out[0], 0.2, second, 0.3) / base).toBeCloseTo(1 + (2 * second) / 3, 0);
    // The send is removed with its lane: the dry level is what remains.
    project.edit("Drop send", () => project.setTrackRouting(project.tracks[0].id, { outputBusId: null, sends: [] }));
    await workspace.flush();
    expect(project.tracks[0].parameterAutomation).toEqual([]);
    expect(level((await render(workspace))[0], 0.2, 2.5, 0.3) / base).toBeCloseTo(1, 1);
  }, 30_000);
});

describe("a built-in effect lane", () => {
  test("a filter frequency lane closes the filter over the render", async () => {
    const { project, workspace, track } = await start((p, t) =>
      p.setTrackEffects(t.id, [{ id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 18_000, q: 0.7 }]),
    );
    project.setParameterAutomation(
      effectDeviceId(track.id, "lp"),
      "frequency",
      lane([
        [0, 18_000],
        [3, 200, "hold"],
      ]),
    );
    await workspace.flush();
    expect(workspace.cells.warnings.value).toEqual([]);
    const out = await render(workspace);
    // White noise through a lowpass loses level as the cutoff falls; a fixed 18 kHz filter would not.
    expect(level(out[0], 0.2, 2.6) / level(out[0], 0.2, 0.4)).toBeLessThan(0.55);
    project.setParameterAutomation(effectDeviceId(track.id, "lp"), "frequency", []);
    await workspace.flush();
    const fixed = await render(workspace);
    expect(level(fixed[0], 0.2, 2.6) / level(fixed[0], 0.2, 0.4)).toBeGreaterThan(0.8);
  }, 30_000);

  test("a wet lane and an equalizer band lane play, and a stored write does not overwrite them", async () => {
    const { project, workspace, track } = await start((p, t) =>
      p.setTrackEffects(t.id, [
        { id: "eq", type: "eq", enabled: true, wet: 1, bands: [{ frequency: 1000, gain: 0, q: 1 }] },
        { id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 200, q: 0.7 },
      ]),
    );
    const eq = effectDeviceId(track.id, "eq");
    const lp = effectDeviceId(track.id, "lp");
    const plain = await render(workspace);
    project.setParameterAutomation(eq, "band0.gain", lane([[0, -24, "hold"]]));
    await workspace.flush();
    const cut = await render(workspace);
    expect(level(cut[0], 0.2, 1.5, 1)).toBeLessThan(level(plain[0], 0.2, 1.5, 1) * 0.99);
    // A stored band gain written while the lane plays is not heard.
    project.setDeviceParameter(eq, "band0.gain", 24);
    await workspace.flush();
    expect(level((await render(workspace))[0], 0.2, 1.5, 1) / level(cut[0], 0.2, 1.5, 1)).toBeCloseTo(1, 2);
    // The 200 Hz lowpass takes most of the noise away at wet 1; a wet lane from 0 to 1 lets the dry noise through at first.
    project.setParameterAutomation(
      lp,
      "wet",
      lane([
        [0, 0],
        [3, 1, "hold"],
      ]),
    );
    await workspace.flush();
    expect(workspace.cells.warnings.value).toEqual([]);
    const wet = await render(workspace);
    expect(level(wet[0], 0.2, 2.6, 0.3)).toBeLessThan(level(wet[0], 0.2, 0.3, 0.3) * 0.5);
  }, 60_000);
});

/** A transport render: the Workspace plays an offline context, and `during` runs at suspended frames (as the arrangement loop tests do). */
async function play(project: Project, seconds: number, setup: (workspace: Workspace) => void, during?: (workspace: Workspace, time: number) => void) {
  const QUANTUM = 128;
  const frames = Math.round(seconds * RATE);
  const context = new OfflineAudioContext(2, frames, RATE);
  const ticks = new ManualTickSource();
  const workspace = await Workspace.create(context as unknown as AudioContext, project, { destination: context.destination, tickSource: ticks });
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
  const suspendAt = (frame: number) => context.suspend((frame - QUANTUM / 2) / RATE);
  let stop = next();
  let suspended = stop === undefined ? undefined : suspendAt(stop);
  const rendering = context.startRendering();
  while (stop !== undefined && suspended) {
    await suspended;
    during?.(workspace, stop / RATE);
    ticks.tick();
    await workspace.renderSettled();
    stop = next();
    suspended = stop === undefined ? undefined : suspendAt(stop);
    await context.resume();
  }
  const buffer = await rendering;
  workspace.dispose();
  return [buffer.getChannelData(0), buffer.getChannelData(1)];
}

describe("a mixer lane follows the transport like the volume curve", () => {
  /** A constant 0.5 mono clip whose pan sweeps from left at 1 s to right at 2 s. */
  function bed() {
    const project = new Project({ bpm: 60 });
    const track = project.addTrack("Bed", "audio");
    project.addAudioClip(track.id, { sampleRate: RATE, channels: [new Float32Array(6 * RATE).fill(0.5)] }, 0);
    project.setParameterAutomation(
      mixerDeviceId(track.id),
      "pan",
      lane([
        [1, -1],
        [2, 1, "hold"],
      ]),
    );
    return project;
  }
  const pan = (second: number) => Math.min(1, Math.max(-1, -1 + 2 * (second - 1)));
  const at = (out: Float32Array[], second: number) => ({ left: out[0][Math.round(second * RATE)], right: out[1][Math.round(second * RATE)] });
  const expectPan = (out: Float32Array[], second: number, value: number) => {
    const { left, right } = law(value);
    expect(at(out, second).left).toBeCloseTo(0.5 * left, 1);
    expect(at(out, second).right).toBeCloseTo(0.5 * right, 1);
  };

  test("a seek before playing starts the lane from the sought position", async () => {
    const out = await play(bed(), 2, (workspace) => workspace.seek(1.5));
    expectPan(out, 0.05, pan(1.55));
    expectPan(out, 0.45, pan(1.95));
  }, 30_000);

  test("a seek while playing restarts the lane there", async () => {
    let jumpedAt = 0;
    const out = await play(
      bed(),
      3.5,
      () => undefined,
      (workspace, time) => {
        if (!jumpedAt && time > 0.5 && workspace.position > 2.2) {
          jumpedAt = time;
          workspace.seek(1);
        }
      },
    );
    expect(jumpedAt).toBeGreaterThan(2);
    // The pan was fully right before the jump and sweeps again from the left after it.
    expectPan(out, jumpedAt - 0.1, 1);
    expectPan(out, jumpedAt + 0.25, pan(1.25));
    expectPan(out, jumpedAt + 0.75, pan(1.75));
  }, 30_000);

  test("the arrangement loop restarts the lane at each wrap", async () => {
    const out = await play(bed(), 5, (workspace) => {
      workspace.loop.setRegion({ startBeat: 1, endBeat: 2 });
      workspace.loop.setEnabled(true);
    });
    // Loop of 1 s to 2 s at 60 bpm: the pan is at its midpoint half-way through each pass.
    for (const second of [1.5, 2.5, 3.5]) expectPan(out, second, 0);
    expectPan(out, 3.02, -1);
  }, 30_000);
});

describe("a WebCLAP plug-in lane", () => {
  /** A held note through the plug-in whose amp gain follows `points`. */
  async function plugin(points: Array<[number, number, ("linear" | "hold")?]>) {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Synth", "midi");
    project.addMidiClip(track.id, { notes: [{ pitch: 48, start: 0, duration: 30, velocity: 0.9 }], duration: 32 }, 0);
    const context = new AudioContext({ sampleRate: RATE });
    const workspace = await Workspace.create(context, project, { workletUrl: worklet });
    cleanups.push(async () => {
      workspace.dispose();
      project.dispose();
      await context.close();
    });
    const device = await workspace.addWebClapDevice(track.id, bundle);
    project.setParameterAutomation(device.id, AMP_GAIN, lane(points));
    await workspace.flush();
    return { project, track, context, workspace, device };
  }
  const renderPlugin = async (workspace: Workspace) => {
    const result = await renderMixRange(workspace, {
      expectedVersion: workspace.project.cells.version.value,
      range: { startSeconds: 0.5, endSeconds: 3.5 },
      prerollSeconds: 0.5,
    });
    if (result.status !== "rendered") throw new Error(result.reason);
    return result.audio.channels[0];
  };

  test("a lane changes the plug-in parameter over time in an offline render, a hold at its time", async () => {
    const { project, workspace, device } = await plugin([
      [0, 127, "hold"],
      [2, 5, "hold"],
    ]);
    const stored = project.tracks[0].devices[0].parameters.find((row) => row.id === AMP_GAIN)!.value;
    const out = await renderPlugin(workspace);
    const before = level(out, 0.5, 1.5, 0.5);
    const after = level(out, 0.5, 3, 0.5);
    expect(before).toBeGreaterThan(0.005);
    expect(after / before).toBeLessThan(0.2);
    // The step lands at 2 s: the level just before it is the high one, just after it the low one.
    expect(level(out, 0.5, 1.9, 0.1) / before).toBeGreaterThan(0.7);
    expect(level(out, 0.5, 2.15, 0.1) / before).toBeLessThan(0.3);
    // The lane is the song's: the table value is untouched, and removing the lane brings the table value back.
    expect(project.tracks[0].devices[0].parameters.find((row) => row.id === AMP_GAIN)!.value).toBe(stored);
    project.setParameterAutomation(device.id, AMP_GAIN, []);
    await workspace.flush();
    const plain = await renderPlugin(workspace);
    expect(level(plain, 0.5, 3, 0.5) / level(plain, 0.5, 1.5, 0.5)).toBeGreaterThan(0.7);
  }, 60_000);

  test("saving the song while a lane holds a parameter keeps the song's own value of it", async () => {
    const { project, workspace, context, device } = await plugin([[0, 127, "hold"]]);
    const value = () => project.tracks[0].devices[0].parameters.find((row) => row.id === AMP_GAIN)!.value;
    const stored = value();
    expect(stored).not.toBe(127);
    await context.resume();
    await played(context, 100); // the plug-in has taken the lane's value
    await workspace.checkpoint();
    expect(workspace.host(device.id)!.param(AMP_GAIN)!.value).toBe(127);
    expect(value()).toBe(stored);
  }, 60_000);

  test.each([
    ["track", "after"],
    ["track", "while"],
    ["device", "after"],
    ["device", "while"],
  ])(
    "undoing the removal of a %s %s its state is saved keeps the song's own value of a parameter that a lane holds",
    async (what, when) => {
      const { project, workspace, context, track, device } = await plugin([[0, 127, "hold"]]);
      const value = () => project.tracks[0]!.devices[0]!.parameters.find((row) => row.id === AMP_GAIN)!.value;
      const stored = value();
      expect(stored).not.toBe(127);
      await context.resume();
      await played(context, 100); // the plug-in has taken the lane's value
      if (when === "while") {
        const host = workspace.host(device.id)!;
        const save = host.saveState.bind(host);
        vi.spyOn(host, "saveState").mockImplementationOnce(async () => {
          const state = await save();
          project.undo();
          return state;
        });
      }
      project.edit("Remove", () => (what === "track" ? project.removeTrack(track.id) : project.removeDevice(device.id)));
      await workspace.flush();
      if (when === "after") project.undo();
      await workspace.flush();
      expect(project.cells.history.value.redo).toBe("Remove");
      expect(value()).toBe(stored);
    },
    60_000,
  );

  test("a ramp lane moves the level gradually", async () => {
    const { workspace } = await plugin([
      [0, 127],
      [3, 10, "hold"],
    ]);
    const out = await renderPlugin(workspace);
    const first = level(out, 0.5, 1, 0.4);
    const middle = level(out, 0.5, 2, 0.4);
    const last = level(out, 0.5, 3, 0.4);
    expect(first).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(last);
  }, 60_000);

  test("live play follows the lane, and a stop gives the plug-in its stored value back", async () => {
    const { project, workspace, context, device } = await plugin([
      [0, 127, "hold"],
      [1.5, 5, "hold"],
    ]);
    const stored = project.tracks[0].devices[0].parameters.find((row) => row.id === AMP_GAIN)!.value;
    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output);
    await workspace.play();
    await played(workspace.context, 2800);
    workspace.stop();
    await played(workspace.context, 900);
    workspace.play();
    await played(workspace.context, 800);
    workspace.stop();
    const { data } = await capture.stop();
    const total = data[0];
    // 0.3 to 1.2 s of the first pass is the high step; 1.9 to 2.8 s is the low one.
    expect(level(total, 0, 0.8, 0.8)).toBeGreaterThan(0.005);
    expect(level(total, 0, 2.4, 0.8) / level(total, 0, 0.8, 0.8)).toBeLessThan(0.3);
    expect(project.tracks[0].devices[0].parameters.find((row) => row.id === AMP_GAIN)!.value).toBe(stored);
    expect(workspace.host(device.id)!.param(AMP_GAIN)!.value).toBe(stored);
  }, 60_000);
});

describe("keeping a knob movement (suspendAutomation and direct writes)", () => {
  const livePan = (workspace: Workspace, trackId: string) =>
    (workspace as unknown as { tracks: Map<string, { channel: { params: { pan: { audioParam: AudioParam } } } }> }).tracks.get(trackId)!.channel
      .params.pan.audioParam.value;

  test("set while playing, then keep: one Undo step with the author, and the lane reproduces the movement in a render", async () => {
    const { project, workspace, mixer, context } = await start(() => undefined);
    await context.resume();
    await workspace.play();
    const version = project.cells.version.value;
    const gesture = recordGesture(workspace, project, { deviceId: mixer, parameterId: "pan", author: "ann" });
    const values = [-1, -0.6, -0.2, 0.2, 0.6, 1];
    for (const value of values) {
      gesture.set(value);
      await played(workspace.context, 180);
    }
    // Direct writes: heard, but no new version and no Undo step yet.
    expect(project.cells.version.value).toBe(version);
    expect(project.cells.history.value.undo).toBeUndefined();
    gesture.keep();
    workspace.stop();
    expect(project.cells.version.value).not.toBe(version);
    expect(project.cells.history.value.undo).toBe("Keep pan gesture");
    expect(project.cells.historyEntries.value[0]).toMatchObject({ label: "Keep pan gesture", author: "ann", side: "undo" });
    const [recorded] = project.tracks[0].parameterAutomation;
    expect(recorded).toMatchObject({ deviceId: mixer, parameterId: "pan" });
    expect(recorded.points.map((point) => point.value)).toEqual(values);
    const times = recorded.points.map((point) => point.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times.at(-1)! - times[0]).toBeGreaterThan(0.6);
    await workspace.flush();
    const out = await render(workspace, times[0], times.at(-1)!);
    const first = level(out[0], times[0], times[0] + 0.05, 0.1);
    expect(first).toBeGreaterThan(level(out[1], times[0], times[0] + 0.05, 0.1) * 5);
    const end = times.at(-1)!;
    expect(level(out[1], times[0], end - 0.05, 0.1)).toBeGreaterThan(level(out[0], times[0], end - 0.05, 0.1) * 5);
    // One Undo step takes the lane away again.
    expect(project.undo({ author: "ann" }).status).toBe("applied");
    expect(project.tracks[0].parameterAutomation).toEqual([]);
  }, 60_000);

  test("keeping while stopped writes a single point; a second gesture replaces the span and keeps the rest", async () => {
    const { project, workspace, mixer } = await start(() => undefined);
    workspace.seek(1);
    const one = recordGesture(workspace, project, { deviceId: mixer, parameterId: "pan" });
    one.set(0.2);
    one.set(0.4);
    one.keep();
    expect(project.tracks[0].parameterAutomation[0].points).toEqual([{ time: 1, value: 0.4, shape: "hold" }]);
    project.setParameterAutomation(
      mixer,
      "pan",
      lane([
        [0, -1],
        [1.5, 0],
        [3, 1],
        [4, 0, "hold"],
      ]),
    );
    const span = recordGesture(workspace, project, { deviceId: mixer, parameterId: "pan" });
    workspace.seek(1);
    span.set(0.5);
    workspace.seek(2);
    span.set(-0.5);
    span.keep();
    expect(project.tracks[0].parameterAutomation[0].points).toEqual(
      lane([
        [0, -1],
        [1, 0.5],
        [2, -0.5],
        [3, 1],
        [4, 0, "hold"],
      ]),
    );
  });

  test("discard leaves no lane, no new version and no Undo step; the value last set stays", async () => {
    const { project, workspace, mixer, track } = await start(() => undefined);
    const version = project.cells.version.value;
    const gesture = recordGesture(workspace, project, { deviceId: mixer, parameterId: "pan" });
    gesture.set(0.7);
    gesture.discard();
    expect(project.tracks[0].parameterAutomation).toEqual([]);
    expect(project.cells.version.value).toBe(version);
    expect(project.cells.history.value.undo).toBeUndefined();
    expect(project.tracks.find((item) => item.id === track.id)!.pan).toBe(0.7);
  });

  test("it records on an effect, a send, a plug-in parameter and the volume, each as one Undo step", async () => {
    const { project, workspace, mixer, bus, track } = await start((p, t, b) => {
      p.setTrackEffects(t.id, [{ id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 }]);
      p.setTrackRouting(t.id, { outputBusId: null, sends: [{ busId: b.id, gain: 0.5 }] });
      p.addDevice(t.id, {
        kind: "webclap",
        pluginId: "x",
        name: "X",
        vendor: "",
        version: "",
        bundleUrl: "/x.wclap",
        parameters: [{ id: "3", name: "Cutoff", min: 0, max: 127, default: 64, value: 64, step: 1 }],
      });
      p.setTrackVolume(t.id, 0.5);
    });
    const device = project.tracks[0].devices[0];
    for (const [deviceId, parameterId, value] of [
      [effectDeviceId(track.id, "lp"), "frequency", 4000],
      [mixer, `send:${bus.id}`, 1.5],
      [device.id, "3", 100],
    ] as const) {
      const gesture = recordGesture(workspace, project, { deviceId, parameterId });
      gesture.set(value);
      gesture.keep();
      const kept = project.tracks[0].parameterAutomation.find((item) => item.deviceId === deviceId && item.parameterId === parameterId)!;
      expect(kept.points).toEqual([{ time: 0, value, shape: "hold" }]);
      expect(project.cells.history.value.undo).toBe(`Keep ${parameterId} gesture`);
    }
    // The volume curve multiplies the fader, so the curve takes the movement relative to where the fader began, and the fader goes back there.
    const volume = recordGesture(workspace, project, { deviceId: mixer, parameterId: "volume" });
    volume.set(0.25);
    volume.set(0.5);
    volume.keep();
    expect(project.tracks[0].volumeAutomation).toEqual([{ time: 0, value: 1, shape: "hold" }]);
    expect(project.tracks[0].volume).toBe(0.5);
    expect(project.cells.history.value.undo).toBe("Keep volume gesture");
  });

  test("suspendAutomation refuses what a lane refuses, and a direct write refuses a value the parameter does not take", async () => {
    const { project, workspace, mixer, track } = await start((p, t) =>
      p.setTrackEffects(t.id, [{ id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 }]),
    );
    expect(() => workspace.suspendAutomation({ deviceId: effectDeviceId(track.id, "lp"), parameterId: "enabled" })).toThrow("is a switch");
    expect(() => workspace.suspendAutomation({ deviceId: "ghost::mixer", parameterId: "volume" })).toThrow(
      'needs an existing device; "ghost::mixer" does not exist',
    );
    expect(() => workspace.suspendAutomation({ deviceId: mixer, parameterId: "send:nope" })).toThrow("has no parameter");
    expect(() => workspace.suspendAutomation({ deviceId: mixer } as never)).toThrow("needs a deviceId and a parameterId");
    const gesture = recordGesture(workspace, project, { deviceId: mixer, parameterId: "pan" });
    expect(() => gesture.set(2)).toThrow(RangeError);
    gesture.discard();
  });

  test("a suspended lane steps aside and plays again on resume; resuming twice is harmless, and two suspensions hold until both resume", async () => {
    const { project, workspace, mixer, track, context } = await start(() => undefined);
    await context.resume();
    project.setParameterAutomation(mixer, "pan", lane([[0, -1, "hold"]]));
    await workspace.flush();
    // The live AudioParam settles within a few render quanta; polling keeps the test steady on a loaded machine.
    const settles = (value: number) => expect.poll(() => livePan(workspace, track.id), { timeout: 5000, interval: 50 }).toBeCloseTo(value, 2);
    await settles(-1);
    const target = { deviceId: mixer, parameterId: "pan" };
    const resume = workspace.suspendAutomation(target);
    const second = workspace.suspendAutomation(target);
    project.setTrackPan(track.id, 0.5);
    await workspace.flush();
    await settles(0.5);
    resume();
    resume();
    await workspace.flush();
    project.setTrackPan(track.id, 0.25);
    await workspace.flush();
    await settles(0.25); // the second suspension still holds the lane off
    second();
    await settles(-1);
    // The lane stayed in the song throughout.
    expect(project.tracks[0].parameterAutomation).toHaveLength(1);
  });

  test("suspending the volume curve takes it off the track, and the curve plays again on resume", async () => {
    const { project, workspace, mixer, track, context } = await start(() => undefined);
    await context.resume();
    // The live volume curve is what `automationBinding` of the track's runtime holds; direct fader writes are heard only while it is absent.
    const curve = () => (workspace as unknown as { tracks: Map<string, { automationBinding?: unknown }> }).tracks.get(track.id)!.automationBinding;
    project.setVolumeAutomation(track.id, [
      { time: 0, value: 0, shape: "linear" },
      { time: 2, value: 1, shape: "hold" },
    ]);
    await workspace.flush();
    expect(curve()).toBeDefined();
    const resume = workspace.suspendAutomation({ deviceId: mixer, parameterId: "volume" });
    expect(curve()).toBeUndefined();
    project.setTrackVolume(track.id, 0.4);
    await workspace.flush();
    expect(curve()).toBeUndefined();
    resume();
    expect(curve()).toBeDefined();
    expect(project.tracks[0].volumeAutomation).toHaveLength(2);
  });
});

describe("agents and every lane target", () => {
  const call = async (workspace: Workspace, name: string, args: unknown): Promise<McpToolResult> =>
    mcpTools(workspace)
      .find((tool) => tool.name === name)!
      .call(args);

  test("read_project lists the lanes of every target, read_automation returns rows setParameterAutomation takes", async () => {
    const { project, workspace, mixer, bus, track } = await start((p, t, b) => {
      p.setTrackEffects(t.id, [{ id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 }]);
      p.setTrackRouting(t.id, { outputBusId: null, sends: [{ busId: b.id, gain: 0.5 }] });
    });
    const filter = effectDeviceId(track.id, "lp");
    project.setParameterAutomation(
      filter,
      "frequency",
      lane([
        [0, 200],
        [1, 4000, "hold"],
      ]),
    );
    project.setParameterAutomation(
      mixer,
      "pan",
      lane([
        [0, -1],
        [2, 1, "hold"],
      ]),
    );
    project.setParameterAutomation(mixer, `send:${bus.id}`, lane([[0, 0, "hold"]]));
    const listed = decode((await call(workspace, "read_project", {})).content) as {
      parameterAutomation: Array<{ deviceId: string; parameterId: string }>;
    };
    expect(listed.parameterAutomation.map((item) => `${item.deviceId} ${item.parameterId}`)).toEqual([
      `${filter} frequency`,
      `${mixer} pan`,
      `${mixer} send:${bus.id}`,
    ]);
    const rows = decode((await call(workspace, "read_automation", { deviceId: mixer, parameterId: "pan" })).content) as {
      total: number;
      points: Array<Record<string, unknown>>;
    };
    expect(rows).toMatchObject({ total: 2 });
    expect(rows.points[0]).toEqual({ atBeat: 0, atSeconds: 0, value: -1, shape: "linear" });
    expect(decode((await call(workspace, "read_automation", { deviceId: filter, parameterId: "frequency" })).content)).toMatchObject({ total: 2 });
    const edited = rows.points.map((point, index) => (index === 1 ? { ...point, value: 0.5 } : point));
    const applied = await call(workspace, "apply_edits", {
      expectedVersion: project.cells.version.value,
      label: "Pan",
      ops: [{ type: "setParameterAutomation", deviceId: mixer, parameterId: "pan", points: edited }],
    });
    expect(JSON.parse(applied.content).status).toBe("applied");
    expect(project.tracks[0].parameterAutomation.find((item) => item.parameterId === "pan")!.points[1].value).toBe(0.5);
    const refused = await call(workspace, "read_automation", { deviceId: mixer, parameterId: "volume" });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain("use setVolumeAutomation");
    const op = mcpTools(workspace).find((tool) => tool.name === "apply_edits")!;
    expect(op.description).toContain("setParameterAutomation{deviceId, parameterId, points}");
  }, 30_000);

  test("save and reopen keep the lanes of every target and the reopened song renders the same", async () => {
    const { project, workspace, context, mixer, track } = await start((p, t) =>
      p.setTrackEffects(t.id, [{ id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 18_000, q: 0.7 }]),
    );
    project.setParameterAutomation(
      effectDeviceId(track.id, "lp"),
      "frequency",
      lane([
        [0, 18_000],
        [3, 300, "hold"],
      ]),
    );
    project.setParameterAutomation(
      mixer,
      "pan",
      lane([
        [0, -1],
        [3, 1, "hold"],
      ]),
    );
    await workspace.flush();
    const original = await render(workspace);
    const reopened = await openWorkspace(context, await saveWorkspace(workspace));
    cleanups.push(() => reopened.dispose());
    expect(reopened.cells.warnings.value).toEqual([]);
    expect(JSON.stringify(reopened.project.tracks[0].parameterAutomation)).toBe(JSON.stringify(project.tracks[0].parameterAutomation));
    const again = await render(reopened);
    let diff = 0;
    for (let i = 0; i < original[0].length; i++)
      diff = Math.max(diff, Math.abs(original[0][i] - again[0][i]), Math.abs(original[1][i] - again[1][i]));
    expect(diff).toBeLessThanOrEqual(1e-5);
  }, 60_000);
});
