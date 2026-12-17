import { describe, expect, it } from "vitest";
import { effect } from "@audiorective/core";
import { LivePitch } from "@audiorective/analysis/live";
import { PLUCK_NOTES, pluckNote } from "../src/engine/dsp";

/**
 * A plucked string played into the tuner the rig uses (minHz 70), rendered offline: a real `AudioContext` needs an output device that a
 * headless CI machine may not have, and then `resume()` never settles.
 */
async function readPluck(note: (typeof PLUCK_NOTES)[number]) {
  const sampleRate = 48000;
  const ctx = new OfflineAudioContext(1, sampleRate * 1.2, sampleRate);
  const tuner = new LivePitch(ctx, { minHz: 70 });
  await tuner.ready;
  const samples = pluckNote(note, sampleRate);
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  const src = new AudioBufferSourceNode(ctx, { buffer });
  src.connect(tuner.input); // a dead-end tap, as in the rig
  const heard: { note: string; cents: number }[] = [];
  const stop = effect(() => {
    const r = tuner.cells.reading.value;
    if (r.voiced && r.note !== null && r.cents !== null) heard.push({ note: r.note, cents: r.cents });
  });
  src.start();
  await ctx.startRendering();
  await new Promise((resolve) => setTimeout(resolve, 100)); // the last readings are still on their way from the worklet
  stop();
  return heard;
}

describe("the tuner", () => {
  it.each(PLUCK_NOTES)("reads the plucked %s as that note, within 5 cents", async (note) => {
    const heard = await readPluck(note);
    expect(heard.length).toBeGreaterThan(0);
    // the note name never flips, and the settled reading is in tune with the string's own frequency
    expect(new Set(heard.map((h) => h.note))).toEqual(new Set([note]));
    expect(Math.abs(heard[Math.floor(heard.length / 2)]!.cents)).toBeLessThan(5);
  });
});
