/**
 * `includeMaster: false` on `renderMixRange` and `renderStems` returns the sum before the master stage, so a bounce is the track's own output
 * and a clip made from it plays at the source's level through the master.
 */
import { afterEach, expect, test } from "vitest";
import { Project, Workspace, renderMixRange, renderStems } from "../src";

const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const noise = (seconds: number, seed: number) => {
  let state = seed;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 2 ** 32 - 0.5) * 0.8;
  });
};

async function open(project: Project) {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  expect(workspace.cells.warnings.value).toEqual([]);
  return workspace;
}

/** A track through a delay bus with a send, a volume and a pan, at master volume `master`. */
function song(master: number) {
  const project = new Project({ bpm: 120 });
  const lead = project.addTrack("Lead", "audio", { volume: 0.8, pan: -0.2 });
  const echo = project.addTrack("Echo", "bus", { busRole: "effect", volume: 0.9 });
  project.addAudioClip(lead.id, { sampleRate: RATE, channels: [noise(0.5, 3), noise(0.5, 4)] }, 0);
  project.setTrackEffects(echo.id, [{ id: "d", type: "delay", enabled: true, wet: 1, delayTime: 0.1, feedback: 0.4 }]);
  project.setTrackRouting(lead.id, { outputBusId: null, sends: [{ busId: echo.id, gain: 0.6 }] });
  project.setMasterVolume(master);
  return { project, lead };
}

async function mix(workspace: Workspace, options: { includeMaster?: boolean; trackIds?: string[] } = {}) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0, endSeconds: 1 },
    prerollSeconds: 0,
    ...options,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result;
}

const peak = (channels: readonly Float32Array[]) => Math.max(...channels.map((c) => c.reduce((m, x) => Math.max(m, Math.abs(x)), 0)));
const maxDiff = (a: readonly Float32Array[], b: readonly Float32Array[], scale = 1) =>
  Math.max(...a.map((channel, i) => channel.reduce((m, x, n) => Math.max(m, Math.abs(x - b[i]![n]! * scale)), 0)));

test("renderMixRange without the master equals the render of a project with master volume 1; the default render is attenuated by it", async () => {
  const half = await open(song(0.5).project);
  const unity = await open(song(1).project);
  const through = await mix(half);
  const before = await mix(half, { includeMaster: false });
  const reference = await mix(unity);
  expect(peak(reference.audio.channels)).toBeGreaterThan(0.05);
  expect(maxDiff(before.audio.channels, reference.audio.channels)).toBeLessThan(1e-6);
  expect(maxDiff(through.audio.channels, reference.audio.channels, 0.5)).toBeLessThan(1e-6);
  expect(before.peakDbFS).toBeCloseTo(reference.peakDbFS!, 6);
  expect(through.peakDbFS!).toBeCloseTo(reference.peakDbFS! - 6.0206, 3);
  expect(half.project.masterVolume).toBe(0.5);
});

test("a bounce rendered without the master and placed as an audio clip plays at the level of its source", async () => {
  const { project, lead } = song(0.5);
  const source = await open(project);
  const sourceLevel = await mix(source, { trackIds: [lead.id] });
  const bounce = await mix(source, { trackIds: [lead.id], includeMaster: false });
  const player = new Project({ bpm: 120 });
  const track = player.addTrack("Bounce", "audio");
  player.addAudioClip(track.id, bounce.audio, 0);
  player.setMasterVolume(0.5);
  const playback = await mix(await open(player));
  expect(peak(playback.audio.channels)).toBeGreaterThan(0.05);
  expect(playback.peakDbFS!).toBeCloseTo(sourceLevel.peakDbFS!, 1);
  expect(maxDiff(playback.audio.channels, sourceLevel.audio.channels)).toBeLessThan(5e-3);
});

test("renderStems without the master returns each stem and the mix before the master volume", async () => {
  const half = await open(song(0.5).project);
  const unity = await open(song(1).project);
  const options = { range: { startSeconds: 0, endSeconds: 0.5 }, tailSeconds: 0.2 } as const;
  const through = await renderStems(half, options);
  const before = await renderStems(half, { ...options, includeMaster: false });
  const reference = await renderStems(unity, options);
  if (through.status !== "rendered" || before.status !== "rendered" || reference.status !== "rendered") throw new Error("not rendered");
  expect(peak(reference.stems[0]!.audio.channels)).toBeGreaterThan(0.05);
  expect(maxDiff(before.stems[0]!.audio.channels, reference.stems[0]!.audio.channels)).toBeLessThan(1e-6);
  expect(maxDiff(before.mix!.channels, reference.mix!.channels)).toBeLessThan(1e-6);
  expect(maxDiff(through.stems[0]!.audio.channels, reference.stems[0]!.audio.channels, 0.5)).toBeLessThan(1e-6);
  expect(maxDiff(through.mix!.channels, reference.mix!.channels, 0.5)).toBeLessThan(1e-6);
});
