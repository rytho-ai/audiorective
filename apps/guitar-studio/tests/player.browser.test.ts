import { expect, it } from "vitest";
import { ManualTickSource } from "@audiorective/clock";
import { StudioStrings } from "../src/studio/audio-strings";
import { StudioPlayer, type PlayedNote } from "../src/studio/player";

function setup() {
  const context = { currentTime: 10 };
  const tickSource = new ManualTickSource();
  const notes: PlayedNote[] = [];
  const pitches: { string: number; fret: number; when?: number }[] = [];
  const strings = { pluck: () => {}, pitch: (string: number, fret: number, when?: number) => void pitches.push({ string, fret, when }) };
  const player = new StudioPlayer(context, strings, { tickSource });
  player.onNote = (note) => notes.push(note);
  const run = (seconds: number, step = 0.02) => {
    for (const end = context.currentTime + seconds; context.currentTime < end; context.currentTime += step) tickSource.tick();
  };
  return { context, player, notes, pitches, run };
}
const from = (notes: PlayedNote[], start: number) => notes.map((note) => note.when - start);

it("plays the demo on even eighths, and a stall does not move the grid", () => {
  const { context, player, notes, pitches, run } = setup();
  player.demo();
  run(1);
  context.currentTime += 0.2; // the page was busy
  run(4);
  from(notes, 10).forEach((time, step) => expect(time).toBeCloseTo(step * 0.295, 6));
  expect(notes.length).toBeGreaterThan(16);
  expect(notes[0].velocity).toBe(0.92);
  expect(pitches[0].when).toBeCloseTo(notes[12].when + 0.115, 6);
  player.dispose();
});

it("repeats a recorded loop once per pass at its own length", () => {
  const { player, notes, run } = setup();
  player.loop(
    [
      { time: 0, string: 0, fret: 0, velocity: 1 },
      { time: 0.31, string: 1, fret: 2, velocity: 0.5 },
    ],
    0.8,
  );
  run(2.35);
  const expected = [0, 0.31, 0.8, 1.11, 1.6, 1.91];
  expect(notes.length).toBeGreaterThanOrEqual(expected.length);
  expected.forEach((time, i) => expect(notes[i].when - 10).toBeCloseTo(time, 6));
  const count = notes.length;
  player.stop();
  run(2);
  expect(notes.length).toBe(count);
  expect(player.mode.value).toBe("idle");
  player.dispose();
});

it("leads the rhythm round in with two beats and stops after sixteen", () => {
  const { player, notes, run } = setup();
  player.round();
  expect(player.beatAt(10)).toBeCloseTo(-2, 6);
  run(14);
  expect(notes).toHaveLength(18);
  from(notes, 10).forEach((time, i) => expect(time).toBeCloseTo(i * 0.65, 6));
  expect([notes[0], notes[2], notes[6], notes[10], notes[14]].map((note) => note.chord)).toEqual(["Em", "Em", "C", "G", "D"]);
  expect(player.beatAt(notes[2].when)).toBeCloseTo(0, 6);
  player.dispose();
});

it("starts a queued pluck on its own sample, and a mute drops the ones still waiting", async () => {
  const render = async (muted: boolean) => {
    const ctx = new OfflineAudioContext(1, 48000, 48000);
    await StudioStrings.load(ctx);
    const strings = new StudioStrings(ctx);
    await strings.settled();
    strings.outputs[2].connect(ctx.destination);
    // Out of order, and not on a 128-sample block.
    strings.send({ kind: "pluck", string: 2, hz: 220, velocity: 1, when: 24111 / 48000 });
    strings.send({ kind: "pluck", string: 2, hz: 220, velocity: 1, when: 9001 / 48000 });
    if (muted) strings.send({ kind: "mute" });
    await new Promise((resolve) => setTimeout(resolve, 50)); // let the messages reach the processor
    return (await ctx.startRendering()).getChannelData(0);
  };
  const sound = await render(false);
  const onset = sound.findIndex((sample) => sample !== 0);
  expect(Math.abs(onset - 9001)).toBeLessThanOrEqual(2);
  const peak = (start: number) => Math.max(...sound.subarray(start, start + 480).map(Math.abs));
  expect(peak(24111)).toBeGreaterThan(peak(23600) * 1.05);
  expect((await render(true)).every((sample) => sample === 0)).toBe(true);
});

it("changes the ringing strings with the pickup setup and couples the open strings", async () => {
  const render = async (value: number) => {
    const ctx = new OfflineAudioContext(2, 16000, 44100);
    await StudioStrings.load(ctx);
    const voice = new StudioStrings(ctx);
    await voice.settled();
    const pair = ctx.createChannelMerger(2);
    voice.outputs[1].connect(pair, 0, 0);
    voice.outputs[0].connect(pair, 0, 1);
    pair.connect(ctx.destination);
    voice.send({ kind: "set", key: "voicing", value });
    voice.send({ kind: "pluck", string: 1, hz: 110, velocity: 0.8, when: 0.01 });
    // Let the port deliver the pluck before offline rendering advances the entire block.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const audio = await ctx.startRendering();
    const picked = audio.getChannelData(0),
      other = audio.getChannelData(1);
    expect(picked.every(Number.isFinite)).toBe(true);
    expect(Math.max(...other.map(Math.abs))).toBeGreaterThan(0.00001);
    return picked;
  };
  const hollow = await render(0),
    clean = await render(0.5),
    edge = await render(1);
  const difference = (a: Float32Array, b: Float32Array) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
  expect(difference(hollow, clean)).toBeGreaterThan(0.02);
  expect(difference(edge, clean)).toBeGreaterThan(0.02);
});
