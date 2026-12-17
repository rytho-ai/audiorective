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

/** A warped clip of `loops` repeats of the click loop on `trackId`, starting at project beat `time`: its markers are project beats, so the clip plays the whole recording. */
export function addWarped(project: Project, trackId: string, loops: number, time = 0, mode: "stretch" | "repitch" = "stretch") {
  return project.addAudioClip(trackId, { sampleRate: RATE, channels: [clickAudio(loops)] }, time, {
    warp: {
      mode,
      markers: [
        { source: 0, beat: time },
        { source: sourceSeconds(loops), beat: time + loops * LOOP_BEATS },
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
  /** What is wrong with the run, one sentence per onset (missing, off the grid, extra), each with its time in seconds after the start of the run; empty for a clean run. */
  problems: string[];
  /** The captured master: the context frame of its first sample and its channels. */
  capture: { first: number; data: Float32Array[] };
  /** The context time the run started at, and the context time each action started at. */
  origin: number;
  actionAt: number[];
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
  const timeline = workspace.transport.timeline;
  const clicks = new Map<number, number>();
  // The ideal grid is read again the moment the transport reports a change, not on the next pass of the polling loop below: a stalled main thread would otherwise leave
  // the grid of the old tempo in place for an onset that already sounds at the new one.
  let reread = () => {};
  const seeks: number[] = [];
  workspace.transport.attach({
    schedule() {},
    transport: (change) => {
      if (change.type === "seek") seeks.push(change.when);
      // After the call that made the change returns: a seek writes the tempo curve in several steps, and the grid must be read from the finished one.
      queueMicrotask(reread);
    },
  });
  await workspace.play();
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
  reread = refresh;
  const origin = context.currentTime;
  const pending = [...(options.actions ?? [])].sort((a, b) => a.at - b.at);
  const states: string[] = [];
  const actionTimes: number[] = [];
  const running: Promise<unknown>[] = [];
  // Stalls of the test page itself (garbage collection, the test runner), in seconds from the start of the run: a note that is sent late by a stalled page is not an engine error.
  const stalls: string[] = [];
  const watch = new PerformanceObserver((list) => {
    for (const entry of list.getEntries())
      stalls.push(
        `${((entry.startTime - (performance.now() - context.currentTime * 1000)) / 1000 - origin).toFixed(2)}s for ${entry.duration.toFixed(0)} ms`,
      );
  });
  try {
    watch.observe({ type: "longtask" });
  } catch {
    // Not every browser reports long tasks.
  }
  const started = performance.now();
  while ((performance.now() - started) / 1000 < seconds) {
    refresh();
    while (pending.length && (performance.now() - started) / 1000 >= pending[0]!.at) {
      const action = pending.shift()!;
      actionTimes.push(context.currentTime - origin);
      // Not awaited here: an action that waits for a moment (a seek just before an onset) must not stop the grid from being read while it waits.
      running.push(Promise.resolve(action.run(workspace, project)).then(refresh));
    }
    states.push(workspace.transport.state.value);
    await sleep(8);
  }
  await Promise.all(running);
  const end = context.currentTime;
  workspace.stop();
  watch.disconnect();
  const { first, data, dropouts } = await capture.stop();
  const entries = [...clicks.entries()].filter(([, t]) => t > origin - 1 + (options.skip ?? 0) && t < end - 0.1).sort((a, b) => a[1] - b[1]);
  // The capture counts a jump of the audio thread's frame counter as a dropout (an underrun of the page, not of the engine). An onset inside such a gap was never captured, so
  // nothing can be said about it: it is left out, and the number left out is reported.
  const gaps = dropouts.map((gap) => [gap.startFrame / RATE - 0.01, gap.endFrame / RATE + 0.01] as const);
  const lost = entries.filter(([, t]) => gaps.some(([from, to]) => t >= from && t <= to));
  if (lost.length) console.info(`[warp] ${lost.length} onset(s) fall in a gap of the capture (audio-thread dropout) and are not counted`);
  const kept = entries.filter((entry) => !lost.includes(entry));
  entries.splice(0, entries.length, ...kept);
  const ideal = entries.map(([, t]) => t);
  // Only what sounds while the grid is being checked counts, so an onset cut off by the end of the run is not an extra.
  const heard = detectClicks(data[0]!, first).filter((click) => click.t > ideal[0]! - 0.08 && click.t < ideal.at(-1)! + 0.08);
  const matched0 = matchClicks(ideal, heard);
  const { matches } = matched0;
  // A seek made while playing lets the old audio run on for about 50 ms (the cut of a live edit, then its 12 ms crossfade), and an onset of the old position that falls inside that
  // time sounds, though the grid is read again at the seek and no longer lists it. Such a click is real output of the old position, not a second start, so it is reported and not
  // counted as an extra. A click that is not within 100 ms after a seek still counts.
  const matchedTimes = new Set(matches.map((m) => m.heard));
  const tail = heard.filter((click) => !matchedTimes.has(click.t) && seeks.some((at) => click.t >= at - 0.01 && click.t <= at + 0.1));
  if (tail.length) console.info(`[warp] ${tail.length} click(s) of the old position sound within 100 ms after a seek and are not counted as extras`);
  const extras = matched0.extras - tail.length;
  // One sentence per fault, with its time after the start of the run, so a failure names the scenario's moment and not only a count.
  const at = (time: number) => `${(time - origin).toFixed(2)} s`;
  const problems: string[] = [];
  matches.forEach((m, i) => {
    if (m.error === null) problems.push(`no onset heard at ${at(m.ideal)} (beat ${entries[i]![0].toFixed(2)})`);
    else if (Math.abs(m.error) > 5)
      problems.push(`onset at ${at(m.ideal)} (beat ${entries[i]![0].toFixed(2)}) is ${m.error.toFixed(1)} ms off the grid`);
  });
  const matchedAll = new Set(matches.map((m) => m.heard));
  for (const click of heard)
    if (!matchedAll.has(click.t) && !tail.includes(click))
      problems.push(
        `extra click at ${at(click.t)}, ${(Math.min(...ideal.map((t) => Math.abs(t - click.t))) * 1000).toFixed(0)} ms from the nearest onset of the grid (grid near it: ${entries
          .filter(([, t]) => Math.abs(t - click.t) < 1)
          .map(([b, t]) => `${at(t)}=beat ${b}`)
          .join(", ")}; all keys: ${[...clicks.keys()]
          .filter((b) => Math.abs((clicks.get(b) ?? 0) - click.t) < 1.2)
          .map((b) => `${b}@${at(clicks.get(b)!)}`)
          .join(", ")}; heard near it: ${heard
          .filter((c) => Math.abs(c.t - click.t) < 1)
          .map((c) => at(c.t))
          .join(", ")})`,
      );
  if (problems.length)
    problems.push(`(page stalls over 50 ms: ${stalls.join(", ") || "none"}; actions at ${actionTimes.map((t) => t.toFixed(2)).join(", ")} s)`);
  return {
    stats: stats(matches, extras),
    matches,
    beats: entries.map(([beat]) => beat),
    workspace,
    warnings: workspace.cells.warnings.value,
    states,
    dropouts: dropouts.length,
    problems,
    capture: { first, data },
    origin,
    actionAt: actionTimes.map((t) => t + origin),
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

/**
 * The run is on the grid: every onset within `max` ms, at most `missing` of them not heard, no extra click. The failure message starts with `label`, the scenario, and lists each
 * faulty onset with its time in the run.
 */
export function expectOnGrid(run: Run, label: string, { max = 5, missing = 0 }: { max?: number; missing?: number } = {}) {
  const unheard = run.matches.filter((m) => m.error === null).length;
  const faults = run.problems.filter((problem) => !problem.startsWith("no onset heard") || unheard > missing);
  expect(run.stats.count, `${label}: too few onsets heard`).toBeGreaterThan(5);
  expect(unheard > missing || run.stats.max > max || run.stats.extras > 0 ? faults : [], `${label}: ${faults.join("; ")}`).toEqual([]);
}
