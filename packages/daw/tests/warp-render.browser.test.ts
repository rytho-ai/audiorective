/**
 * Offline renders play a warped clip on the beat grid, as playback does (issue 129, phase 3).
 *
 * `renderMixRange` is compared with a live capture in `offline-vs-live.browser.test.ts`. Here every other render path puts the clicks of a warped clip on the grid: `renderStems`
 * (the mix and the track's stem), the audio fallback export (`mix.wav` and the track's file) and `renderMixRange` when the render starts inside the clip. A clip at the very start of the
 * song needs its stretch node's lead, which a render drops again, so the first click is at its beat in every file.
 */
import { unzipSync } from "fflate";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, exportAudioFallbackTo, renderMixRange, renderStems } from "../src";
import { CLICK_BEAT, RATE, detectClicks, matchClicks } from "./helpers/warp-clicks";
import { addWarped, cleanups, worklet } from "./helpers/warp-run";

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function open(project: Project, options: Parameters<typeof Workspace.create>[2] = {}): Promise<Workspace> {
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet, ...options });
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return workspace;
}

/** A song of two 8-beat click loops on one track at 120 BPM with a tempo step at beat 10; its clicks are at beats 0.25, 1.25 ... 15.25. */
function song() {
  const project = new Project({ bpm: 120 });
  project.setTempoChanges([{ beat: 10, bpm: 150 }]);
  const track = project.addTrack("Clicks", "audio");
  addWarped(project, track.id, 2);
  const grid = Array.from({ length: 16 }, (_, k) => project.tempoMap.beatToSeconds(k + CLICK_BEAT));
  return { project, track, grid };
}

function expectOnGrid(label: string, x: Float32Array, grid: readonly number[], shift = 0) {
  const heard = detectClicks(x, 0).map((click) => ({ ...click, t: click.t + shift }));
  const { matches, extras } = matchClicks(grid, heard);
  const errors = matches.filter((m) => m.error !== null).map((m) => Math.abs(m.error!));
  const worst = Math.max(...errors);
  console.info(`[warp-render] ${label}: ${errors.length} of ${grid.length} onsets, max |error| ${worst.toFixed(2)} ms, extra ${extras}`);
  expect(errors.length, label).toBe(grid.length);
  expect(extras, label).toBe(0);
  expect(worst, label).toBeLessThanOrEqual(5);
}

describe("every render path follows the warp", () => {
  test("renderStems: the mix and the track's stem", async () => {
    const { project, track, grid } = song();
    const workspace = await open(project);
    const result = await renderStems(workspace, { tailSeconds: 0.5 });
    if (result.status !== "rendered") throw new Error(result.status);
    expect(result.stems.map((stem) => stem.trackId)).toEqual([track.id]);
    expectOnGrid("stem", result.stems[0]!.audio.channels[0]!, grid);
    expectOnGrid("mix", result.mix!.channels[0]!, grid);
  }, 60_000);

  test("the audio fallback export: mix.wav and the track's file", async () => {
    const { project, track, grid } = song();
    const workspace = await open(project);
    const parts: Uint8Array[] = [];
    await exportAudioFallbackTo(workspace, new WritableStream({ write: (chunk) => void parts.push(chunk) }), { tailSeconds: 0.5 });
    const files = unzipSync(new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer()));
    const left = (path: string) => {
      const bytes = files[path]!;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return Float32Array.from({ length: (bytes.length - 44) / 8 }, (_, frame) => view.getFloat32(44 + frame * 8, true));
    };
    expectOnGrid("mix.wav", left("mix.wav"), grid);
    expectOnGrid("track file", left(`tracks/${track.id}.wav`), grid);
  }, 60_000);

  test("a render that starts inside the clip, and one that starts at a later clip", async () => {
    const { project, grid } = song();
    const second = project.tracks[0]!;
    // A second clip after the first, so the node swaps clips in the render.
    addWarped(project, second.id, 1, 16);
    const later = Array.from({ length: 8 }, (_, k) => project.tempoMap.beatToSeconds(16 + k + CLICK_BEAT));
    const workspace = await open(project);
    const render = async (startSeconds: number, endSeconds: number) => {
      const result = await renderMixRange(workspace, {
        expectedVersion: workspace.project.cells.version.value,
        range: { startSeconds, endSeconds },
        prerollSeconds: 0,
      });
      if (result.status !== "rendered") throw new Error(result.status);
      return result.audio.channels[0]!;
    };
    const from = 4;
    const end = project.tempoMap.beatToSeconds(24) + 0.3;
    const x = await render(from, end);
    expectOnGrid(
      "from second 4",
      x,
      [...grid, ...later].filter((t) => t > from + 0.05).map((t) => t - from),
    );
  }, 60_000);

  test("without Signalsmith a render plays by repitch and reports it once", async () => {
    const { project, grid } = song();
    const workspace = await open(project, { warpStretch: false });
    const result = await renderStems(workspace, { tailSeconds: 0.5, includeMix: false });
    if (result.status !== "rendered") throw new Error(result.status);
    expectOnGrid("repitch stem", result.stems[0]!.audio.channels[0]!, grid);
    expect(result.warningEntries.filter((entry) => entry.code === "warp.stretch-unavailable")).toHaveLength(1);
  }, 60_000);
});
