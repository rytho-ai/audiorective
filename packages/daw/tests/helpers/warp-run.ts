/**
 * Harness for the warped-playback tests: plays a Project on a real 48 kHz AudioContext, captures the master sample-accurately and matches the clicks it hears
 * with the beats the transport's own timeline gives, so the error is how far the engine is from the grid every other clip follows.
 */
import { expect } from "vitest";
import { Project, Workspace, type WorkspaceOptions } from "../../src";
import { LiveCapture, sleep } from "./live-capture";
import { CLICK_BEAT, LOOP_BEATS, RATE, SRC_BPM, clickAudio, detectClicks, format, matchClicks, stats, type Stats } from "./warp-clicks";

export const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
export const cleanups: Array<() => unknown> = [];

/** Seconds of source in `loops` repeats of the loop. */
export const sourceSeconds = (loops: number) => (loops * LOOP_BEATS * 60) / SRC_BPM;

/** A warped clip of `loops` repeats of the click loop on `trackId`, starting at project beat `time`. */
export function addWarped(project: Project, trackId: string, loops: number, time = 0, mode: "stretch" | "repitch" = "stretch") {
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

export type Action = { at: number; run: (workspace: Workspace, project: Project) => void | Promise<void> };

export type Run = {
  stats: Stats;
  matches: ReturnType<typeof matchClicks>["matches"];
  /** The project beat of each match, in the same order. */
  beats: number[];
  workspace: Workspace;
  warnings: readonly string[];
  states: string[];
  dropouts: number;
};

/**
 * Plays `project` for `seconds` and measures where the clicks of the warped clips are heard. `beats` are the project beats that hold a burst (one per
 * `1 + CLICK_BEAT` of each clip); the ideal time of one is what the transport's timeline says, read just before it sounds and again right after every action.
 */
export async function play(
  project: Project,
  seconds: number,
  options: {
    actions?: Action[];
    from?: number;
    beats: (beat: number) => boolean;
    /** The project beats between `from` and `to` that hold a burst, for material that is not on the beat grid (a clip placed in seconds); replaces `beats`. */
    onsets?: (from: number, to: number) => number[];
    workspace?: WorkspaceOptions;
    skip?: number;
  },
): Promise<Run> {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet, ...options.workspace });
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
    project.dispose();
  });
  await context.resume();
  if (options.from !== undefined) workspace.seek(options.from);
  const capture = await LiveCapture.on(context, workspace.output, 1);
  await workspace.play();
  const timeline = workspace.transport.timeline;
  const clicks = new Map<number, number>();
  const horizon = 1.2;
  const refresh = () => {
    const now = context.currentTime;
    // What is still to come is read again every time, so an edit or a seek that lands a moment late is still what is measured against.
    for (const [beat, time] of clicks) if (time > now) clicks.delete(beat);
    const beatNow = timeline.timeToBeat(now);
    const beatEnd = timeline.timeToBeat(now + horizon);
    if (options.onsets) {
      for (const beat of options.onsets(beatNow, beatEnd)) if (beat >= beatNow) clicks.set(beat, timeline.beatToTime(beat));
      return;
    }
    for (let beat = Math.floor(beatNow) + CLICK_BEAT - 1; beat <= beatEnd; beat++) {
      if (!options.beats(beat) || beat < beatNow) continue;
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
      await action.run(workspace, project);
      refresh();
    }
    states.push(workspace.transport.state.value);
    await sleep(8);
  }
  const end = context.currentTime;
  workspace.stop();
  const { first, data, dropouts } = await capture.stop();
  const entries = [...clicks.entries()].filter(([, t]) => t > origin - 1 + (options.skip ?? 0) && t < end - 0.1).sort((a, b) => a[1] - b[1]);
  const ideal = entries.map(([, t]) => t);
  // Only what sounds while the grid is being checked counts, so an onset cut off by the end of the run is not an extra.
  const heard = detectClicks(data[0]!, first).filter((click) => click.t > ideal[0]! - 0.08 && click.t < ideal.at(-1)! + 0.08);
  const { matches, extras } = matchClicks(ideal, heard);
  return {
    stats: stats(matches, extras),
    matches,
    beats: entries.map(([beat]) => beat),
    workspace,
    warnings: workspace.cells.warnings.value,
    states,
    dropouts: dropouts.length,
  };
}

/** A beat that holds a click: `n + 0.25`. */
export const everyBeat = (beat: number) => Math.abs((beat % 1) - CLICK_BEAT) < 1e-6;

export const report = (label: string, run: Run) => {
  console.info(`[warp] ${format(label, run.stats)}, dropouts ${run.dropouts}`);
  const origin = run.matches[0]?.ideal ?? 0;
  const missing = run.matches.filter((m) => m.error === null).map((m) => (m.ideal - origin).toFixed(2));
  if (missing.length) console.info(`[warp]   missing at +${missing.join("s, +")}s of the first onset`);
};

export function expectOnGrid(run: Run, max = 5) {
  expect(run.stats.count).toBeGreaterThan(5);
  expect(run.stats.missing).toBe(0);
  expect(run.stats.extras).toBe(0);
  expect(run.stats.max).toBeLessThanOrEqual(max);
}
