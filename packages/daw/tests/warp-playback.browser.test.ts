/**
 * Real-time playback of warped audio clips (issue 129, phase 2).
 *
 * A click loop authored at 90 BPM is warped onto the beat grid of a project at another tempo and played on a real 48 kHz AudioContext. The master is captured
 * sample-accurately; each burst is located by its energy centroid and compared with the context time the transport's own timeline gives for its beat, so the
 * error is how far the engine is from the grid every other clip follows. A run passes when every onset is within 5 ms, none is missing and the error does not
 * grow with time.
 */
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, type WorkspaceOptions } from "../src";
import { LiveCapture, sleep } from "./helpers/live-capture";
import { CLICK_BEAT, LOOP_BEATS, RATE, SRC_BPM, clickAudio, detectClicks, format, matchClicks, stats, type Stats } from "./helpers/warp-clicks";

const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Seconds of source in `loops` repeats of the loop. */
const sourceSeconds = (loops: number) => (loops * LOOP_BEATS * 60) / SRC_BPM;

/** A warped clip of `loops` repeats of the click loop on `trackId`, starting at project beat `time`. */
function addWarped(project: Project, trackId: string, loops: number, time = 0, mode: "stretch" | "repitch" = "stretch") {
  return project.addAudioClip(trackId, { sampleRate: RATE, channels: [clickAudio(loops)] }, time, {
    warp: {
      mode,
      markers: [
        { source: 0, beat: 0 },
        { source: sourceSeconds(loops), beat: loops * LOOP_BEATS },
      ],
    },
  });
}

type Action = { at: number; run: (workspace: Workspace, project: Project) => void };

type Run = {
  stats: Stats;
  matches: ReturnType<typeof matchClicks>["matches"];
  workspace: Workspace;
  warnings: readonly string[];
  states: string[];
  dropouts: number;
};

/**
 * Plays `project` for `seconds` and measures where the clicks of the warped clips are heard. `beats` are the project beats that hold a burst (one per
 * `1 + CLICK_BEAT` of each clip); the ideal time of one is what the transport's timeline says, read just before it sounds and again right after every action.
 */
async function play(
  project: Project,
  seconds: number,
  options: { actions?: Action[]; from?: number; beats: (beat: number) => boolean; workspace?: WorkspaceOptions; skip?: number },
): Promise<Run> {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet, ...options.workspace });
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
    project.dispose();
  });
  await context.resume();
  if (options.from) workspace.seek(options.from);
  const capture = await LiveCapture.on(context, workspace.output, 1);
  await workspace.play();
  const timeline = workspace.transport.timeline;
  const clicks = new Map<number, number>();
  const horizon = 1.2;
  const refresh = () => {
    const now = context.currentTime;
    const beatNow = timeline.timeToBeat(now);
    const beatEnd = timeline.timeToBeat(now + horizon);
    for (let beat = Math.floor(beatNow) + CLICK_BEAT - 1; beat <= beatEnd; beat++) {
      if (!options.beats(beat) || beat < beatNow - 0.01) continue;
      clicks.set(beat, timeline.beatToTime(beat));
    }
  };
  const origin = context.currentTime;
  const pending = [...(options.actions ?? [])].sort((a, b) => a.at - b.at);
  const states: string[] = [];
  const started = performance.now();
  while ((performance.now() - started) / 1000 < seconds) {
    refresh();
    while (pending.length && (performance.now() - started) / 1000 >= pending[0]!.at) {
      const action = pending.shift()!;
      // Clicks that were due after the action are not what plays any more.
      for (const [beat, time] of clicks) if (time > context.currentTime - 0.02) clicks.delete(beat);
      action.run(workspace, project);
      refresh();
    }
    states.push(workspace.transport.state.value);
    await sleep(40);
  }
  const end = context.currentTime;
  workspace.stop();
  const { first, data, dropouts } = await capture.stop();
  const ideal = [...clicks.values()].filter((t) => t > origin - 1 + (options.skip ?? 0) && t < end - 0.1).sort((a, b) => a - b);
  // Only what sounds while the grid is being checked counts, so an onset cut off by the end of the run is not an extra.
  const heard = detectClicks(data[0]!, first).filter((click) => click.t > ideal[0]! - 0.08 && click.t < ideal.at(-1)! + 0.08);
  const { matches, extras } = matchClicks(ideal, heard);
  return { stats: stats(matches, extras), matches, workspace, warnings: workspace.cells.warnings.value, states, dropouts: dropouts.length };
}

/** A beat that holds a click: `n + 0.25`. */
const everyBeat = (beat: number) => Math.abs((beat % 1) - CLICK_BEAT) < 1e-6;

const report = (label: string, run: Run) => console.info(`[warp] ${format(label, run.stats)}, dropouts ${run.dropouts}`);

function expectOnGrid(run: Run, max = 5) {
  expect(run.stats.count).toBeGreaterThan(5);
  expect(run.stats.missing).toBe(0);
  expect(run.stats.extras).toBe(0);
  expect(run.stats.max).toBeLessThanOrEqual(max);
}

describe("warped playback keeps the grid", () => {
  test.each([120, 140])(
    "a 90 BPM loop at %i BPM",
    async (bpm) => {
      const project = new Project({ bpm });
      const track = project.addTrack("Clicks", "audio");
      addWarped(project, track.id, 4);
      const run = await play(project, 16, { beats: (beat) => beat < 32 && everyBeat(beat) });
      report(`90 to ${bpm}`, run);
      expectOnGrid(run);
      expect(Math.abs(run.stats.shift)).toBeLessThan(1.5);
      expect(run.warnings).toEqual([]);
    },
    60_000,
  );
});
