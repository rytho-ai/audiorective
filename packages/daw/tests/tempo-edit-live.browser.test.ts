/**
 * Tempo edits while the song plays (issue 129).
 *
 * A tempo edit keeps the playhead's beat: content in beats (a warped clip, a MIDI clip in beats) plays on without restarting and is re-timed to the new
 * tempo, content in seconds (an unwarped audio clip) restarts at the offset the new playhead second gives. These tests play on a real 48 kHz AudioContext,
 * capture the master sample-accurately and check three things: every burst lands within 5 ms of the beat the transport's own timeline gives it (with none
 * missing or doubled), a steady tone has no gap around an edit, and a note held across an edit ends where its beat now is.
 */
import type { SoundFactory } from "@audiorective/core";
import type { Scheduler, TransportChange } from "@audiorective/clock";
import type { StretchFactory } from "@audiorective/player";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace } from "../src";
import { LiveCapture, sleep } from "./helpers/live-capture";
import { CLICK_BEAT, RATE, SRC_BPM, clickAudio, toneAudio } from "./helpers/warp-clicks";
import { addWarped, cleanups, expectOnGrid, play, report, worklet, type Action, type Run } from "./helpers/warp-run";

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A 3 kHz burst of about a millisecond at every note-on, the MIDI counterpart of the clicks in the audio. */
const click: SoundFactory = (context, hit) => {
  const osc = new OscillatorNode(context, { frequency: 3000 });
  const env = new GainNode(context, { gain: 0 });
  env.gain.setValueAtTime(0, hit.when);
  env.gain.linearRampToValueAtTime(0.9, hit.when + 0.0005);
  env.gain.linearRampToValueAtTime(0, hit.when + 0.001);
  osc.connect(env);
  return { output: env, sources: [osc], duration: 0.004 };
};

/** A warped click loop on one audio track and a click on every beat of a MIDI clip in beats, offset a half beat from the audio's, on another. */
function warpedAndMidi(bpm = 120) {
  const project = new Project({ bpm });
  const audio = project.addTrack("Clicks", "audio");
  const keys = project.addTrack("Keys", "midi");
  addWarped(project, audio.id, 6);
  project.addMidiClip(
    keys.id,
    { duration: 48, timeBase: "beats", notes: Array.from({ length: 48 }, (_, k) => ({ pitch: 60, velocity: 1, start: k + 0.75, duration: 0.1 })) },
    0,
  );
  return { project, options: { instruments: { [keys.id]: { sound: click } } } };
}

/** A burst of the audio clip is at beat `k + 0.25`, one of the MIDI clip at `k + 0.75`, half a beat apart so a detector window never swallows one, for the 48 beats of both clips. */
const clickBeats = (from: number, to: number): number[] => {
  const beats: number[] = [];
  for (let k = Math.max(0, Math.floor(from) - 1); k <= Math.min(47, Math.ceil(to)); k++) beats.push(k + CLICK_BEAT, k + 0.75);
  return beats;
};

const split = (run: Run) => {
  const by = (keep: (beat: number) => boolean) => {
    const picked = run.matches.filter((_, index) => keep(run.beats[index]!));
    const found = picked.filter((m) => m.error !== null);
    return {
      count: found.length,
      missing: picked.length - found.length,
      max: Math.max(...found.map((m) => Math.abs(m.error!))),
      mean: found.reduce((sum, m) => sum + m.error!, 0) / Math.max(1, found.length),
    };
  };
  return { warped: by((beat) => Math.abs((beat % 1) - CLICK_BEAT) < 1e-6), midi: by((beat) => Math.abs((beat % 1) - 0.75) < 1e-6) };
};

/** Records the kinds of transport change a workspace's clock reports. */
function watchTransport(workspace: Workspace): string[] {
  const kinds: string[] = [];
  const probe: Scheduler = { schedule() {}, transport: (change: TransportChange) => kinds.push(change.type) };
  workspace.transport.attach(probe);
  return kinds;
}

describe("a warped loop and a MIDI clip in beats stay on the grid across tempo edits", () => {
  test("one setTempoChanges while playing", async () => {
    const { project, options } = warpedAndMidi();
    let watched: string[] = [];
    let kinds: string[] = [];
    let jump = NaN;
    let seconds = NaN;
    let beatAfter = NaN;
    const run = await play(project, 16, {
      beats: () => false,
      onsets: clickBeats,
      workspace: options,
      actions: [
        {
          at: 6,
          run: async (workspace, p) => {
            watched = watchTransport(workspace);
            const timeline = workspace.transport.timeline;
            const before = timeline.timeToBeat(workspace.context.currentTime);
            p.setTempoChanges([{ beat: 0, bpm: 162 }]);
            await workspace.flush();
            jump = timeline.timeToBeat(workspace.context.currentTime) - before;
            seconds = workspace.position;
            beatAfter = p.tempoMap.secondsToBeat(seconds);
          },
        },
        { at: 10, run: () => void (kinds = [...watched]) },
      ],
    });
    report("one edit, 120 to 140", run);
    const parts = split(run);
    console.info(
      `[tempo-edit]   audio ${JSON.stringify(parts.warped)} midi ${JSON.stringify(parts.midi)}; transport changes after the edit: ${kinds.join(",")}`,
    );
    expectOnGrid(run);
    expect(new Set(run.states)).toEqual(new Set(["playing"]));
    // The tempo edit is a tempo change of the clock and nothing else: no stop, start, seek or pause.
    expect(kinds.filter((kind) => kind !== "tempo")).toEqual([]);
    // The playhead keeps its beat: it moved on by the time the edit took (a fraction of a beat), not by the 2 beats the tempo ratio would add to a kept second.
    console.info(`[tempo-edit]   beat moved by ${jump.toFixed(3)} across the edit, playhead ${seconds.toFixed(3)} s = beat ${beatAfter.toFixed(3)}`);
    expect(jump).toBeGreaterThanOrEqual(0);
    expect(jump).toBeLessThan(0.5);
  }, 60_000);

  test("a burst of 20 edits 50 ms apart, as a dragged slider makes", async () => {
    const { project, options } = warpedAndMidi();
    const actions: Action[] = Array.from({ length: 20 }, (_, i) => ({
      at: 5 + i * 0.05,
      run: (_workspace, p) => p.setTempoChanges([{ beat: 0, bpm: 121 + i }]),
    }));
    const run = await play(project, 16, { beats: () => false, onsets: clickBeats, workspace: options, actions });
    report("20 edits, 121 to 140", run);
    const parts = split(run);
    console.info(`[tempo-edit]   audio ${JSON.stringify(parts.warped)} midi ${JSON.stringify(parts.midi)}`);
    expectOnGrid(run);
    expect(new Set(run.states)).toEqual(new Set(["playing"]));
  }, 60_000);

  test("a tempo step added and removed while playing", async () => {
    const { project, options } = warpedAndMidi();
    const run = await play(project, 18, {
      beats: () => false,
      onsets: clickBeats,
      workspace: options,
      actions: [
        { at: 4, run: (_workspace, p) => p.setTempoChanges([{ beat: 30, bpm: 150 }]) },
        {
          at: 8,
          run: (_workspace, p) =>
            p.setTempoChanges([
              { beat: 30, bpm: 150 },
              { beat: 40, bpm: 100 },
            ]),
        },
        { at: 12, run: (_workspace, p) => p.setTempoChanges([]) },
      ],
    });
    report("a step added, a second added, all removed", run);
    expectOnGrid(run);
  }, 60_000);

  test("editing the warp of the playing clip", async () => {
    const { project, options } = warpedAndMidi();
    const clip = project.tracks[0]!.clips[0]!;
    const run = await play(project, 14, {
      beats: () => false,
      onsets: clickBeats,
      workspace: options,
      actions: [
        {
          at: 5,
          run: (_workspace, p) =>
            p.setClipWarp(clip.id, {
              mode: "stretch",
              markers: [
                { source: 0, beat: 0 },
                { source: (48 * 60) / SRC_BPM, beat: 48 },
              ],
            }),
        },
      ],
    });
    report("setClipWarp with the same markers", run);
    expectOnGrid(run);
  }, 60_000);
});

describe("an unwarped audio clip placed in seconds restarts at the offset of the new playhead", () => {
  test("a tempo edit while playing", async () => {
    const project = new Project({ bpm: 120 });
    const plain = project.addTrack("Plain", "audio");
    const pad = project.addTrack("Pad", "audio");
    // The clip's bursts are at 0.125 + 0.5 k seconds of the song, whatever the tempo.
    project.addAudioClip(plain.id, { sampleRate: RATE, channels: [clickAudio(8, 120)] }, 0);
    // A quiet warped tone, so a warped node is running through the edit.
    const seconds = (48 * 60) / SRC_BPM;
    project.addAudioClip(pad.id, { sampleRate: RATE, channels: [toneAudio(1000, seconds).map((v) => v * 0.1)] }, 0, {
      warp: {
        mode: "stretch",
        markers: [
          { source: 0, beat: 0 },
          { source: seconds, beat: 48 },
        ],
      },
    });
    const run = await play(project, 14, {
      beats: () => false,
      onsets: (from, to) => {
        const map = project.tempoMap;
        const first = Math.ceil(map.beatToSeconds(from) / 0.5 - 0.25);
        const last = Math.floor(map.beatToSeconds(to) / 0.5 - 0.25);
        return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => map.secondsToBeat((first + i + 0.25) * 0.5)).filter(
          (beat) => beat < 56,
        );
      },
      actions: [{ at: 5, run: (_workspace, p) => p.setTempoChanges([{ beat: 0, bpm: 90 }]) }],
    });
    report("unwarped clip, 120 to 90", run);
    const around = run.matches.filter((m) => m.error === null);
    console.info(`[tempo-edit]   ${around.length} onset(s) missing`);
    // The clip is cut for a 12 ms crossfade at the edit: a burst inside it may be lost, none other.
    expect(run.stats.count).toBeGreaterThan(8);
    expect(run.stats.missing).toBeLessThanOrEqual(1);
    expect(run.stats.extras).toBe(0);
    expect(run.stats.max).toBeLessThanOrEqual(5);
  }, 60_000);
});

/** Root mean square of `x` over each window of `size` frames from frame `from`. */
function windows(x: Float32Array, from: number, count: number, size: number): number[] {
  return Array.from({ length: count }, (_, w) => {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += (x[from + w * size + i] ?? 0) ** 2;
    return Math.sqrt(sum / size);
  });
}

/**
 * Plays a steady 1 kHz tone, warped, makes `edits` (`at` is seconds after the start) and returns the level of every 10 ms window of the output from 100 ms before the
 * first edit to 600 ms after the last, as a share of the level before the edits.
 */
async function toneRun(edits: Array<{ at: number; bpm: number }>, mode: "stretch" | "repitch" = "stretch") {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Tone", "audio");
  const seconds = (96 * 60) / SRC_BPM;
  project.addAudioClip(track.id, { sampleRate: RATE, channels: [toneAudio(1000, seconds)] }, 0, {
    warp: {
      mode,
      markers: [
        { source: 0, beat: 0 },
        { source: seconds, beat: 96 },
      ],
    },
  });
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet });
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
    project.dispose();
  });
  await context.resume();
  const capture = await LiveCapture.on(context, workspace.output, 1);
  await workspace.play();
  const kinds = watchTransport(workspace);
  const started = performance.now();
  const times: number[] = [];
  const pending = [...edits];
  while (pending.length || (performance.now() - started) / 1000 < edits.at(-1)!.at + 1.5) {
    if (pending.length && (performance.now() - started) / 1000 >= pending[0]!.at) {
      const edit = pending.shift()!;
      times.push(context.currentTime);
      project.setTempoChanges([{ beat: 0, bpm: edit.bpm }]);
    }
    await sleep(4);
  }
  await workspace.flush();
  const changes = [...kinds];
  workspace.stop();
  const { first, data } = await capture.stop();
  const size = Math.round(0.01 * RATE);
  const frame = (time: number) => Math.round(time * RATE) - first;
  const steady = windows(data[0]!, frame(times[0]! - 1.1), 100, size).sort((a, b) => a - b)[50]!;
  const from = frame(times[0]! - 0.1);
  const count = Math.round((times.at(-1)! + 0.6 - (times[0]! - 0.1)) / 0.01);
  const levels = windows(data[0]!, from, count, size).map((level) => level / steady);
  return { levels, steady, kinds: changes, min: Math.min(...levels), below: levels.filter((level) => level < 0.5).length, workspace };
}

/** A window under half the level of the tone (-6 dB) is a dropout: a restart leaves 100 ms or more of near silence, a rate change of the stretcher moves the level by about 1 dB. */
const DROPOUT = 0.5;

describe("no gap in the audio around a tempo edit", () => {
  test("one edit", async () => {
    const run = await toneRun([{ at: 5, bpm: 150 }]);
    console.info(
      `[tempo-edit] one edit: steady ${run.steady.toFixed(3)}, lowest 10 ms window ${(20 * Math.log10(run.min)).toFixed(1)} dB of steady, windows under -6 dB: ${run.below}`,
    );
    expect(run.below).toBe(0);
    expect(run.kinds.filter((kind) => kind !== "tempo")).toEqual([]);
  }, 60_000);

  test("a burst of 20 edits 50 ms apart", async () => {
    const run = await toneRun(Array.from({ length: 20 }, (_, i) => ({ at: 5 + i * 0.05, bpm: 121 + i })));
    console.info(
      `[tempo-edit] 20 edits: steady ${run.steady.toFixed(3)}, lowest 10 ms window ${(20 * Math.log10(run.min)).toFixed(1)} dB of steady, windows under -6 dB: ${run.below}`,
    );
    expect(run.below).toBe(0);
    expect(run.kinds.filter((kind) => kind !== "tempo")).toEqual([]);
  }, 60_000);

  test("repitch mode", async () => {
    const run = await toneRun([{ at: 5, bpm: 150 }], "repitch");
    console.info(
      `[tempo-edit] repitch, one edit: lowest 10 ms window ${(20 * Math.log10(run.min)).toFixed(1)} dB of steady, windows under -6 dB: ${run.below}`,
    );
    expect(run.below).toBe(0);
  }, 60_000);
});

describe("a note held across a tempo edit", () => {
  test("ends where its beat now is, with nothing stuck or doubled", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    // One note from beat 4 to beat 12 (4 s at 120 BPM).
    project.addMidiClip(track.id, { duration: 16, timeBase: "beats", notes: [{ pitch: 69, velocity: 1, start: 4, duration: 8 }] }, 0);
    const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const hold: SoundFactory = (ctx) => {
      const osc = new OscillatorNode(ctx, { frequency: 1000 });
      return osc;
    };
    const workspace = await Workspace.create(context, project, { workletUrl: worklet, instruments: { [track.id]: { sound: hold } } });
    cleanups.push(async () => {
      workspace.dispose();
      await context.close();
      project.dispose();
    });
    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output, 1);
    await workspace.play();
    const timeline = workspace.transport.timeline;
    const started = performance.now();
    let edited = false;
    while ((performance.now() - started) / 1000 < 12) {
      // Halfway through the note, the tempo drops to 60: the second half of the note takes twice as long.
      if (!edited && timeline.timeToBeat(context.currentTime) >= 8) {
        edited = true;
        project.setTempoChanges([{ beat: 0, bpm: 60 }]);
        await workspace.flush();
      }
      await sleep(8);
    }
    const end = timeline.beatToTime(12);
    const start = timeline.beatToTime(4);
    workspace.stop();
    const { first, data } = await capture.stop();
    const level = (from: number, to: number) => windows(data[0]!, Math.round(from * RATE) - first, 1, Math.round((to - from) * RATE))[0]!;
    const during = level(start + 0.3, start + 1);
    const late = level(end - 0.6, end - 0.1);
    const after = level(end + 0.3, end + 1.5);
    console.info(
      `[tempo-edit] held note: level before the edit ${during.toFixed(3)}, just before its new end ${late.toFixed(3)}, after its end ${after.toFixed(4)} (end at +${(end - start).toFixed(2)} s)`,
    );
    expect(edited).toBe(true);
    expect(during).toBeGreaterThan(0.05);
    // Still sounding right up to the new end, at the level of one note (not two).
    expect(late).toBeGreaterThan(0.8 * during);
    expect(late).toBeLessThan(1.25 * during);
    expect(after).toBeLessThan(0.02 * during);
  }, 60_000);
});

describe("a note of a MIDI clip placed in seconds", () => {
  test("ends at a tempo edit, with nothing stuck", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    // One note from second 2 to second 10 of the song, in a clip that is placed in seconds.
    project.addMidiClip(track.id, { duration: 10, timeBase: "seconds", notes: [{ pitch: 69, velocity: 1, start: 0, duration: 8 }] }, 2);
    const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const hold: SoundFactory = (ctx) => new OscillatorNode(ctx, { frequency: 1000 });
    const workspace = await Workspace.create(context, project, { workletUrl: worklet, instruments: { [track.id]: { sound: hold } } });
    cleanups.push(async () => {
      workspace.dispose();
      await context.close();
      project.dispose();
    });
    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output, 1);
    await workspace.play();
    const started = performance.now();
    let edit = NaN;
    while ((performance.now() - started) / 1000 < 12) {
      if (Number.isNaN(edit) && (performance.now() - started) / 1000 >= 5) {
        edit = context.currentTime;
        project.setTempoChanges([{ beat: 0, bpm: 60 }]);
        await workspace.flush();
      }
      await sleep(8);
    }
    workspace.stop();
    const { first, data } = await capture.stop();
    const level = (from: number, to: number) => windows(data[0]!, Math.round(from * RATE) - first, 1, Math.round((to - from) * RATE))[0]!;
    const during = level(edit - 1, edit - 0.1);
    const after = level(edit + 0.5, edit + 6);
    console.info(`[tempo-edit] seconds-clip note: level before the edit ${during.toFixed(3)}, from 0.5 s after it ${after.toFixed(4)}`);
    expect(during).toBeGreaterThan(0.05);
    expect(after).toBeLessThan(0.02 * during);
  }, 60_000);
});

/** A stretch factory whose nodes receive every change `delay` seconds after it is sent, as a busy main thread or a deep audio queue would deliver it. */
async function lateFactory(delay: number): Promise<StretchFactory> {
  const real = (await import("signalsmith-stretch")).default as StretchFactory;
  return (async (...args: Parameters<StretchFactory>) => {
    const node = await real(...args);
    const schedule = node.schedule.bind(node);
    node.schedule = ((change: Parameters<typeof schedule>[0]) =>
      new Promise((resolve) =>
        delay === 0 ? resolve(schedule(change)) : setTimeout(() => resolve(schedule(change)), delay * 1000),
      )) as typeof node.schedule;
    return node;
  }) as StretchFactory;
}

/**
 * The edit is made when an onset of the warped clip is 20 to 50 ms away, so the onset sounds while the stretch node is still waiting for the message that carries the new speed. A node
 * that applied the new tempo at the instant of the edit would play that onset at the old speed: a 35 percent faster tempo moves an onset 40 ms ahead by 14 ms.
 */
describe("a change that reaches the stretch node late", () => {
  test.each([0.03, 0.06, 0.1])(
    "a tempo edit of +35%% with the message %s s late lands on the grid, onset by onset",
    async (delay) => {
      const { project, options } = warpedAndMidi();
      const run = await play(project, 14, {
        beats: () => false,
        onsets: clickBeats,
        workspace: { ...options, warpStretch: await lateFactory(delay) },
        actions: [
          {
            at: 6,
            run: async (workspace, p) => {
              const timeline = workspace.transport.timeline;
              for (;;) {
                const now = workspace.context.currentTime;
                const next = timeline.beatToTime(Math.ceil(timeline.timeToBeat(now) - CLICK_BEAT) + CLICK_BEAT) - now;
                if (next > 0.02 && next < 0.05) break;
                await sleep(1);
              }
              p.setTempoChanges([{ beat: 0, bpm: 162 }]);
              await workspace.flush();
            },
          },
        ],
      });
      const edit = run.matches.filter((m) => m.error !== null && Math.abs(m.ideal - run.matches[0]!.ideal - 6) < 1).map((m) => m.error!.toFixed(1));
      console.info(`[tempo-edit] message ${delay * 1000} ms late: max |error| ${run.stats.max.toFixed(2)} ms; around the edit: ${edit.join(" ")}`);
      expectOnGrid(run);
    },
    60_000,
  );
});

describe("a tempo edit while paused or stopped", () => {
  test.each(["paused", "stopped"] as const)(
    "%s keeps the playhead's beat",
    async (state) => {
      const project = new Project({ bpm: 120 });
      const track = project.addTrack("Clicks", "audio");
      addWarped(project, track.id, 2);
      const context = new AudioContext({ sampleRate: RATE });
      const workspace = await Workspace.create(context, project, { workletUrl: worklet });
      cleanups.push(async () => {
        workspace.dispose();
        await context.close();
        project.dispose();
      });
      await context.resume();
      // Beat 10 is second 5 at 120 BPM.
      workspace.seek(5);
      if (state === "paused") {
        await workspace.play();
        workspace.pause();
      }
      const before = project.tempoMap.secondsToBeat(workspace.position);
      expect(workspace.transport.state.value).toBe(state === "paused" ? "paused" : "stopped");
      project.setTempoChanges([{ beat: 0, bpm: 60 }]);
      await workspace.flush();
      const after = project.tempoMap.secondsToBeat(workspace.position);
      console.info(
        `[tempo-edit] ${state}: beat ${before.toFixed(3)} before the edit, ${after.toFixed(3)} after; position ${workspace.position.toFixed(3)} s`,
      );
      expect(Math.abs(after - before)).toBeLessThan(0.05);
      // 60 BPM: one beat a second, so the same beat is at a later second.
      expect(workspace.position).toBeCloseTo(before, 1);
      expect(workspace.transport.state.value).toBe(state === "paused" ? "paused" : "stopped");
    },
    60_000,
  );
});
