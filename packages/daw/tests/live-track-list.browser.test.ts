/**
 * The track list changes while the song plays: a track is added, taken back, brought back and removed. The master is captured from the live graph.
 * One track sounds on the left channel only and the changing one on the right only, so each channel is compared with its own recording, sample for sample.
 */
import { ManualTickSource } from "@audiorective/clock";
import { WebClapHost } from "@audiorective/host/webclap";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Project, Workspace, sessionFor, type WorkspaceOptions } from "../src";
import { LiveCapture, onHeldClock, played, type Dropout } from "./helpers/live-capture";

const RATE = 48_000;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const bundle = "/@fs" + new URL("../../../apps/daw-studio/public/plugin/oxo-synth2.wclap", import.meta.url).pathname.replace(/^\/@fs/, "");
const pluginId = "com.oxo.music.oxosynth2";
/** A track that joins fades in over about 25 ms, so that a clip already under the playhead does not start with a step. */
const JOINED = 0.06;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Noise that never repeats within a song, so one short window tells where in it the playback is. */
const noise = (seconds: number, seed: number) => {
  let state = seed;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state / 0x7fffffff - 0.5) * 0.4;
  });
};
const stereo = (left: Float32Array | null, right: Float32Array | null) => {
  const silent = new Float32Array((left ?? right)!.length);
  return { sampleRate: RATE, channels: [left ?? silent, right ?? silent] };
};

async function song(build: (project: Project) => void = () => {}, options: WorkspaceOptions = {}) {
  const project = new Project({ bpm: 120 });
  const bed = noise(12, 1);
  const track = project.addTrack("Bed", "audio");
  project.addAudioClip(track.id, stereo(bed, null), 0);
  build(project);
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet, ...options });
  const capture = await LiveCapture.on(context, workspace.output);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { project, workspace, context, capture, bed, track };
}

/** Where `source` sits in `heard`: the offset of the window of `heard` that starts at `at`. */
function placeIn(source: Float32Array, heard: Float32Array, at: number): number {
  const probe = heard.subarray(at, at + 64);
  for (let offset = 0; offset < source.length - 64; offset++) {
    let same = true;
    for (let i = 0; i < 64 && same; i++) same = Math.abs(source[offset + i]! - probe[i]!) < 1e-4;
    if (same) return offset;
  }
  throw new Error("The captured sound is not in the recording.");
}
/** The largest difference between `heard` and `source` laid at `shift`, over the frames `from` to `to`, leaving out what the audio thread dropped. */
function worst(
  heard: Float32Array,
  source: Float32Array,
  shift: number,
  from: number,
  to: number,
  first: number,
  dropouts: readonly Dropout[],
): number {
  let max = 0;
  for (let i = from; i < to; i++) {
    if (dropouts.some((gap) => first + i >= gap.startFrame && first + i < gap.endFrame)) continue;
    max = Math.max(max, Math.abs(heard[i]! - (source[i + shift] ?? 0)));
  }
  return max;
}
const hold = (ms: number) => {
  for (const end = performance.now() + ms; performance.now() < end; );
};
/** Stops the page for 6 ms just before each audio source starts, after the scheduler chose its time. */
function stallSourceStarts() {
  const start = AudioBufferSourceNode.prototype.start;
  const spy = vi.spyOn(AudioBufferSourceNode.prototype, "start").mockImplementation(function (this: AudioBufferSourceNode, ...args) {
    hold(6);
    return start.apply(this, args as [number, number, number]);
  });
  cleanups.push(() => spy.mockRestore());
  return spy;
}
/** Lets the audio clock run for `ms` while the page is stopped. */
function stopPage(context: AudioContext, ms: number) {
  const end = context.currentTime + ms / 1000;
  const limit = performance.now() + 5000;
  void context.resume();
  while (context.currentTime <= end) if (performance.now() > limit) throw new Error("The audio clock did not run while the page was stopped.");
}
/** The bed has no gap after `edited` and is never louder than its recording. */
async function expectSeamless(capture: LiveCapture, edited: number) {
  const { first, data, dropouts } = await capture.stop();
  expect(
    dropouts.filter(({ endFrame }) => endFrame > edited * RATE),
    "audio that the recording lost",
  ).toEqual([]);
  let quiet = 0;
  let longest = 0;
  let loudest = 0;
  for (let i = Math.round(edited * RATE) - first; i < data[0]!.length; i++) {
    const level = Math.abs(data[0]![i]!);
    quiet = level < 1e-3 ? quiet + 1 : 0;
    longest = Math.max(longest, quiet);
    loudest = Math.max(loudest, level);
  }
  expect(longest / RATE).toBeLessThan(0.001);
  // The recording itself reaches 0.2.
  expect(loudest).toBeLessThan(0.205);
}
const firstSound = (x: Float32Array, from = 0) => x.findIndex((v, i) => i >= from && Math.abs(v) > 1e-4);
const lastSound = (x: Float32Array) => x.findLastIndex((v) => Math.abs(v) > 1e-4);

describe("the track list changes while the song plays", () => {
  test("a track added with a clip is heard from the playhead on, in time; the other track does not lose a sample", async () => {
    const { project, workspace, context, capture, bed } = await song();
    await workspace.play();
    await played(context, 400);
    const lead = noise(12, 2);
    const added = context.currentTime;
    await onHeldClock(context, async () => {
      project.edit("Add lead", () => void project.addAudioClip(project.addTrack("Lead", "audio").id, stereo(null, lead), 0));
      await workspace.flush();
    });
    expect(workspace.cells.needsSync.value).toBe(false);
    expect(workspace.player.isPlaying.value).toBe(true);
    await played(context, 700);
    const heard = await capture.stop();
    const [left, right] = heard.data as [Float32Array, Float32Array];
    const start = firstSound(left);
    // The bed's own start-up fade is over after 20 ms.
    const settled = start + RATE * 0.02;
    const shift = placeIn(bed, left, settled) - settled;
    expect(worst(left, bed, shift, settled, left.length, heard.first, heard.dropouts)).toBeLessThan(1e-6);
    const entry = firstSound(right);
    expect(entry).toBeGreaterThan(added * RATE - heard.first - 128);
    // Both recordings start at the song's beginning, so the new track is in time when it has the shift of the old one.
    expect(worst(right, lead, shift, entry + RATE * JOINED, right.length, heard.first, heard.dropouts)).toBeLessThan(1e-6);
  }, 30_000);

  test("a clip that joins is in time although the page stalls just before it starts", async () => {
    const { project, workspace, context, capture, bed } = await song();
    await workspace.play();
    await played(context, 300);
    const lead = noise(12, 7);
    const spy = stallSourceStarts();
    project.edit("Add lead", () => project.addAudioClip(project.addTrack("Lead", "audio").id, stereo(null, lead), 0));
    await workspace.flush();
    expect(spy).toHaveBeenCalled();
    await played(context, 300);
    const heard = await capture.stop();
    const [left, right] = heard.data as [Float32Array, Float32Array];
    const from = right.length - RATE * 0.1;
    expect(placeIn(lead, right, from)).toBe(placeIn(bed, left, from));
  }, 30_000);

  test("a clip at the song's start is in time although the page stalls while it is scheduled", async () => {
    const { workspace, context, capture, bed } = await song();
    stallSourceStarts();
    const start = workspace.transport.start.bind(workspace.transport);
    vi.spyOn(workspace.transport, "start").mockImplementation((when, beat) => {
      start(when, beat);
      // The transport start was 40 ms ahead: this stall ends after it, before the first clip is scheduled.
      while (context.currentTime < when! + 0.02);
    });
    await workspace.play();
    const zero = Math.round(workspace.transport.timeline.beatToTime(0) * RATE);
    await played(context, 300);
    const heard = await capture.stop();
    const left = heard.data[0]!;
    const from = left.length - RATE * 0.1;
    expect(placeIn(bed, left, from)).toBe(heard.first + from - zero);
  }, 30_000);

  test("a trim starts the new audio 40 ms ahead", async () => {
    const { project, workspace, context, track } = await song();
    await workspace.play();
    await played(context, 300);
    const started = vi.spyOn(AudioBufferSourceNode.prototype, "start");
    cleanups.push(() => started.mockRestore());
    await onHeldClock(context, async () => {
      project.resizeClip(project.tracks.find((item) => item.id === track.id)!.clips[0]!.id, { end: 11 });
      await workspace.flush();
      expect(started.mock.calls[0]![0]! - context.currentTime).toBeCloseTo(0.04, 5);
    });
  }, 30_000);

  test.each([
    ["whose refill comes 60 ms late", { refresh: 60, after: 0 }],
    ["that is followed by a 70 ms stop of the page", { refresh: 0, after: 70 }],
  ])(
    "a trim of a warped clip %s leaves no gap and is never louder",
    async (_, { refresh, after }) => {
      const ticks = new ManualTickSource();
      const every25 = () => setInterval(() => ticks.tick(), 25);
      const { project, workspace, context, capture, track } = await song(() => {}, { tickSource: ticks });
      const { id } = project.tracks.find((item) => item.id === track.id)!.clips[0]!;
      project.setClipWarp(id, { bpm: 120, mode: "repitch" });
      await workspace.flush();
      let timer = every25();
      cleanups.push(() => clearInterval(timer));
      await workspace.play();
      await played(context, 600);
      clearInterval(timer);
      const { transport } = workspace;
      const refill = transport.refresh.bind(transport);
      let refilled = 0;
      vi.spyOn(transport, "refresh").mockImplementationOnce((from) => {
        stopPage(context, refresh);
        refilled = context.currentTime;
        return refill(from);
      });
      const started = vi.spyOn(AudioBufferSourceNode.prototype, "start");
      const ramps = vi.spyOn(AudioParam.prototype, "linearRampToValueAtTime");
      cleanups.push(() => void (started.mockRestore(), ramps.mockRestore()));
      const edited = context.currentTime;
      project.resizeClip(id, { end: 11 });
      await workspace.flush();
      expect(started).not.toHaveBeenCalled();
      // The tick after the refill sends the new source, once the clock has moved.
      stopPage(context, 5);
      ticks.tick();
      stopPage(context, after);
      timer = every25();
      const fade = 0.012;
      const cut = ramps.mock.calls[0]![1] - fade;
      expect(cut - refilled).toBeGreaterThan(0.04 - 1e-5);
      // The old sound fades out and the new one in, both from the cut.
      expect(ramps.mock.calls).toEqual([0, 1].map((level) => [level, expect.closeTo(cut + fade, 5)]));
      expect(started.mock.calls[0]![0]).toBeLessThanOrEqual(cut);
      await played(context, 300);
      await expectSeamless(capture, edited);
    },
    30_000,
  );

  describe.each([
    ["60 ms before the new audio is scheduled", { refresh: 60 }],
    ["20 ms just before the new source starts", { before: 20 }],
    ["70 ms just after the new source has started", { after: 70 }],
  ])("the page is held %s", (_, { refresh = 30, before = 0, after = 0 }: { refresh?: number; before?: number; after?: number }) => {
    test.each(["split", "trim", "seek"])("a %s leaves no gap and is never louder", async (edit) => {
      const { project, workspace, context, capture, track } = await song();
      const { id } = project.tracks.find((item) => item.id === track.id)!.clips[0]!;
      await workspace.flush();
      await workspace.play();
      await played(context, 600);
      // The page's time counts only on a clock that runs steadily, and for some 20 ms after a resume it lags: the refill chooses its cut later than that.
      const { transport } = workspace;
      const refill = transport.refresh.bind(transport);
      const refreshed = vi.spyOn(transport, "refresh").mockImplementationOnce((from) => {
        stopPage(context, refresh);
        return refill(from);
      });
      const start = AudioBufferSourceNode.prototype.start;
      const started = vi.spyOn(AudioBufferSourceNode.prototype, "start").mockImplementationOnce(function (this: AudioBufferSourceNode, ...args) {
        if (before) stopPage(context, before);
        start.apply(this, args as [number, number, number]);
        if (after) stopPage(context, after);
      });
      cleanups.push(() => started.mockRestore());
      let edited = 0;
      await onHeldClock(context, async () => {
        edited = context.currentTime;
        // Far enough ahead that the longest hold leaves the second half more than the lead.
        if (edit === "split") project.splitClip(id, workspace.position + 0.14);
        else if (edit === "seek") workspace.seek(3);
        else project.resizeClip(id, { end: 11 });
        await workspace.flush();
      });
      await played(context, 300);
      expect(refreshed).toHaveBeenCalled();
      expect(started).toHaveBeenCalled();
      await expectSeamless(capture, edited);
    });
  });

  test.each([
    ["6 ms before it starts", 0.006],
    ["1 ms after its start", -0.001],
  ])(
    "a 5 ms hit added %s is heard",
    async (_, ahead) => {
      let hits = "";
      const { project, workspace, context, capture } = await song((project) => {
        hits = project.addTrack("Hits", "audio").id;
      });
      await workspace.play();
      await played(context, 300);
      // The edit and its refill see one clock time, however slow the page is.
      const now = context.currentTime;
      Object.defineProperty(context, "currentTime", { configurable: true, get: () => now });
      project.addAudioClip(hits, stereo(null, new Float32Array(RATE * 0.005).fill(0.25)), workspace.position + ahead);
      await workspace.flush();
      Reflect.deleteProperty(context, "currentTime");
      await played(context, 300);
      const { data } = await capture.stop();
      expect(Math.max(...data[1]!)).toBeGreaterThan(0.2);
    },
    30_000,
  );

  test("a transport stop right after a seek ends the sound", async () => {
    const { workspace, context, capture } = await song();
    await workspace.play();
    await played(context, 300);
    workspace.seek(3);
    workspace.transport.stop();
    const stopped = context.currentTime;
    await played(context, 300);
    const { first, data } = await capture.stop();
    expect(first + lastSound(data[0]!)).toBeLessThan((stopped + 0.1) * RATE);
  }, 30_000);

  test("undo, redo and removing the track keep the song playing; the track fades out and leaves nothing behind", async () => {
    const lead = noise(12, 3);
    const { project, workspace, context, capture, bed } = await song();
    await workspace.play();
    await played(context, 200);
    const held = async (edit: () => void) => {
      await onHeldClock(context, async () => {
        edit();
        await workspace.flush();
      });
    };
    let id = "";
    await held(() =>
      project.edit("Add lead", () => {
        id = project.addTrack("Lead", "audio").id;
        project.addAudioClip(id, stereo(null, lead), 0);
      }),
    );
    await played(context, 300);
    await held(() => void project.undo());
    expect(workspace.trackMixerOutput(id)).toBeUndefined();
    await played(context, 200);
    const quiet = context.currentTime;
    await played(context, 100);
    const back = context.currentTime;
    await held(() => void project.redo());
    await played(context, 300);
    await held(() => project.removeTrack(id));
    const gone = context.currentTime;
    await played(context, 300);
    expect(workspace.cells.needsSync.value).toBe(false);
    expect(workspace.player.isPlaying.value).toBe(true);
    const heard = await capture.stop();
    const [left, right] = heard.data as [Float32Array, Float32Array];
    const settled = firstSound(left) + RATE * 0.02;
    const shift = placeIn(bed, left, settled) - settled;
    expect(worst(left, bed, shift, settled, left.length, heard.first, heard.dropouts)).toBeLessThan(1e-6);
    const frame = (time: number) => Math.round(time * RATE) - heard.first;
    expect(right.subarray(frame(quiet), frame(back)).every((v) => v === 0)).toBe(true);
    const again = firstSound(right, frame(back));
    expect(worst(right, lead, shift, again + RATE * JOINED, frame(gone) - RATE * 0.05, heard.first, heard.dropouts)).toBeLessThan(1e-6);
    expect(lastSound(right)).toBeLessThan(frame(gone) + RATE * 0.1);
  }, 30_000);

  test("taking a removed track back before its fade ends brings it back sounding", async () => {
    const lead = noise(12, 4);
    let id = "";
    const { project, workspace, context, capture } = await song((project) => {
      id = project.addTrack("Lead", "audio").id;
      project.addAudioClip(id, stereo(null, lead), 0);
    });
    await workspace.play();
    await played(context, 200);
    await onHeldClock(context, async () => {
      project.edit("Remove lead", () => project.removeTrack(id));
      await workspace.flush();
      project.undo();
      await workspace.flush();
    });
    await played(context, 400);
    const heard = await capture.stop();
    const right = heard.data[1]!;
    const tail = right.length - RATE * 0.1;
    const shift = placeIn(lead, right, tail) - tail;
    expect(worst(right, lead, shift, tail, right.length, heard.first, heard.dropouts)).toBeLessThan(1e-6);
    expect(workspace.trackMixerOutput(id)).toBeDefined();
  }, 30_000);

  test("Session clips of the other tracks play on through an add and a remove, and the new track's slot launches", async () => {
    let scene = "";
    const { project, workspace, context, track } = await song((project) => {
      const session = sessionFor(project);
      scene = session.addScene({ name: "One" }).id;
      session.setAudioClip({ trackId: project.tracks[0]!.id, sceneId: scene }, stereo(noise(2, 5), null));
    });
    const launcher = workspace.cells.session.value;
    launcher.launchScene(0, { quantize: "none" });
    await workspace.play();
    await played(context, 200);
    const clip = launcher.tracks[track.id]!.clips[0]!;
    const startedAt = clip.startedAt.value;
    expect(clip.playing.value).toBe(true);
    const added = project.edit("Add pad", () => {
      const pad = project.addTrack("Pad", "audio");
      sessionFor(project).setAudioClip({ trackId: pad.id, sceneId: scene }, stereo(null, noise(2, 6)));
      return pad.id;
    });
    await workspace.flush();
    expect(workspace.cells.session.value).toBe(launcher);
    expect(clip.startedAt.value).toBe(startedAt);
    launcher.tracks[added]!.clips[0]!.launch({ quantize: "none" });
    await played(context, 250);
    expect(launcher.playing.value.map((item) => item.track.name)).toEqual([track.id, added]);
    project.removeTrack(added);
    await workspace.flush();
    await played(context, 200);
    expect(Object.keys(launcher.tracks)).toEqual([track.id]);
    expect(clip.startedAt.value).toBe(startedAt);
    expect(clip.playing.value).toBe(true);
  }, 30_000);

  test("a new MIDI track plays its notes from the next one on, beside a new bus with an effect", async () => {
    const { project, workspace, context, capture } = await song();
    await workspace.play();
    await played(context, 200);
    const id = project.edit("Add keys", () => {
      const keys = project.addTrack("Keys", "midi", { pan: 1 });
      const tone = Float32Array.from({ length: RATE }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE));
      project.setTrackSampler(keys.id, { zones: [{ audio: { sampleRate: RATE, channels: [tone] }, rootNote: 60 }] });
      project.addMidiClip(
        keys.id,
        { duration: 16, notes: Array.from({ length: 32 }, (_, i) => ({ pitch: 60, start: i / 2, duration: 0.25, velocity: 0.8 })) },
        0,
      );
      const bus = project.addTrack("Room", "bus", { busRole: "effect" });
      project.setTrackEffects(bus.id, [{ id: "eq", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 4000, q: 0.7 }]);
      project.setTrackRouting(keys.id, { outputBusId: null, sends: [{ busId: bus.id, gain: 0.5 }] });
      return keys.id;
    });
    await workspace.flush();
    expect(workspace.cells.needsSync.value).toBe(false);
    await played(context, 700);
    const heard = await capture.stop();
    const right = heard.data[1]!;
    // A note every quarter second: at least two whole ones were heard, with their gaps.
    expect(Math.max(...right)).toBeGreaterThan(0.1);
    expect(workspace.trackMixerOutput(id)).toBeDefined();
  }, 30_000);

  test("a track whose plug-in does not load leaves the song playing, also from the next start", async () => {
    const { project, workspace, context, capture } = await song();
    await workspace.play();
    project.edit("Add synth", () => {
      const { id } = project.addTrack("Synth", "midi");
      project.addDevice(id, { kind: "webclap", pluginId: "gone", name: "Gone", vendor: "t", version: "1", bundleUrl: "/no-such-plugin.wasm" });
    });
    await workspace.flush();
    expect(workspace.cells.warningEntries.value.map(({ code }) => code)).toContain("device.load-failed");
    expect(workspace.player.isPlaying.value).toBe(true);
    workspace.stop();
    await workspace.play();
    const restarted = context.currentTime;
    await played(context, 300);
    const { first, data } = await capture.stop();
    expect(firstSound(data[0]!, Math.round(restarted * RATE) - first + 4800), "the bed sounds again").toBeGreaterThan(0);
  });

  test("tracks, buses and groups join and leave without a step in the sound", async () => {
    const { project, workspace, context, capture } = await song();
    const level = { sampleRate: RATE, channels: [new Float32Array(RATE * 12), new Float32Array(RATE * 12).fill(0.2)] };
    project.removeTrack(project.tracks[0]!.id);
    const held = project.addTrack("Held", "audio");
    project.addAudioClip(held.id, level, 0);
    await workspace.flush();
    await workspace.play();
    await played(context, 300);
    const edits: Array<[string, () => void]> = [
      ["a track joins", () => void project.addAudioClip(project.addTrack("Second", "audio").id, level, 0)],
      ["a track leaves", () => project.removeTrack(project.tracks.find(({ name }) => name === "Second")!.id)],
      [
        "a bus joins with a send",
        () => {
          const bus = project.addTrack("Return", "bus", { busRole: "effect" });
          project.setTrackRouting(held.id, { outputBusId: null, sends: [{ busId: bus.id, gain: 1 }] });
        },
      ],
      ["the bus leaves", () => project.removeTrack(project.tracks.find(({ kind }) => kind === "bus")!.id)],
      [
        "a group joins with a track of its own",
        () => {
          const group = project.addTrack("Group", "bus");
          const child = project.addTrack("Child", "audio");
          project.addAudioClip(child.id, level, 0);
          project.setTrackRouting(child.id, { outputBusId: group.id, sends: [] });
        },
      ],
      [
        "the group leaves with its track",
        () => {
          for (const { id, name } of project.tracks) if (name !== "Held") project.removeTrack(id);
        },
      ],
    ];
    const times: number[] = [];
    for (const [name, edit] of edits) {
      times.push(context.currentTime);
      await onHeldClock(context, async () => {
        project.edit(name, edit);
        await workspace.flush();
      });
      await played(context, 300);
    }
    times.push(context.currentTime);
    const { first, data, dropouts } = await capture.stop();
    const right = data[1]!;
    const at = (time: number) => Math.min(right.length, Math.max(1, Math.round(time * RATE) - first));
    const steps = edits.map(([name], k) => {
      let largest = 0;
      for (let i = at(times[k]!); i < at(times[k + 1]!); i++)
        if (!dropouts.some((gap) => first + i >= gap.startFrame - 1 && first + i <= gap.endFrame + 1))
          largest = Math.max(largest, Math.abs(right[i]! - right[i - 1]!));
      return `${name}: ${largest < 0.005 ? "smooth" : largest.toFixed(3)}`;
    });
    const settled = edits.map((_, k) => Math.round(right[at(times[k + 1]!) - 2400]! * 10) / 10);
    expect(settled, "each edit is heard").toEqual([0.4, 0.2, 0.4, 0.2, 0.4, 0.2]);
    expect(steps).toEqual(edits.map(([name]) => `${name}: smooth`));
  });

  test("a track that leaves lets go of the notes it shared with a linked clip", async () => {
    const zone = { id: "z", name: "z", audio: stereo(noise(1, 3), null), rootNote: 60, lowNote: 0, highNote: 127, release: 0.02, volume: 1 };
    const { project, workspace, context } = await song((project) => {
      const [a, b] = ["A", "B"].map((name) => project.addTrack(name, "midi").id) as [string, string];
      project.setTrackSampler(a, { zones: [zone] });
      project.setTrackSampler(b, { zones: [{ ...zone, id: "y" }] });
      const clip = project.addMidiClip(a, { duration: 16, notes: [{ pitch: 60, start: 0, duration: 16, velocity: 1 }] }, 0);
      project.duplicateClip(clip.id, 0, { trackId: b, linked: true });
    });
    await workspace.play();
    await played(context, 200);
    project.removeTrack(project.tracks.find(({ name }) => name === "B")!.id);
    await workspace.flush();
    await played(context, 300); // its fade is over and its sampler gone
    const [clip] = project.tracks.find(({ name }) => name === "A")!.clips;
    if (clip?.kind !== "midi") throw new Error("A has its clip.");
    clip.midi.setNotes([{ pitch: 64, start: 0, duration: 16, velocity: 1 }]);
    await workspace.flush();
    expect(workspace.player.isPlaying.value).toBe(true);
  });

  test("a plug-in track that joins gets the bend range of every channel its earlier notes used", async () => {
    const { project, workspace, context } = await song();
    const sent: Array<{ data: Uint8Array; withdrawn: boolean }> = [];
    const { scheduleMidi } = WebClapHost.prototype;
    const spy = vi.spyOn(WebClapHost.prototype, "scheduleMidi").mockImplementation(function (this: WebClapHost, ...args) {
      const handle = scheduleMidi.apply(this, args);
      const message = { data: args[0] as Uint8Array, withdrawn: false };
      sent.push(message);
      const cancel = handle.cancel.bind(handle);
      handle.cancel = (...at) => {
        message.withdrawn = true;
        cancel(...at);
      };
      return handle;
    });
    cleanups.push(() => spy.mockRestore());
    await workspace.play();
    await played(context, 900);
    project.edit("Add synth", () => {
      const { id } = project.addTrack("Synth", "midi");
      project.addDevice(id, { kind: "webclap", pluginId, name: "Oxo Synth2", vendor: "t", version: "1", bundleUrl: bundle });
      // one bent note a quarter of a beat: the channels take turns, all of them before the playhead
      const notes = Array.from({ length: 64 }, (_, i) => ({ pitch: 60, start: i / 4, duration: 0.25, velocity: 0.8, detune: 50 }));
      project.addMidiClip(id, { duration: 16, notes }, 0);
    });
    await workspace.flush();
    // an edit in the same moment fills the look-ahead again and withdraws what was queued for now
    project.edit("Add more", () => project.addAudioClip(project.addTrack("More", "audio").id, stereo(noise(4, 4), null), 0));
    await workspace.flush();
    await played(context, 1200);
    const heard = sent.filter(({ withdrawn }) => !withdrawn).map(({ data }) => data);
    const kinds = (status: number, test: (data: Uint8Array) => boolean = () => true) =>
      new Set(heard.filter((data) => (data[0]! & 0xf0) === status && test(data)).map((data) => data[0]! & 0xf));
    const bent = kinds(0xe0);
    const ranged = kinds(0xb0, (data) => data[1] === 101 && data[2] === 0);
    expect(bent.size).toBeGreaterThan(1);
    expect([...bent].filter((channel) => !ranged.has(channel))).toEqual([]);
  });
});
