import { ManualTickSource, type Click } from "@audiorective/clock";
import type { SoundFactory } from "@audiorective/core";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, sessionFor, type WorkspaceOptions } from "../src";

const RATE = 48_000;
const QUANTUM = 128;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const click: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { frequency: 1000 });
  const gain = new GainNode(context, { gain: 0.5 });
  osc.connect(gain);
  return { output: gain, sources: [osc], duration: 0.02 };
};

// 4/4 to beat 8, 3/4 to beat 17, then 6/8 (three quarter beats a bar). Bar lines (bar numbers from 0): 0, 4, 8, 11, 14, 17, 20, 23.
const SONG = [
  { beat: 8, numerator: 3, denominator: 4 },
  { beat: 17, numerator: 6, denominator: 8 },
] as const;

/** A song with a Session MIDI clip (two bars of a click) in scene 0 and an arrangement MIDI clip that keeps the transport busy. */
function song(bpm = 120) {
  const project = new Project({ bpm, signature: [4, 4] });
  project.setTimeSignatureChanges(SONG);
  const track = project.addTrack("Drums", "midi");
  project.addMidiClip(track.id, { duration: 60, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 0.25 }] }, 0);
  const session = sessionFor(project);
  const scene = session.addScene();
  session.setMidiClip({ trackId: track.id, sceneId: scene.id }, { duration: 8, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 0.25 }] });
  cleanups.push(() => project.dispose());
  return { project, track, instruments: { [track.id]: { sound: click } } };
}

type Step = { at: number; run: (workspace: Workspace) => void };

/** Offline render, the transport ticking every 25 ms as live; `actions` run at their audio second, `probe` at every tick. */
async function drive(
  project: Project,
  seconds: number,
  actions: Step[],
  probe: (workspace: Workspace, time: number) => void,
  options: WorkspaceOptions = {},
  setup: (workspace: Workspace) => void = () => {},
) {
  const frames = Math.round(seconds * RATE);
  const context = new OfflineAudioContext(2, frames, RATE);
  const ticks = new ManualTickSource();
  const workspace = await Workspace.create(context as unknown as AudioContext, project, {
    destination: context.destination,
    tickSource: ticks,
    workletUrl: worklet,
    ...options,
  });
  setup(workspace);
  const pending = [...actions].sort((a, b) => a.at - b.at);
  await workspace.play();
  ticks.tick();
  await workspace.renderSettled();
  let index = 1;
  let previous = 0;
  const next = () => {
    previous = Math.max(Math.ceil((index++ * 0.025 * RATE) / QUANTUM) * QUANTUM, previous + QUANTUM);
    return previous < frames ? previous : undefined;
  };
  let stop = next();
  let suspended = stop === undefined ? undefined : context.suspend((stop - QUANTUM / 2) / RATE);
  const rendering = context.startRendering();
  while (stop !== undefined && suspended) {
    await suspended;
    while (pending.length && pending[0]!.at <= stop / RATE) pending.shift()!.run(workspace);
    probe(workspace, stop / RATE);
    ticks.tick();
    await workspace.renderSettled();
    stop = next();
    suspended = stop === undefined ? undefined : context.suspend((stop - QUANTUM / 2) / RATE);
    await context.resume();
  }
  await rendering;
  workspace.dispose();
}

const metronome = (workspace: Workspace, into: Click[], pulse?: "beat" | "compound") =>
  workspace.transport.attach({
    schedule(window) {
      into.push(...workspace.transport.clicks(window, { pulse }));
    },
  });

describe("the Workspace counts bars through the song's time signatures", () => {
  test("bar and beat in the bar at the playhead follow 4/4, 3/4 and 6/8", async () => {
    const { project, instruments } = song();
    const seen = new Map<number, { numerator: number; denominator: number; first: number; last: number }>();
    await drive(
      project,
      11,
      [],
      (workspace) => {
        const beat = workspace.transport.beat;
        const reading = workspace.transport.bars.barAt(beat);
        const truth = project.meterMap.beatToBar(beat);
        // the Project's own map agrees with the clock's at every position
        expect(reading.bar).toBe(truth.bar - 1);
        expect(reading.beatInBar).toBeCloseTo(truth.beatInBar, 9);
        const entry = seen.get(reading.bar);
        if (entry) entry.last = beat;
        else seen.set(reading.bar, { numerator: reading.numerator, denominator: reading.denominator, first: beat, last: beat });
      },
      { instruments },
    );
    const bars = [...seen.keys()];
    expect(bars).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect([...seen.values()].map((s) => [s.numerator, s.denominator])).toEqual([
      [4, 4],
      [4, 4],
      [3, 4],
      [3, 4],
      [3, 4],
      [6, 8],
      [6, 8],
    ]);
    // bars start where the map says (beat 8 is bar 2, beat 17 is bar 5)
    expect(seen.get(2)!.first).toBeGreaterThanOrEqual(8);
    expect(seen.get(5)!.first).toBeGreaterThanOrEqual(17);
    expect(seen.get(4)!.last).toBeLessThan(17);
  }, 60_000);

  test("a metronome on transport.clicks accents every downbeat of the map at its exact audio time, across a tempo change", async () => {
    const { project, instruments } = song(120);
    project.setTempoChanges([{ beat: 6, bpm: 90 }]);
    const clicks: Click[] = [];
    await drive(
      project,
      18,
      [],
      () => {},
      { instruments },
      (workspace) => {
        metronome(workspace, clicks);
      },
    );
    expect(clicks.length).toBeGreaterThan(20);
    // every click is handed out once, in order, and its time is the transport's time for its beat
    expect(clicks.map((c) => c.beat)).toEqual([...new Set(clicks.map((c) => c.beat))]);
    const downbeats = clicks.filter((c) => c.downbeat);
    expect(downbeats.slice(0, 6).map((c) => [c.bar, c.beat])).toEqual([
      [0, 0],
      [1, 4],
      [2, 8],
      [3, 11],
      [4, 14],
      [5, 17],
    ]);
    // the spacing is the Project's tempo map: beats 4 -> 8 cross the step at beat 6
    const gap = (a: number, b: number) => clicks.find((c) => c.beat === b)!.when - clicks.find((c) => c.beat === a)!.when;
    expect(gap(4, 8)).toBeCloseTo(project.tempoMap.beatToSeconds(8) - project.tempoMap.beatToSeconds(4), 6);
    // 3/4 bars have three clicks, the 6/8 bar six eighth-note pulses (half a quarter beat apart)
    expect(clicks.filter((c) => c.bar === 3).map((c) => c.pulse)).toEqual([0, 1, 2]);
    expect(clicks.filter((c) => c.bar === 5).map((c) => c.beat)).toEqual([17, 17.5, 18, 18.5, 19, 19.5]);
  }, 60_000);

  test("a Session clip launched with the default bar quantization lands on the next bar line of the map", async () => {
    const { project, track, instruments } = song();
    const landed: Array<[number, number]> = [];
    const launch = (beat: number): Step => ({
      at: beat / 2 + 0.2, // the transport started about 0.1 s in: close enough, the assertion reads the beat it saw
      run: (workspace) => {
        const clip = workspace.cells.session.value.tracks[track.id]!.clips[0]!;
        const at = workspace.transport.beat;
        clip.launch();
        landed.push([at, workspace.cells.session.value.tracks[track.id]!.queued.value!.beat!]);
        // stop it again so the next launch queues instead of replacing a playing clip
        workspace.cells.session.value.tracks[track.id]!.stop({ quantize: "none" });
      },
    });
    await drive(project, 12, [launch(1), launch(9), launch(14.5), launch(18.2)], () => {}, { instruments });
    const map = project.meterMap;
    expect(landed.map(([beat, line]) => line)).toEqual([4, 11, 17, 20]);
    for (const [beat, line] of landed) expect(line).toBe(map.ceilToBar(beat));
  }, 60_000);

  test("looping across a change and seeking keep the bar count in step with the song", async () => {
    const { project, instruments } = song();
    project.setTempoChanges([]);
    const checks: Array<{ transport: number; song: number; bar: number; beatInBar: number }> = [];
    const probe = (workspace: Workspace) => {
      const transport = workspace.transport.beat;
      const songBeat = project.tempoMap.secondsToBeat(workspace.position);
      const reading = workspace.transport.bars.barAt(transport);
      checks.push({ transport, song: songBeat, bar: reading.bar, beatInBar: reading.beatInBar });
      const truth = project.meterMap.beatToBar(songBeat);
      // the bar at the playhead is the bar of the song beat it plays, before and after the wrap
      expect(reading.bar).toBe(truth.bar - 1);
      expect(Math.abs(reading.beatInBar - truth.beatInBar)).toBeLessThan(0.01);
    };
    // loop beats 4..14: 4/4, then 3/4 bars. Play from the start; the transport passes beat 14 and wraps to 4
    await drive(project, 14, [], probe, { instruments }, (workspace) => {
      workspace.loop.setRegion({ startBeat: 4, endBeat: 14 });
      workspace.loop.setEnabled(true);
    });
    expect(Math.max(...checks.map((c) => c.transport))).toBeGreaterThan(14.5);
    expect(checks.some((c) => c.transport > 14.5 && c.song < 14 && c.bar >= 1)).toBe(true);
    // seek into the middle of the 3/4 region while playing
    const seeks: number[] = [];
    await drive(
      project,
      4,
      [{ at: 1, run: (workspace) => workspace.seek(project.tempoMap.beatToSeconds(9)) }],
      (workspace, time) => {
        if (time > 1.3) seeks.push(workspace.transport.bars.barAt(workspace.transport.beat).bar);
      },
      { instruments },
    );
    expect(new Set(seeks.filter((_, i) => i < 4))).toEqual(new Set([2]));
  }, 60_000);

  test("a quantized launch after a loop wrap lands on a transport beat that plays a bar line", async () => {
    const { project, track, instruments } = song();
    const result: Array<[number, number]> = [];
    await drive(
      project,
      11,
      [
        {
          at: 8.5, // the loop 4..14 wraps at transport beat 14 (~7.1 s); this is transport beat ~16.5, song beat ~6.5
          run: (workspace) => {
            const beat = workspace.transport.beat;
            workspace.cells.session.value.tracks[track.id]!.clips[0]!.launch();
            result.push([beat, workspace.cells.session.value.tracks[track.id]!.queued.value!.beat!]);
          },
        },
      ],
      () => {},
      { instruments },
      (workspace) => {
        workspace.loop.setRegion({ startBeat: 4, endBeat: 14 });
        workspace.loop.setEnabled(true);
      },
    );
    const [beat, line] = result[0]!;
    expect(beat).toBeGreaterThan(15);
    // song beat 8 is the next bar line after song beat ~6.5; the transport reaches it (line - beat) later
    const songBeat = 4 + (beat - 14);
    expect(line - beat).toBeCloseTo(project.meterMap.ceilToBar(songBeat) - songBeat, 6);
  }, 60_000);

  test("a time signature edit while playing is followed without a restart", async () => {
    const { project, track, instruments } = song();
    const clicks: Click[] = [];
    const states: string[] = [];
    await drive(
      project,
      10,
      [{ at: 1.3, run: () => project.setTimeSignatureChanges([{ beat: 6, numerator: 3, denominator: 4 }]) }],
      (workspace) => states.push(workspace.transport.state.value),
      { instruments },
      (workspace) => metronome(workspace, clicks),
    );
    expect(new Set(states)).toEqual(new Set(["playing"]));
    // under the new map beat 6 starts a 3/4 bar; clicks handed out after the edit follow it
    const downbeats = clicks.filter((c) => c.downbeat && c.beat >= 6).map((c) => c.beat);
    expect(downbeats.slice(0, 3)).toEqual([6, 9, 12]);
    void track;
  }, 60_000);

  test("a song with one signature counts bars as before", async () => {
    const project = new Project({ bpm: 120, signature: [3, 4] });
    const track = project.addTrack("Drums", "midi");
    project.addMidiClip(track.id, { duration: 20, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 0.25 }] }, 0);
    cleanups.push(() => project.dispose());
    const clicks: Click[] = [];
    let lines: Array<[number, number]> = [];
    await drive(
      project,
      6,
      [],
      (workspace) => {
        const reading = workspace.transport.bars.barAt(9.5);
        lines = [[reading.bar, workspace.transport.bars.ceilToBar(4.2)]];
      },
      { instruments: { [track.id]: { sound: click } } },
      (workspace) => metronome(workspace, clicks),
    );
    expect(lines).toEqual([[3, 6]]);
    expect(
      clicks
        .filter((c) => c.downbeat)
        .map((c) => c.beat)
        .slice(0, 3),
    ).toEqual([0, 3, 6]);
    expect(clicks.slice(0, 4).map((c) => c.pulses)).toEqual([3, 3, 3, 3]);
  }, 60_000);
});
