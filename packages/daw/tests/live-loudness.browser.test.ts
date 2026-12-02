/** `workspace.cells.levels.value.loudness`: the master's live BS.1770 loudness agrees with the offline render of the same song. */
import { afterEach, expect, test } from "vitest";
import { Project, Workspace, renderMixRange } from "../src";

const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const tone = (seconds: number, amplitude: number) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amplitude * Math.sin((2 * Math.PI * 997 * i) / RATE));

async function until(check: () => boolean, label: string, timeout = 10_000) {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > timeout) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function setup() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Tone", "audio");
  project.addAudioClip(track.id, { sampleRate: RATE, channels: [tone(8, 0.1), tone(8, 0.1)] }, 0);
  project.setMasterVolume(1);
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, {});
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { workspace };
}

test("live master loudness matches the offline render within 0.1 LU, and resets on a fresh play", async () => {
  const { workspace } = await setup();
  const reference = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0, endSeconds: 6 },
    prerollSeconds: 0,
  });
  if (reference.status !== "rendered") throw new Error(reference.status);
  const expected = reference.loudness;
  expect(workspace.cells.levels.value.loudness).toEqual({ momentaryLUFS: null, shortTermLUFS: null, integratedLUFS: null, truePeakDbTP: null });

  await workspace.play();
  await until(() => workspace.cells.levels.value.loudness.shortTermLUFS !== null, "the short-term window to fill");
  const { momentaryLUFS, shortTermLUFS, integratedLUFS, truePeakDbTP } = workspace.cells.levels.value.loudness;
  console.info(
    `workspace live vs render: integrated ${integratedLUFS} vs ${expected.integratedLUFS}, momentary ${momentaryLUFS}, short-term ${shortTermLUFS}, ` +
      `true peak ${truePeakDbTP} vs ${expected.truePeakDbTP}`,
  );
  expect(Math.abs(integratedLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
  expect(Math.abs(momentaryLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
  expect(Math.abs(shortTermLUFS! - expected.integratedLUFS!)).toBeLessThan(0.1);
  expect(Math.abs(truePeakDbTP! - expected.truePeakDbTP!)).toBeLessThan(0.1);

  // a pause and resume keeps integrating; the audio after a stop is silent, so momentary falls back to null while the integrated value stays
  workspace.pause();
  await workspace.play();
  expect(workspace.cells.levels.value.loudness.integratedLUFS).not.toBeNull();
  workspace.stop();
  await until(() => workspace.cells.levels.value.loudness.momentaryLUFS === null, "momentary to fall silent");
  expect(workspace.cells.levels.value.loudness.integratedLUFS).not.toBeNull();

  // play() from a stop starts a new measurement
  await workspace.play();
  expect(workspace.cells.levels.value.loudness.integratedLUFS).toBeNull();
  await until(() => workspace.cells.levels.value.loudness.integratedLUFS !== null, "a new integrated value");
  workspace.resetLoudness();
  expect(workspace.cells.levels.value.loudness.integratedLUFS).toBeNull();
}, 60_000);
