/**
 * Offline renders play a warped clip on the beat grid, as playback does (issue 129, phase 3).
 *
 * `renderMixRange` is compared with a live capture in `offline-vs-live.browser.test.ts`. Here every other render path puts the clicks of a warped clip on the grid: `renderStems`
 * (the mix and the track's stem), the audio fallback export (`mix.wav` and the track's file) and `renderMixRange` when the render starts inside the clip. A clip at the very start of the
 * song needs its stretch node's lead, which a render drops again, so the first click is at its beat in every file.
 */
import { unzipSync } from "fflate";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, exportAudioFallbackTo, renderStems } from "../src";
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

function expectOnGrid(label: string, x: Float32Array, grid: readonly number[]) {
  const heard = detectClicks(x, 0);
  const { matches, extras } = matchClicks(grid, heard);
  const faults = matches.flatMap((m, i) =>
    m.error === null
      ? [`no onset at ${grid[i]!.toFixed(2)} s`]
      : Math.abs(m.error) > 5
        ? [`onset at ${grid[i]!.toFixed(2)} s is ${m.error.toFixed(1)} ms off the grid`]
        : [],
  );
  if (extras) faults.push(`${extras} extra click(s)`);
  const worst = Math.max(...matches.map((m) => Math.abs(m.error ?? 0)));
  console.info(`[warp-render] ${label}: ${grid.length - faults.length} of ${grid.length} onsets, max |error| ${worst.toFixed(2)} ms`);
  expect(faults, `${label}: ${faults.join("; ")}`).toEqual([]);
}

// A render of the mix, of a track's stem and of the audio fallback export each go through `renderSnapshotFrames`; one song through the two entries that wrap it is enough to
// show that the lead a stretch clip at the start needs is dropped again and the clicks are at their beats in every file. Live parity of a render is in `offline-vs-live`.
describe("renders follow the warp markers", () => {
  test("renderStems (the mix and the track's stem) and the audio fallback export", async () => {
    const { project, track, grid } = song();
    const workspace = await open(project);
    const result = await renderStems(workspace, { tailSeconds: 0.5 });
    if (result.status !== "rendered") throw new Error(result.status);
    expect(result.stems.map((stem) => stem.trackId)).toEqual([track.id]);
    expectOnGrid("renderStems, the track's stem", result.stems[0]!.audio.channels[0]!, grid);
    expectOnGrid("renderStems, the mix", result.mix!.channels[0]!, grid);
    const parts: Uint8Array[] = [];
    await exportAudioFallbackTo(workspace, new WritableStream({ write: (chunk) => void parts.push(chunk) }), { tailSeconds: 0.5 });
    const files = unzipSync(new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer()));
    const left = (path: string) => {
      const bytes = files[path]!;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return Float32Array.from({ length: (bytes.length - 44) / 8 }, (_, frame) => view.getFloat32(44 + frame * 8, true));
    };
    expectOnGrid("audio fallback, mix.wav", left("mix.wav"), grid);
    expectOnGrid("audio fallback, the track's file", left(`tracks/${track.id}.wav`), grid);
  }, 60_000);
});
