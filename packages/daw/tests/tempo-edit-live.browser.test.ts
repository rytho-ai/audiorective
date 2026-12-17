/**
 * Tempo edits while the song plays (issue 129).
 *
 * A tempo edit keeps the playhead's beat: content in beats (a warped clip, a MIDI clip in beats) plays on without restarting and is re-timed, content in seconds (an unwarped
 * audio clip) restarts at the offset the new playhead gives. The new tempo takes effect a little ahead of the edit, so every stretch node has its change before the clock
 * reaches it. These tests play on a real 48 kHz AudioContext and capture the master sample-accurately. Each scenario is one capture; a failure names it and the time of the
 * faulty onset.
 */
import type { SoundFactory } from "@audiorective/core";
import type { Scheduler, TransportChange } from "@audiorective/clock";
import type { StretchFactory } from "@audiorective/player";
import { afterEach, describe, expect, test } from "vitest";
import { Project, type Workspace } from "../src";
import { sleep } from "./helpers/live-capture";
import { CLICK_BEAT, RATE, SRC_BPM, clickAudio, toneAudio } from "./helpers/warp-clicks";
import { addWarped, cleanups, everyBeat, expectOnGrid, play, report } from "./helpers/warp-run";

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

/** A quiet 1 kHz sine held for the note and released after it; quiet, so it never reaches the level a click is detected at. */
const held: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { frequency: 1000 });
  const gain = new GainNode(context, { gain: 0.05 });
  osc.connect(gain);
  return { output: gain, sources: [osc] };
};

/** Root mean square of `x` over each window of `size` frames from frame `from`. */
function windows(x: Float32Array, from: number, count: number, size: number): number[] {
  return Array.from({ length: count }, (_, w) => {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += (x[from + w * size + i] ?? 0) ** 2;
    return Math.sqrt(sum / size);
  });
}

/** Amplitude of the `frequency` component of `x` between two context times (a Goertzel sum), blind to the 3 kHz clicks. `first` is the context frame of `x[0]`. */
function toneLevel(x: Float32Array, first: number, from: number, to: number, frequency: number): number {
  let re = 0;
  let im = 0;
  const a = Math.round(from * RATE) - first;
  const b = Math.round(to * RATE) - first;
  for (let i = a; i < b; i++) {
    const phase = (2 * Math.PI * frequency * i) / RATE;
    re += x[i]! * Math.cos(phase);
    im += x[i]! * Math.sin(phase);
  }
  return (2 * Math.hypot(re, im)) / (b - a);
}

/** Records the kinds of transport change a workspace's clock reports. */
function watchTransport(workspace: Workspace): string[] {
  const kinds: string[] = [];
  const probe: Scheduler = { schedule() {}, transport: (change: TransportChange) => kinds.push(change.type) };
  workspace.transport.attach(probe);
  return kinds;
}

describe("a tempo edit while playing", () => {
  test("a burst of 20 edits 50 ms apart, as a dragged slider makes: the grid holds and the audio has no gap", async () => {
    const project = new Project({ bpm: 120 });
    const audio = project.addTrack("Clicks", "audio");
    const keys = project.addTrack("Keys", "midi");
    const pad = project.addTrack("Pad", "audio");
    addWarped(project, audio.id, 6);
    // A click on every beat of a MIDI clip in beats, half a beat after the audio's.
    project.addMidiClip(
      keys.id,
      { duration: 48, timeBase: "beats", notes: Array.from({ length: 48 }, (_, k) => ({ pitch: 60, velocity: 1, start: k + 0.75, duration: 0.1 })) },
      0,
    );
    // A steady quiet tone on its own warped node: a restart of the node would leave a gap in it.
    const seconds = (96 * 60) / SRC_BPM;
    project.addAudioClip(pad.id, { sampleRate: RATE, channels: [toneAudio(1000, seconds).map((v) => v * 0.05)] }, 0, {
      warp: {
        mode: "stretch",
        markers: [
          { source: 0, beat: 0 },
          { source: seconds, beat: 96 },
        ],
      },
    });
    let watched: string[] = [];
    let kinds: string[] = [];
    const run = await play(project, 12, {
      beats: () => false,
      onsets: (from, to) => {
        const beats: number[] = [];
        for (let k = Math.max(0, Math.floor(from) - 1); k <= Math.min(47, Math.ceil(to)); k++) beats.push(k + CLICK_BEAT, k + 0.75);
        return beats;
      },
      workspace: { instruments: { [keys.id]: { sound: click } } },
      actions: [
        { at: 0, run: (workspace) => void (watched = watchTransport(workspace)) },
        ...Array.from({ length: 20 }, (_, i) => ({
          at: 5 + i * 0.05,
          run: (_w: Workspace, p: Project) => p.setTempoChanges([{ beat: 0, bpm: 121 + i }]),
        })),
        { at: 9, run: () => void (kinds = [...watched]) },
      ],
    });
    report("burst", run);
    expectOnGrid(run, "tempo burst (20 edits 50 ms apart from 5 s, 121 to 140 BPM; warped clicks and MIDI clicks)");
    // The edits are tempo changes of the clock and nothing else: no stop, start, seek or pause.
    expect(
      kinds.filter((kind) => kind !== "tempo"),
      "tempo burst: the clock reported a transport change other than a tempo change",
    ).toEqual([]);
    // No gap: 10 ms windows of the master from the first edit to 600 ms after the last stay above half (-6 dB) of the tone's level before them. A restart of the node leaves 100 ms or more of near
    // silence, a rate change of the stretcher moves the level by about 1 dB.
    const { first, data } = run.capture;
    const size = Math.round(0.01 * RATE);
    const frame = (time: number) => Math.round(time * RATE) - first;
    const steady = windows(data[0]!, frame(run.actionAt[1]! - 1.1), 100, size).sort((a, b) => a - b)[50]!;
    const from = run.actionAt[1]! - 0.1;
    const levels = windows(data[0]!, frame(from), Math.round((run.actionAt.at(-2)! + 0.6 - from) / 0.01), size);
    const low = levels.findIndex((level) => level < 0.5 * steady);
    console.info(
      `[tempo-edit] burst: steady ${steady.toFixed(4)}, lowest 10 ms window ${(20 * Math.log10(Math.min(...levels) / steady)).toFixed(1)} dB of steady`,
    );
    expect(low, `tempo burst: the audio drops below -6 dB of its level at ${(from + low * 0.01 - run.origin).toFixed(2)} s`).toBe(-1);
  }, 60_000);

  test("a held MIDI note ends at its new beat, and an unwarped clip restarts at the offset of the new playhead", async () => {
    const project = new Project({ bpm: 120 });
    const keys = project.addTrack("Keys", "midi");
    const plain = project.addTrack("Plain", "audio");
    // One note from beat 4 to beat 12, held across the edit at beat 8; the unwarped clip has bursts at 0.125 + 0.5 k seconds of the song whatever the tempo.
    project.addMidiClip(keys.id, { duration: 16, timeBase: "beats", notes: [{ pitch: 69, velocity: 1, start: 4, duration: 8 }] }, 0);
    project.addAudioClip(plain.id, { sampleRate: RATE, channels: [clickAudio(3, 120)] }, 0);
    let editAt = NaN;
    let start = NaN;
    let end = NaN;
    const run = await play(project, 11.5, {
      beats: () => false,
      onsets: (from, to) => {
        const map = project.tempoMap;
        const first = Math.ceil(map.beatToSeconds(from) / 0.5 - 0.25);
        const last = Math.floor(map.beatToSeconds(to) / 0.5 - 0.25);
        return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => map.secondsToBeat((first + i + 0.25) * 0.5)).filter(
          (beat) => map.beatToSeconds(beat) < 11.9,
        );
      },
      workspace: { instruments: { [keys.id]: { sound: held } } },
      actions: [
        {
          // Halfway through the note, between two bursts of the clip, the tempo drops to 60 BPM: the rest takes twice as long, and the playhead's second jumps from 4.2 to 8.4.
          at: 1,
          run: async (workspace, p) => {
            const timeline = workspace.transport.timeline;
            while (timeline.timeToBeat(workspace.context.currentTime) < 8.4) await sleep(4);
            editAt = workspace.context.currentTime;
            p.setTempoChanges([{ beat: 0, bpm: 60 }]);
            await workspace.flush();
          },
        },
        {
          at: 10,
          run: (workspace) => {
            start = workspace.transport.timeline.beatToTime(4);
            end = workspace.transport.timeline.beatToTime(12);
          },
        },
      ],
    });
    report("held note", run);
    // The clip is cut for a 12 ms crossfade at the edit, so one burst there may be lost; none other, and none off the grid.
    expectOnGrid(run, "unwarped clip across an edit from 120 to 60 BPM at beat 8.4", { missing: 1 });
    const { first, data } = run.capture;
    const before = toneLevel(data[0]!, first, start + 0.3, start + 1.3, 1000);
    const late = toneLevel(data[0]!, first, end - 0.6, end - 0.1, 1000);
    const after = toneLevel(data[0]!, first, end + 0.3, end + 1.5, 1000);
    console.info(
      `[tempo-edit] held note: level ${before.toFixed(4)} before the edit, ${late.toFixed(4)} just before its new end, ${after.toFixed(5)} after it; the edit at ${(editAt - run.origin).toFixed(2)} s`,
    );
    const label = `held note (beat 4 to 12, edit at beat 8.4 to 60 BPM, new end at ${(end - run.origin).toFixed(2)} s)`;
    expect(before, `${label}: silent before the edit`).toBeGreaterThan(0.02);
    expect(late, `${label}: gone or doubled before its end`).toBeGreaterThan(0.8 * before);
    expect(late, `${label}: doubled before its end`).toBeLessThan(1.25 * before);
    expect(after, `${label}: still sounding after its end`).toBeLessThan(0.1 * before);
  }, 60_000);
});

/** A stretch factory whose nodes receive every change `delay` seconds after it is sent, as a busy main thread or a deep audio queue would deliver it. */
async function lateFactory(delay: number): Promise<StretchFactory> {
  const real = (await import("signalsmith-stretch")).default as StretchFactory;
  return (async (...args: Parameters<StretchFactory>) => {
    const node = await real(...args);
    const schedule = node.schedule.bind(node);
    node.schedule = ((change: Parameters<typeof schedule>[0]) =>
      new Promise((resolve) => setTimeout(() => resolve(schedule(change)), delay * 1000))) as typeof node.schedule;
    return node;
  }) as StretchFactory;
}

describe("a change that reaches the stretch node late", () => {
  // The edit is made when an onset of the warped clip is 20 to 50 ms away, so the onset sounds while the stretch node still waits for the message that carries the new speed. A node that
  // applied the new tempo at the instant of the edit would play that onset at the old speed: a 35 percent faster tempo moves an onset 40 ms ahead by 14 ms. This failed with 13.6 ms.
  test("a tempo edit of +35% with the message 60 ms late lands on the grid, onset by onset", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Clicks", "audio");
    addWarped(project, track.id, 6);
    const run = await play(project, 10, {
      beats: (beat) => beat < 48 && everyBeat(beat),
      workspace: { warpStretch: await lateFactory(0.06) },
      actions: [
        {
          at: 5,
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
    report("late message", run);
    expectOnGrid(run, "late message (edit to 162 BPM 20 to 50 ms before an onset, node message 60 ms late)");
  }, 60_000);
});
