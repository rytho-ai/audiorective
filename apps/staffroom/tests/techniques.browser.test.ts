/**
 * The guitar techniques, now five marks, still sound as they did: measured on an offline render of a sine
 * (A4 = 440 Hz) through a saved sampler. One beat is half a second at 120 BPM.
 */
import { expect, test } from "vitest";
import { BPM, cents, hertz, renderSong, rms } from "./render-helpers";

const beat = 60 / BPM;
const plain = (seconds: number, duration: number) => renderSong([{ start: 0, duration }], () => {}, seconds);

test("bend: a whole tone up is +200 cents once the bend has risen", async () => {
  const { channel } = await renderSong(
    [{ start: 0, duration: 4 }],
    ({ mark, ids }) => mark({ mark: "guitar.bend", noteIds: ids, data: { semitones: 2 } }),
    2.2,
  );
  const rows = [0.5, 1, 1.6].map((t) => ({ at: `${t}s`, cents: +cents(hertz(channel, t - 0.04, t + 0.04)).toFixed(1) }));
  console.log("BEND " + JSON.stringify(rows));
  for (const r of rows) expect(Math.abs(r.cents - 200)).toBeLessThan(5);
});

test("vibrato: about 5.5 Hz and about ±33 cents, riding on the pitch", async () => {
  const { channel } = await renderSong([{ start: 0, duration: 6 }], ({ mark, ids }) => mark({ mark: "guitar.vibrato", noteIds: ids }), 3);
  // Pitch every 10 ms from 30 ms windows (short enough not to smooth a 5.5 Hz swing much), from 0.5 s on.
  const series: number[] = [];
  for (let t = 0.5; t < 2.8; t += 0.01) series.push(cents(hertz(channel, t - 0.015, t + 0.015)));
  const max = Math.max(...series);
  const min = Math.min(...series);
  const mean = series.reduce((a, b) => a + b, 0) / series.length;
  const ups: number[] = [];
  for (let i = 1; i < series.length; i++)
    if (series[i - 1] < mean && series[i] >= mean) ups.push(i - 1 + (mean - series[i - 1]) / (series[i] - series[i - 1]));
  const rate = (ups.length - 1) / ((ups.at(-1)! - ups[0]) * 0.01);
  console.log("VIBRATO " + JSON.stringify({ maxCents: +max.toFixed(1), minCents: +min.toFixed(1), hz: +rate.toFixed(2) }));
  expect(max).toBeGreaterThan(25);
  expect(max).toBeLessThan(40);
  expect(min).toBeLessThan(-25);
  expect(min).toBeGreaterThan(-40);
  expect(rate).toBeGreaterThan(4.5);
  expect(rate).toBeLessThan(6.5);
});

test("palm mute: the note dies away to a few percent of its level", async () => {
  const marked = await renderSong([{ start: 0, duration: 2 }], ({ mark, ids }) => mark({ mark: "guitar.pm", noteIds: ids }), 1.2);
  const open = await plain(1.2, 2);
  const rows = [
    { at: "0.02-0.04 s", from: 0.02, to: 0.04 },
    { at: "0.2-0.3 s", from: 0.2, to: 0.3 },
    { at: "0.6-0.9 s", from: 0.6, to: 0.9 },
  ].map((w) => ({ at: w.at, ratio: +(rms(marked.channel, w.from, w.to) / rms(open.channel, w.from, w.to)).toFixed(3) }));
  console.log("PALM_MUTE " + JSON.stringify(rows));
  expect(rows[0].ratio).toBeGreaterThan(0.4);
  expect(rows[1].ratio).toBeLessThan(0.15);
  expect(rows[2].ratio).toBeLessThan(0.06);
});

test("hammer-on: the note it lands on starts softer, then comes up", async () => {
  const notes = [
    { start: 0, duration: 1 },
    { start: 1, duration: 2 },
  ];
  const marked = await renderSong(notes, ({ mark, ids }) => mark({ mark: "guitar.legato", noteIds: [ids[0]] }), 2);
  const open = await renderSong(notes, () => {}, 2);
  const at = beat; // the landing note starts at 1 beat
  const first = rms(marked.channel, at + 0.005, at + 0.03) / rms(open.channel, at + 0.005, at + 0.03);
  const later = rms(marked.channel, at + 0.5, at + 0.7) / rms(open.channel, at + 0.5, at + 0.7);
  const hammered = rms(marked.channel, 0.1, 0.4) / rms(open.channel, 0.1, 0.4);
  console.log("LEGATO " + JSON.stringify({ landingStart: +first.toFixed(3), landingLater: +later.toFixed(3), hammeredNote: +hammered.toFixed(3) }));
  expect(first).toBeGreaterThan(0.5);
  expect(first).toBeLessThan(0.75);
  expect(later).toBeGreaterThan(0.9);
  expect(Math.abs(hammered - 1)).toBeLessThan(0.02);
});
