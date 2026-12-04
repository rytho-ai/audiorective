/** Offline renders carry the BS.1770 loudness measurement of the audio they return: the mix of `renderMixRange`, and each stem and the mix of `renderStems`. */
import { afterEach, expect, test } from "vitest";
import { measureLoudness } from "@audiorective/analysis/loudness";
import { Project, Workspace, renderMixRange, renderStems } from "../src";

const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const tone = (seconds: number, amplitude: number) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amplitude * Math.sin((2 * Math.PI * 997 * i) / RATE));

async function open(project: Project) {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return workspace;
}

function song() {
  const project = new Project({ bpm: 120 });
  const loud = project.addTrack("Loud", "audio");
  const quiet = project.addTrack("Quiet", "audio");
  project.addAudioClip(loud.id, { sampleRate: RATE, channels: [tone(2, 0.5), tone(2, 0.5)] }, 0);
  project.addAudioClip(quiet.id, { sampleRate: RATE, channels: [tone(2, 0.05), tone(2, 0.05)] }, 0);
  project.setMasterVolume(1);
  return { project, loud, quiet };
}

test("renderMixRange returns the loudness of its audio, matching the older fields", async () => {
  const workspace = await open(song().project);
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0, endSeconds: 2 },
    prerollSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  expect(result.loudness).toEqual(measureLoudness(result.audio));
  expect(result.loudness.integratedLUFS).not.toBeNull();
  expect(result.loudness.truePeakDbTP!).toBeGreaterThanOrEqual(result.loudness.samplePeakDbFS!);
  expect(result.loudnessLUFS).toBe(result.loudness.integratedLUFS);
  expect(result.peakDbFS).toBe(result.loudness.samplePeakDbFS);
});

test("renderStems returns the loudness of each stem and of the mix", async () => {
  const { project, loud, quiet } = song();
  const workspace = await open(project);
  const result = await renderStems(workspace, { range: { startSeconds: 0, endSeconds: 2 }, tailSeconds: 0 });
  if (result.status !== "rendered") throw new Error(result.status);
  const byId = new Map(result.stems.map((stem) => [stem.trackId, stem]));
  for (const stem of result.stems) expect(stem.loudness).toEqual(measureLoudness(stem.audio));
  expect(byId.get(loud.id)!.loudness.integratedLUFS! - byId.get(quiet.id)!.loudness.integratedLUFS!).toBeCloseTo(20, 0);
  expect(result.mixLoudness).toEqual(measureLoudness(result.mix!));
  const withoutMix = await renderStems(workspace, { range: { startSeconds: 0, endSeconds: 2 }, tailSeconds: 0, includeMix: false });
  if (withoutMix.status !== "rendered") throw new Error(withoutMix.status);
  expect(withoutMix.mixLoudness).toBeUndefined();
});
