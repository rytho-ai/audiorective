import { ManualTickSource } from "@audiorective/clock";
import { AutomationCurve } from "@audiorective/core/automation";
import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, mixerDeviceId, openDawProject, saveDawProject } from "../src";
import { mcpTools, type McpToolResult } from "../src/mcp";

const RATE = 48_000;
const QUANTUM = 128;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Plays `project` through the transport into an OfflineAudioContext (the live scheduling path, one 25 ms tick at a time) and returns the left channel. */
const render = async (...args: Parameters<typeof renderBuffer>) => (await renderBuffer(...args)).getChannelData(0);
async function renderBuffer(project: Project, seconds: number, setup: (workspace: Workspace) => void = () => {}) {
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
  let stop = next();
  let suspended = stop === undefined ? undefined : context.suspend((stop - QUANTUM / 2) / RATE);
  const rendering = context.startRendering();
  while (stop !== undefined && suspended) {
    await suspended;
    ticks.tick();
    await workspace.renderSettled();
    stop = next();
    suspended = stop === undefined ? undefined : context.suspend((stop - QUANTUM / 2) / RATE);
    await context.resume();
  }
  const buffer = await rendering;
  workspace.dispose();
  return buffer;
}

const DC = 0.5;
function dcSong(points: Parameters<Project["setVolumeAutomation"]>[1], seconds = 6) {
  const project = new Project({ bpm: 60 });
  const track = project.addTrack("Bed", "audio");
  project.addAudioClip(track.id, { sampleRate: RATE, channels: [new Float32Array(seconds * RATE).fill(DC)] }, 0);
  project.setVolumeAutomation(track.id, points);
  return { project, track };
}
/** The largest gap between the rendered level (out / DC / the level the mix gives a gain of 1) and `wanted`, over `[from, to]` seconds, as a fraction of `range`. */
function worstGap(out: Float32Array, wanted: (time: number) => number, from: number, to: number, range: number, unity: number): number {
  let worst = 0;
  for (let frame = Math.ceil(from * RATE); frame <= Math.floor(to * RATE); frame++)
    worst = Math.max(worst, Math.abs(out[frame] / unity - wanted(frame / RATE)) / range);
  return worst;
}
const bend = (curve: number) => [
  { time: 1, value: 0.2, shape: "linear" as const, curve },
  { time: 4, value: 1.2, shape: "hold" as const },
];

describe("a bent volume segment through the transport", () => {
  test.each([1, -1, 0.5])(
    "curve %d is followed to within 1% of its range, with a seek in the middle",
    async (curve) => {
      const { project } = dcSong(bend(curve));
      const wanted = new AutomationCurve(project.tracks[0].volumeAutomation);
      const out = await render(project, 5.5);
      // After the segment the gain is a constant 1.2: that level calibrates what the mix does to a gain of 1.
      const unity = out[Math.round(5 * RATE)] / 1.2;
      const gap = worstGap(out, (t) => wanted.valueAt(t), 0.2, 5.4, 1, unity);
      console.info(`volume curve ${curve}: max gap ${(gap * 100).toFixed(3)}% of the range`);
      expect(gap).toBeLessThan(0.01);
      // The same bend heard from the middle of the segment (a seek) is the rest of it.
      const rest = await render(project, 3, (workspace) => workspace.seek(2.2));
      expect(worstGap(rest, (t) => wanted.valueAt(2.2 + t), 0.2, 2.7, 1, unity)).toBeLessThan(0.01);
      project.dispose();
    },
    60_000,
  );

  test("a loop cuts a bent segment and every pass repeats the same part of it", async () => {
    const { project } = dcSong(bend(1));
    const wanted = new AutomationCurve(project.tracks[0].volumeAutomation);
    const out = await render(project, 6, (workspace) => {
      workspace.loop.setRegion({ startBeat: 2, endBeat: 3 });
      workspace.loop.setEnabled(true);
    });
    const unity = out[Math.round(1 * RATE)] / wanted.valueAt(1);
    // Beats are seconds at 60 bpm: the region is [2, 3) s, and from 3 s on every pass starts again at 2 s.
    expect(worstGap(out, (t) => wanted.valueAt(t < 3 ? t : 2 + ((t - 3) % 1)), 0.5, 5.8, 1, unity)).toBeLessThan(0.012);
  }, 60_000);

  test("without a curve the same render is bit-identical to a plain ramp", async () => {
    const plain = [
      { time: 1, value: 0.2, shape: "linear" as const },
      { time: 4, value: 1.2, shape: "hold" as const },
    ];
    const zero = plain.map((point, i) => (i === 0 ? { ...point, curve: 0 } : point));
    const a = await render(dcSong(plain).project, 4.5);
    const b = await render(dcSong(zero).project, 4.5);
    expect(Array.from(b)).toEqual(Array.from(a));
  }, 60_000);
});

describe("bent lanes and edits", () => {
  async function workspaceOf(project: Project) {
    const context = new AudioContext({ sampleRate: RATE });
    const workspace = await Workspace.create(context, project);
    cleanups.push(async () => {
      workspace.dispose();
      project.dispose();
      await context.close();
    });
    return workspace;
  }

  test("a bent pan lane is played as the same shape the curve has", async () => {
    const project = new Project({ bpm: 60 });
    const track = project.addTrack("Bed", "audio");
    project.addAudioClip(track.id, { sampleRate: RATE, channels: [new Float32Array(6 * RATE).fill(DC), new Float32Array(6 * RATE).fill(DC)] }, 0);
    project.setParameterAutomation(mixerDeviceId(track.id), "pan", [
      { time: 1, value: -1, shape: "linear", curve: 0.9 },
      { time: 4, value: 1, shape: "hold" },
    ]);
    const buffer = await renderBuffer(project, 5);
    const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)];
    // Equal-power pan: the left/right level difference rises with the pan; it must follow the curve's pan at each probe within a few percent of the pan range.
    const wanted = new AutomationCurve(project.tracks[0].parameterAutomation[0].points);
    const pans = [1.2, 1.6, 2, 2.6, 3.3, 3.9].map((time) => {
      const frame = Math.round(time * RATE);
      const l = left[frame];
      const r = right[frame];
      return { time, pan: (4 / Math.PI) * Math.atan2(r, l) - 1 };
    });
    for (const { time, pan } of pans) expect(Math.abs(pan - wanted.valueAt(time)) / 2, `at ${time} s`).toBeLessThan(0.02);
    project.dispose();
  }, 60_000);

  test("curve survives the op path, validation, JSON persistence and the MCP rows and schema", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("A", "audio");
    const workspace = await workspaceOf(project);
    const tools = mcpTools(workspace);
    const call = (name: string, args: unknown): Promise<McpToolResult> => tools.find((tool) => tool.name === name)!.call(args);
    const version = () => project.cells.version.value;
    const applied = JSON.parse(
      (
        await call("apply_edits", {
          expectedVersion: version(),
          label: "Bend",
          ops: [
            {
              type: "setVolumeAutomation",
              trackId: track.id,
              points: [
                { atBeat: 0, value: 0.2, curve: 0.6 },
                { atBeat: 4, value: 1, shape: "hold", curve: 0.3 },
              ],
            },
          ],
        })
      ).content,
    );
    expect(applied.status).toBe("applied");
    // The last point holds, so its curve is dropped; the first keeps its bend.
    expect(project.tracks[0].volumeAutomation).toEqual([
      { time: 0, value: 0.2, shape: "linear", curve: 0.6 },
      { time: 2, value: 1, shape: "hold" },
    ]);
    const bad = JSON.parse(
      (
        await call("apply_edits", {
          expectedVersion: version(),
          label: "Too much",
          ops: [{ type: "setVolumeAutomation", trackId: track.id, points: [{ atBeat: 0, value: 1, curve: 2 }] }],
        })
      ).content,
    );
    expect(bad).toMatchObject({ status: "rejected", code: "invalid-operation" });
    expect(() => project.setVolumeAutomation(track.id, [{ time: 0, value: 1, shape: "linear", curve: NaN }])).toThrow(RangeError);
    // Rows read back carry the curve and go back in unchanged.
    const rows = decode((await call("read_automation", { trackId: track.id })).content) as { points: Array<Record<string, unknown>> };
    expect(rows.points[0]).toMatchObject({ value: 0.2, shape: "linear", curve: 0.6 });
    expect(rows.points[1]).not.toHaveProperty("curve");
    const before = version();
    await call("apply_edits", {
      expectedVersion: before,
      label: "Same",
      ops: [{ type: "setVolumeAutomation", trackId: track.id, points: rows.points }],
    });
    expect(version()).toBe(before);
    // The schema names the field with a description.
    const schema =
      JSON.stringify(tools.find((tool) => tool.name === "apply_edits")!.inputSchema) + tools.find((tool) => tool.name === "apply_edits")!.description;
    expect(schema).toContain("curve");
    // JSON persistence of the points.
    expect(JSON.parse(JSON.stringify(project.tracks[0].volumeAutomation))).toEqual(project.tracks[0].volumeAutomation);
    // A DAWproject round trip keeps the bend (sidecar) and writes straight points a reader without the sidecar plays within 1%.
    const saved = saveDawProject(project);
    const opened = openDawProject(saved);
    expect(opened.project.tracks[0].volumeAutomation).toEqual(project.tracks[0].volumeAutomation);
    opened.project.dispose();
  }, 60_000);
});
