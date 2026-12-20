/**
 * Natural vibrato, measured on an offline render of a sine through a flute part: it starts after its delay, and a note with
 * its own curve, a bend mark, a short length or the song switch off has none.
 */
import { expect, test } from "vitest";
import { INSTRUMENTS } from "@audiorective/score";
import { HZ, pitchHz, renderProject } from "./render-helpers";
import { instrumentSong } from "./timbre.helpers";

const cents = (hz: number, ref: number) => 1200 * Math.log2(hz / ref);

async function render(
  instrument: Parameters<typeof instrumentSong>[0],
  notes: Parameters<typeof instrumentSong>[1],
  options: Parameters<typeof instrumentSong>[2],
  seconds: number,
) {
  const { project } = await instrumentSong(instrument, notes, options);
  return { channel: await renderProject(project, seconds) };
}

test("natural vibrato starts after its delay, and a note with its own curve, a held bend curve, a short length or the switch off has none", async () => {
  const notes = [
    { start: 0, duration: 8 }, // A: 4 s, nothing written: the default
    {
      start: 10,
      duration: 8,
      expression: {
        pitch: [
          { time: 0, value: 0 },
          { time: 8, value: 0 },
        ],
      },
    }, // B: its own (flat) curve
    { start: 20, duration: 1 }, // C: half a second: too short
    {
      start: 24,
      duration: 8,
      expression: {
        pitch: [
          { time: 0, value: 0 },
          { time: 0.25, value: 100 },
          { time: 8, value: 100 },
        ],
      },
    }, // D: a bend curve of its own (what a bend mark writes; a flute takes no guitar mark)
  ];
  const wobble = (channel: Float32Array, from: number, to: number) => {
    const track: number[] = [];
    for (let t = from; t < to; t += 0.01) track.push(cents(pitchHz(channel, t, t + 0.04, 300, 700), HZ));
    return track;
  };
  const span = (track: number[]) => (Math.max(...track) - Math.min(...track)) / 2;
  const on = await render("flute", notes, { sampler: "sine" }, 28.2);
  const off = await render("flute", notes.slice(0, 1), { sampler: "sine", setup: ({ settings }) => settings({ naturalVibrato: false }) }, 4.2);
  const flute = INSTRUMENTS.flute.vibrato!;
  const result = {
    aBeforeDelayCents: +span(wobble(on.channel, 0.02, flute.delay - 0.045)).toFixed(2),
    aAfterRampCents: +span(wobble(on.channel, flute.delay + flute.ramp + 0.2, 3.8)).toFixed(2),
    aStartsAtSeconds: 0,
    bOwnCurveCents: +span(wobble(on.channel, 5.2, 8.8)).toFixed(2),
    cShortCents: +span(wobble(on.channel, 10.02, 10.4)).toFixed(2),
    dBendHeldCents: +span(wobble(on.channel, 12.8, 15.8)).toFixed(2),
    switchOffCents: +span(wobble(off.channel, 1, 3.8)).toFixed(2),
    configured: flute,
  };
  // When the first point of the curve that moves is reached: the first window whose pitch is 2 cents from 0
  const a = wobble(on.channel, 0.02, 1.2);
  result.aStartsAtSeconds = +(0.02 + a.findIndex((c) => Math.abs(c) > 2) * 0.01).toFixed(2);
  console.log("NATURAL VIBRATO flute " + JSON.stringify(result));
  expect(result.aBeforeDelayCents).toBeLessThan(2.5);
  expect(result.aStartsAtSeconds).toBeGreaterThan(flute.delay - 0.05);
  expect(result.aAfterRampCents).toBeGreaterThan(flute.depth * 0.7);
  expect(result.aAfterRampCents).toBeLessThan(flute.depth * 1.1);
  expect(result.bOwnCurveCents).toBeLessThan(2.5);
  expect(result.cShortCents).toBeLessThan(2.5);
  expect(result.dBendHeldCents).toBeLessThan(2.5);
  expect(result.switchOffCents).toBeLessThan(2.5);
});
