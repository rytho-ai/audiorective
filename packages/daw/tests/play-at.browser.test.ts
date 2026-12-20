import { ManualTickSource, countInClicks } from "@audiorective/clock";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Project, Workspace } from "../src";
import { SamplerSink } from "../src/midi-sink";

/** `Workspace.play({ at })`: the transport starts at an AudioContext time to the sample, so a count-in placed against that time ends one beat before the first note. */
const RATE = 48_000;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function sine(): AudioBuffer {
  const buffer = new AudioBuffer({ length: RATE, sampleRate: RATE, numberOfChannels: 1 });
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.sin((2 * Math.PI * 440 * i) / RATE);
  return buffer;
}

/** A 120 BPM song with one note at beat 0 and one at beat 2, played through the built-in sampler on an offline context. */
async function open() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  project.addMidiClip(
    track.id,
    {
      duration: 8,
      notes: [{ pitch: 69, velocity: 1, start: 0, duration: 1 }],
    },
    0,
  );
  const context = new OfflineAudioContext(2, RATE * 6, RATE);
  const ticks = new ManualTickSource();
  const workspace = await Workspace.create(context as unknown as AudioContext, project, {
    destination: context.destination,
    tickSource: ticks,
    workletUrl: worklet,
    instruments: { [track.id]: { sound: sine(), rootNote: 69 } },
  });
  cleanups.push(() => {
    workspace.dispose();
    project.dispose();
  });
  const onsets: number[] = [];
  const original = SamplerSink.prototype.scheduleMidi;
  vi.spyOn(SamplerSink.prototype, "scheduleMidi").mockImplementation(function (this: SamplerSink, data, when, note) {
    if ((data[0] & 0xf0) === 0x90 && data[2] > 0) onsets.push(when);
    return original.call(this, data, when, note);
  });
  return { workspace, ticks, onsets };
}

describe("Workspace.play({ at })", () => {
  test("the first note is scheduled at exactly the start time and the count-in ends one beat before it", async () => {
    const { workspace, ticks, onsets } = await open();
    // inside the first look-ahead window, so the note is scheduled by the first tick
    const at = 0.0734567;
    await workspace.play({ at });
    ticks.tick();
    await workspace.renderSettled();
    expect(onsets[0]).toBe(at);
    const clicks = countInClicks(workspace.clock.bars, 0, { when: at, bpm: 120, pulse: "beat" });
    expect(clicks).toHaveLength(4);
    expect(clicks[clicks.length - 1]!.when).toBe(at - 0.5);
    expect(clicks.map((c) => c.when)).toEqual([at - 2, at - 1.5, at - 1, at - 0.5]);
    // the transport reports playing straight away, with the position held until `at`
    expect(workspace.player.isPlaying.value).toBe(true);
    expect(workspace.position).toBe(0);
  });

  test("a start time that has already passed starts as soon as possible, like a plain play()", async () => {
    const { workspace, ticks, onsets } = await open();
    await workspace.play({ at: -5 });
    ticks.tick();
    await workspace.renderSettled();
    // an offline context has no lead: the soonest start is now, 0 s
    expect(onsets[0]).toBe(0);
  });

  test("a start time that is not a finite number is rejected", async () => {
    const { workspace } = await open();
    await expect(workspace.play({ at: Number.NaN })).rejects.toThrow(RangeError);
  });
});
