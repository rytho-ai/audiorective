import { ManualTickSource } from "@audiorective/clock";
import { Effect, type EffectOptions } from "@audiorective/effects";
import type { Param, SchedulableParam } from "@audiorective/core";
import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, test } from "vitest";
import {
  Project,
  Workspace,
  defineRackEffect,
  openWorkspace,
  rackDeviceId,
  renderMixRange,
  saveWorkspace,
  type RackEffectDefinition,
  type WorkspaceOptions,
} from "../src";
import { mcpTools, type McpToolResult } from "../src/mcp";

const RATE = 48_000;
const QUANTUM = 128;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A gain stage: `amount` is a SchedulableParam on a GainNode's gain. */
class Scaler extends Effect<{ amount: SchedulableParam }> {
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const gain = new GainNode(ctx);
    super(
      ctx,
      { input: gain, output: gain },
      ({ param }) => ({ params: { amount: param({ default: 0.5, bind: gain.gain, min: 0, max: 4 }) }, cells: {} }),
      opts,
    );
  }
}
/** An effect whose `amount` is a plain Param: it cannot be scheduled. */
class Plain extends Effect<{ amount: Param<number> }> {
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const gain = new GainNode(ctx);
    super(ctx, { input: gain, output: gain }, ({ param }) => ({ params: { amount: param({ default: 0.5 }) }, cells: {} }), opts);
  }
}
const made: Array<Scaler | Plain> = [];
/** Effects built for the page's live context; the offline renders build their own copies. */
let liveBuilt = 0;
const scaler = defineRackEffect({
  id: "test.scaler",
  name: "Scaler",
  parameters: [{ id: "amount", name: "Amount", min: 0, max: 4, default: 0.5 }],
  create: (context) => {
    const effect = new Scaler(context);
    made.push(effect);
    if (!(context instanceof OfflineAudioContext)) liveBuilt++;
    return effect;
  },
});
const plain = defineRackEffect({
  id: "test.plain",
  name: "Plain",
  parameters: [{ id: "amount", name: "Amount", min: 0, max: 4, default: 0.5 }],
  create: (context) => {
    const effect = new Plain(context);
    made.push(effect);
    return effect;
  },
});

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

const SECONDS = 1.5;
async function start(
  setup: (project: Project, track: { id: string }) => void,
  options: WorkspaceOptions & { definition?: RackEffectDefinition | false } = {},
) {
  made.length = 0;
  liveBuilt = 0;
  const { definition = scaler, ...rest } = options;
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("A", "audio");
  project.addAudioClip(track.id, { sampleRate: RATE, channels: [noise(SECONDS, 1), noise(SECONDS, 2)] }, 0);
  setup(project, track);
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, { ...(definition ? { effects: [definition] } : {}), ...rest });
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { project, track, context, workspace, id: rackDeviceId(track.id, "c") };
}
/** The offline render of project time 0.1 to `end` seconds, left channel. */
async function render(workspace: Workspace, end = 1.4) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0.1, endSeconds: end },
    prerollSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels[0];
}
/** Frame i of a render from 0.1 s is project time 0.1 + i / RATE. */
const timeOf = (frame: number) => 0.1 + frame / RATE;
/** The output over the same render with the lane gone and the table at unity: the input itself. */
async function dryOf(project: Project, workspace: Workspace, id: string, end = 1.4) {
  const lane = project.tracks[0].parameterAutomation.find((item) => item.deviceId === id);
  if (lane) project.setParameterAutomation(id, lane.parameterId, []);
  project.setDeviceParameter(id, "amount", 1);
  await workspace.flush();
  const dry = await render(workspace, end);
  project.setDeviceParameter(id, "amount", 0.5);
  if (lane) project.setParameterAutomation(id, lane.parameterId, lane.points);
  await workspace.flush();
  return dry;
}
/** The largest gap between out / dry and the wanted gain, over frames where the input is big enough to divide by. */
function gainError(out: Float32Array, dry: Float32Array, wanted: (time: number) => number, from = 0, to = out.length) {
  let worst = 0;
  for (let i = from; i < to; i++) if (Math.abs(dry[i]) > 0.05) worst = Math.max(worst, Math.abs(out[i] / dry[i] - wanted(timeOf(i))));
  return worst;
}
const lane = (points: Array<[number, number, ("linear" | "hold")?]>) =>
  points.map(([time, value, shape]) => ({ time, value, shape: shape ?? "linear" }));

describe("a parameter lane of a custom rack effect", () => {
  test("a ramp from 0 to 1 changes the level over the render, sample by sample", async () => {
    const { project, workspace, id } = await start((p, t) => p.setTrackEffects(t.id, [scaler.slot({ id: "c" })]));
    project.setParameterAutomation(
      id,
      "amount",
      lane([
        [0, 0],
        [1.4, 1],
      ]),
    );
    await workspace.flush();
    expect(workspace.cells.warnings.value).toEqual([]);
    const out = await render(workspace);
    const dry = await dryOf(project, workspace, id);
    const early = rms(out.subarray(0, Math.round(0.2 * RATE))) / rms(dry.subarray(0, Math.round(0.2 * RATE)));
    const late = rms(out.subarray(out.length - Math.round(0.2 * RATE))) / rms(dry.subarray(dry.length - Math.round(0.2 * RATE)));
    expect(early).toBeLessThan(0.15);
    expect(late).toBeGreaterThan(0.85);
    expect(gainError(out, dry, (time) => time / 1.4)).toBeLessThan(0.01);
  });

  test("a hold lane steps at its point within one render quantum", async () => {
    const { project, workspace, id } = await start((p, t) => p.setTrackEffects(t.id, [scaler.slot({ id: "c" })]));
    project.setParameterAutomation(
      id,
      "amount",
      lane([
        [0, 0.25, "hold"],
        [0.6, 1, "hold"],
      ]),
    );
    await workspace.flush();
    const out = await render(workspace);
    const dry = await dryOf(project, workspace, id);
    const step = out.findIndex((value, i) => Math.abs(dry[i]) > 0.05 && Math.abs(value / dry[i] - 1) < 0.01);
    expect(Math.abs(step - Math.round((0.6 - 0.1) * RATE))).toBeLessThanOrEqual(QUANTUM);
    expect(gainError(out, dry, (time) => (time < 0.6 ? 0.25 : 1), 0, step - QUANTUM)).toBeLessThan(0.01);
    expect(gainError(out, dry, () => 1, step + QUANTUM)).toBeLessThan(0.01);
  });

  test("a lane wins over the table value, and removing it brings the table value back", async () => {
    const { project, workspace, id } = await start((p, t) => p.setTrackEffects(t.id, [scaler.slot({ id: "c", values: { amount: 0.5 } })]));
    const half = rms(await render(workspace));
    project.setParameterAutomation(id, "amount", lane([[0, 1, "hold"]]));
    await workspace.flush();
    const laned = rms(await render(workspace));
    expect(laned / half).toBeCloseTo(2, 2);
    // A table edit while the lane plays does not reach the sound...
    project.setDeviceParameter(id, "amount", 2);
    await workspace.flush();
    expect(rms(await render(workspace)) / laned).toBeCloseTo(1, 3);
    // ...but it is the value that applies once the lane is gone.
    project.setParameterAutomation(id, "amount", []);
    await workspace.flush();
    expect(rms(await render(workspace)) / laned).toBeCloseTo(2, 2);
    expect(liveBuilt).toBe(1);
  });

  test("removing the slot or changing its effect stops the lane and the song keeps no lane", async () => {
    const { project, track, workspace, id } = await start((p, t) => p.setTrackEffects(t.id, [scaler.slot({ id: "c" })]));
    project.setParameterAutomation(id, "amount", lane([[0, 0, "hold"]]));
    await workspace.flush();
    expect(rms(await render(workspace))).toBeLessThan(1e-6);
    project.edit("Remove", () => project.setTrackEffects(track.id, []));
    await workspace.flush();
    expect(project.tracks[0].parameterAutomation).toEqual([]);
    expect(rms(await render(workspace))).toBeGreaterThan(0.05);
    project.undo();
    await workspace.flush();
    expect(project.tracks[0].parameterAutomation).toHaveLength(1);
    expect(rms(await render(workspace))).toBeLessThan(1e-6);
  });

  test("a lane on a plain Param warns once and leaves the table value", async () => {
    const { project, workspace, id } = await start((p, t) => p.setTrackEffects(t.id, [plain.slot({ id: "c" })]), { definition: plain });
    project.setParameterAutomation(id, "amount", lane([[0, 2, "hold"]]));
    await workspace.flush();
    const message =
      'Track "A" insert "c": effect "test.plain" has no schedulable parameter "amount" (it is not bound to an AudioParam); its automation lane is not played.';
    expect(workspace.cells.warnings.value).toEqual([message]);
    expect(made[0].params.amount.value).toBe(0.5);
    project.setDeviceParameter(id, "amount", 1.5);
    await workspace.flush();
    expect(made[0].params.amount.value).toBe(1.5);
    expect(workspace.cells.warnings.value).toEqual([message]);
    expect(project.tracks[0].parameterAutomation).toHaveLength(1);
  });

  test("a lane on a parameter the effect does not expose warns and is not played", async () => {
    const odd = defineRackEffect({
      id: "test.odd",
      name: "Odd",
      parameters: [
        { id: "amount", name: "Amount", min: 0, max: 4, default: 0.5 },
        { id: "ghost", name: "Ghost", min: 0, max: 1, default: 0 },
      ],
      create: (context) => new Scaler(context),
    });
    const { project, workspace, id } = await start((p, t) => p.setTrackEffects(t.id, [odd.slot({ id: "c" })]), { definition: odd });
    project.setParameterAutomation(id, "ghost", lane([[0, 1, "hold"]]));
    await workspace.flush();
    expect(workspace.cells.warnings.value).toEqual([
      'Track "A" insert "c": effect "test.odd" has no numeric parameter "ghost"; the song\'s value is ignored.',
      'Track "A" insert "c": effect "test.odd" has no parameter "ghost" to automate; its automation lane is not played.',
    ]);
  });

  test("a lane on a slot that passes dry is kept and ignored", async () => {
    const { project, workspace, id } = await start((p, t) => p.setTrackEffects(t.id, [scaler.slot({ id: "c" })]), { definition: false });
    project.setParameterAutomation(id, "amount", lane([[0, 0, "hold"]]));
    await workspace.flush();
    expect(workspace.cells.warnings.value).toEqual(['Track "A" insert "c": effect "test.scaler" has no definition in this Workspace.']);
    expect(project.tracks[0].parameterAutomation).toHaveLength(1);
    project.setParameterAutomation(id, "amount", []);
    await workspace.flush();
    expect(workspace.cells.warnings.value).toHaveLength(1);
  });

  test("save and reopen keep the lanes and the reopened song renders the same", async () => {
    const { project, workspace, context, id } = await start((p, t) => p.setTrackEffects(t.id, [scaler.slot({ id: "c" })]));
    project.setParameterAutomation(
      id,
      "amount",
      lane([
        [0, 0],
        [1.4, 1],
      ]),
    );
    await workspace.flush();
    const original = await render(workspace);
    const bytes = await saveWorkspace(workspace);
    const reopened = await openWorkspace(context, bytes, { effects: [scaler] });
    cleanups.push(() => reopened.dispose());
    expect(reopened.cells.warnings.value).toEqual([]);
    expect(JSON.stringify(reopened.project.tracks[0].parameterAutomation)).toBe(JSON.stringify(project.tracks[0].parameterAutomation));
    const again = await render(reopened);
    let diff = 0;
    for (let i = 0; i < original.length; i++) diff = Math.max(diff, Math.abs(original[i] - again[i]));
    expect(diff).toBeLessThanOrEqual(1e-6);
    // The lane is what plays: the reopened song is quiet at its start and loud at its end, unlike the table value alone.
    const span = Math.round(0.2 * RATE);
    expect(rms(again.subarray(again.length - span)) / rms(again.subarray(0, span))).toBeGreaterThan(4);
  });
});

describe("agents and parameter lanes", () => {
  const call = async (workspace: Workspace, name: string, args: unknown): Promise<McpToolResult> =>
    mcpTools(workspace)
      .find((tool) => tool.name === name)!
      .call(args);

  test("read_project lists a lane, a long one by count and ends; read_automation returns rows setParameterAutomation takes", async () => {
    const { project, workspace, id, track } = await start((p, t) => p.setTrackEffects(t.id, [scaler.slot({ id: "c" })]));
    project.setParameterAutomation(
      id,
      "amount",
      lane([
        [0, 0],
        [1, 2],
        [2.5, 1, "hold"],
      ]),
    );
    const read = (await call(workspace, "read_project", {})).content;
    expect(read).toContain("parameterAutomation");
    const listed = decode(read) as { parameterAutomation: Array<{ trackId: string; deviceId: string; parameterId: string; points: unknown[] }> };
    expect(listed.parameterAutomation).toHaveLength(1);
    expect(listed.parameterAutomation[0]).toMatchObject({ trackId: track.id, deviceId: id, parameterId: "amount" });
    expect(listed.parameterAutomation[0].points).toHaveLength(3);

    const rows = decode((await call(workspace, "read_automation", { deviceId: id, parameterId: "amount" })).content) as {
      total: number;
      count: number;
      points: Array<Record<string, unknown>>;
    };
    expect(rows).toMatchObject({ total: 3, count: 3 });
    expect(rows.points[1]).toEqual({ atBeat: 2, atSeconds: 1, value: 2, shape: "linear" });
    const part = decode(
      (await call(workspace, "read_automation", { deviceId: id, parameterId: "amount", range: { startSeconds: 0.5, endSeconds: 2 } })).content,
    );
    expect(part).toMatchObject({ total: 3, count: 1 });

    // The rows go back unchanged: nothing changes, and a changed value is applied.
    const send = (points: unknown[]) =>
      call(workspace, "apply_edits", {
        expectedVersion: project.cells.version.value,
        label: "Lane",
        ops: [{ type: "setParameterAutomation", deviceId: id, parameterId: "amount", points }],
      });
    expect(JSON.parse((await send(rows.points)).content).status).toBe("noop");
    const edited = rows.points.map((point, index) => (index === 1 ? { ...point, value: 3 } : point));
    expect(JSON.parse((await send(edited)).content).status).toBe("applied");
    expect(project.tracks[0].parameterAutomation[0].points[1].value).toBe(3);

    const none = await call(workspace, "read_automation", { deviceId: id, parameterId: "amount", range: { startSeconds: 9, endSeconds: 10 } });
    expect(decode(none.content)).toMatchObject({ total: 3, count: 0 });
    project.setParameterAutomation(
      id,
      "amount",
      Array.from({ length: 40 }, (_, i) => ({ time: i / 4, value: (i % 4) + 0.5, shape: "linear" as const })),
    );
    const long = decode((await call(workspace, "read_project", {})).content) as { parameterAutomation: Array<Record<string, unknown>> };
    expect(long.parameterAutomation[0]).toMatchObject({ deviceId: id, parameterId: "amount", count: 40 });
    expect(long.parameterAutomation[0]).not.toHaveProperty("points");
    project.setParameterAutomation(id, "amount", []);
    const gone = await call(workspace, "read_automation", { deviceId: id, parameterId: "amount" });
    expect(decode(gone.content)).toMatchObject({ total: 0, points: [] });
    expect(gone.content).toContain("does not exist yet");
  });

  test("read_automation and apply_edits refuse a switch, an unknown effect and a half-given lane", async () => {
    const { project, workspace, track } = await start((p, t) =>
      p.setTrackEffects(t.id, [
        { id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 },
        scaler.slot({ id: "c" }),
      ]),
    );
    const id = rackDeviceId(track.id, "lp");
    const builtIn = await call(workspace, "read_automation", { deviceId: id, parameterId: "mode" });
    expect(builtIn.isError).toBe(true);
    expect(builtIn.content).toContain('parameter "mode" is a switch and cannot take an automation lane');
    expect((await call(workspace, "read_automation", { deviceId: "nope:x", parameterId: "amount" })).isError).toBe(true);
    expect((await call(workspace, "read_automation", { deviceId: rackDeviceId(track.id, "c"), parameterId: "ghost" })).isError).toBe(true);
    expect((await call(workspace, "read_automation", { deviceId: rackDeviceId(track.id, "c") })).content).toContain("go together");
    expect((await call(workspace, "read_automation", { trackId: track.id, deviceId: id, parameterId: "frequency" })).isError).toBe(true);
    // A built-in effect's parameter is a lane target like any other: it reads as a lane that does not exist yet.
    expect((await call(workspace, "read_automation", { deviceId: id, parameterId: "frequency" })).content).toContain("does not exist yet");
    const rejected = await call(workspace, "apply_edits", {
      expectedVersion: project.cells.version.value,
      label: "Lane",
      ops: [{ type: "setParameterAutomation", deviceId: id, parameterId: "enabled", points: [] }],
    });
    expect(JSON.parse(rejected.content)).toMatchObject({ status: "rejected", opIndex: 0 });
    expect(rejected.content).toContain("is a switch and cannot take an automation lane");
    const op = mcpTools(workspace).find((tool) => tool.name === "apply_edits")!;
    expect(op.description).toContain("setParameterAutomation{deviceId, parameterId, points}");
  });
});

/** A transport render like the arrangement loop tests: the Workspace is set up, plays, and `during` runs at suspended frames. */
async function play(project: Project, seconds: number, setup: (workspace: Workspace) => void, during?: (workspace: Workspace, time: number) => void) {
  const frames = Math.round(seconds * RATE);
  const context = new OfflineAudioContext(2, frames, RATE);
  const ticks = new ManualTickSource();
  const workspace = await Workspace.create(context as unknown as AudioContext, project, {
    destination: context.destination,
    tickSource: ticks,
    effects: [scaler],
  });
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
  return buffer.getChannelData(0);
}

describe("a lane follows the transport like the volume curve", () => {
  const ramp = lane([
    [1, 0],
    [2, 1, "hold"],
  ]);
  /** A constant 0.5 clip on a track whose level is carried either by the lane or by the volume curve. */
  function constant(carrier: "lane" | "volume") {
    const project = new Project({ bpm: 60 });
    const track = project.addTrack("Bed", "audio");
    project.addAudioClip(track.id, { sampleRate: RATE, channels: [new Float32Array(6 * RATE).fill(0.5), new Float32Array(6 * RATE).fill(0.5)] }, 0);
    if (carrier === "lane") {
      project.setTrackEffects(track.id, [scaler.slot({ id: "c" })]);
      project.setParameterAutomation(rackDeviceId(track.id, "c"), "amount", ramp);
    } else project.setVolumeAutomation(track.id, ramp);
    return project;
  }
  const same = (a: Float32Array, b: Float32Array, from = 0) => {
    let worst = 0;
    for (let i = from; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    return worst;
  };

  test("a seek before playing starts the lane from the sought position", async () => {
    const out = await play(constant("lane"), 2, (workspace) => workspace.seek(1.5));
    expect(out[Math.round(0.05 * RATE)]).toBeCloseTo(0.5 * 0.55, 2);
    expect(out[Math.round(0.45 * RATE)]).toBeCloseTo(0.5 * 0.95, 2);
    expect(same(out, await play(constant("volume"), 2, (workspace) => workspace.seek(1.5)))).toBeLessThan(2e-3);
  }, 30_000);

  test("a seek while playing restarts the lane there", async () => {
    const jump = (workspace: Workspace, time: number) => {
      if (time > 0.5 && workspace.position > 2.2) workspace.seek(1);
    };
    const out = await play(constant("lane"), 3.5, () => undefined, jump);
    const reference = await play(constant("volume"), 3.5, () => undefined, jump);
    // The lane ramps again after the jump back to 1 s, so late in the render it is low rather than held at 1.
    expect(Math.min(...out.subarray(Math.round(2.4 * RATE)))).toBeLessThan(0.2);
    expect(same(out, reference)).toBeLessThan(2e-3);
  }, 30_000);

  test("the arrangement loop restarts the lane at each wrap", async () => {
    const setup = (workspace: Workspace) => {
      workspace.loop.setRegion({ startBeat: 1, endBeat: 2 });
      workspace.loop.setEnabled(true);
    };
    const out = await play(constant("lane"), 5, setup);
    for (const second of [1.5, 2.5, 3.5]) expect(out[Math.round(second * RATE)]).toBeCloseTo(0.5 * 0.5, 1);
    expect(Math.abs(out[Math.round(3.01 * RATE)])).toBeLessThan(0.05);
    expect(same(out, await play(constant("volume"), 5, setup))).toBeLessThan(2e-3);
  }, 30_000);

  test("editing the lane while playing in a loop re-anchors it", async () => {
    const project = constant("lane");
    const id = rackDeviceId(project.tracks[0].id, "c");
    let edited = false;
    const out = await play(
      project,
      4,
      (workspace) => {
        workspace.loop.setRegion({ startBeat: 1, endBeat: 2 });
        workspace.loop.setEnabled(true);
      },
      (_workspace, time) => {
        if (!edited && time > 1.2) {
          edited = true;
          project.setParameterAutomation(id, "amount", lane([[1, 1, "hold"]]));
        }
      },
    );
    expect(out[Math.round(3.5 * RATE)]).toBeCloseTo(0.5, 2);
  }, 30_000);
});
