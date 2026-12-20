/**
 * What the looped, layered sounds do when played through the saved sampler, measured on offline renders: a looped note holds
 * its level, bend and vibrato marks on a looping voice reach the pitch they say, and dynamics change the timbre where layers exist.
 */
import { expect, test } from "vitest";
import type { InstrumentId } from "@audiorective/score";
import { centroid, db, pitchHz, renderProject, rms } from "./render-helpers";
import { instrumentSong } from "./timbre.helpers";

const cents = (hz: number, ref: number) => 1200 * Math.log2(hz / ref);

async function render(
  instrument: InstrumentId,
  notes: Parameters<typeof instrumentSong>[1],
  options: Parameters<typeof instrumentSong>[2],
  seconds: number,
) {
  const { project, clip } = await instrumentSong(instrument, notes, options);
  const channel = await renderProject(project, seconds);
  return { channel, note: (i = 0) => clip.midi.notes.value[i]! };
}

for (const [instrument, pitch] of [
  ["clarinet", 69],
  ["flute", 76],
  ["violin", 71],
] as const) {
  test(`a ${instrument} note of 6 s still sounds at 5 s at the level it had at 1 s`, async () => {
    const { channel } = await render(instrument, [{ pitch, start: 0, duration: 12 }], {}, 6.5);
    const at1 = db(rms(channel, 0.75, 1.25));
    const at5 = db(rms(channel, 4.75, 5.25));
    console.log(
      `SUSTAIN ${instrument} ` +
        JSON.stringify({ levelAt1sDb: +at1.toFixed(2), levelAt5sDb: +at5.toFixed(2), differenceDb: +(at5 - at1).toFixed(2) }),
    );
    expect(Math.abs(at5 - at1)).toBeLessThan(1.5);
  });
}

test("a bend and a vibrato curve on a looped, sustained clarinet note reach the pitch they say", async () => {
  // A4 on the clarinet: the zone of root 70 shifted down a semitone, looping for the whole 6 s note. The curves are the ones the guitar
  // techniques write (a whole-tone bend, ±35 cents at 5.5 Hz); a clarinet takes no guitar mark, so they are written on the notes themselves.
  const BEND = [
    { time: 0, value: 0 },
    { time: 0.25, value: 200 },
    { time: 12, value: 200 },
  ];
  const cyclesPerBeat = 5.5 / 2; // cycles per beat at 120 BPM
  const WAVE = [{ time: 0, value: 0 }];
  for (let t = 0.2; t <= 12; t += 1 / cyclesPerBeat / 8)
    WAVE.push({ time: Math.round(t * 1000) / 1000, value: Math.round(35 * Math.sin(2 * Math.PI * cyclesPerBeat * (t - 0.2))) });
  const plain = await render("clarinet", [{ start: 0, duration: 12 }], {}, 6.5);
  const bent = await render("clarinet", [{ start: 0, duration: 12, expression: { pitch: BEND } }], {}, 6.5);
  const waved = await render("clarinet", [{ start: 0, duration: 12, expression: { pitch: WAVE } }], {}, 6.5);
  const read = (data: Float32Array, from: number, to: number) => pitchHz(data, from, to, 300, 700);

  const base = read(plain.channel, 3.5, 3.8);
  const bentAt = [2, 3, 4, 5].map((t) => cents(read(bent.channel, t, t + 0.3), base));
  // the vibrato track: 40 ms windows each 10 ms, from the vibrato's start to the end of the note
  const track: number[] = [];
  for (let t = 1; t < 5.5; t += 0.01) track.push(cents(read(waved.channel, t, t + 0.04), base));
  const mean = track.reduce((a, b) => a + b, 0) / track.length;
  const centred = track.map((v) => v - mean);
  const amplitude = (Math.max(...centred.slice(0)) - Math.min(...centred)) / 2;
  const crossings = centred.filter((v, i) => i > 0 && centred[i - 1]! < 0 && v >= 0).length;
  const rate = crossings / (track.length * 0.01);
  console.log(
    "BEND+VIBRATO clarinet " +
      JSON.stringify({
        basePitchHz: +base.toFixed(2),
        bendCentsAt2_3_4_5s: bentAt.map((c) => +c.toFixed(1)),
        vibratoMeanCents: +mean.toFixed(1),
        vibratoAmplitudeCents: +amplitude.toFixed(1),
        vibratoRateHz: +rate.toFixed(2),
      }),
  );
  for (const c of bentAt) expect(Math.abs(c - 200)).toBeLessThan(8); // a whole tone up, held across several loop repeats
  expect(Math.abs(mean)).toBeLessThan(6); // centred on the note
  expect(amplitude).toBeGreaterThan(25); // 35 cents written; a 40 ms window flattens it a little
  expect(amplitude).toBeLessThan(42);
  expect(Math.abs(rate - 5.5)).toBeLessThan(0.6);
});

for (const instrument of ["clarinet", "trumpet"] as const) {
  test(`pp and ff differ in spectral centroid on the ${instrument}, ff the brighter; the gain mode only scales level`, async () => {
    const notes = [
      { start: 0, duration: 4 },
      { start: 4, duration: 4 },
    ];
    const run = async (mode?: "gain") => {
      const { channel, note } = await render(
        instrument,
        notes,
        {
          setup: ({ mark, ids, settings }) => {
            if (mode) settings({ dynamicsMode: mode });
            mark({ mark: "dynamic", noteIds: [ids[0]!], data: { level: "pp" } });
            mark({ mark: "dynamic", noteIds: [ids[1]!], data: { level: "ff" } });
          },
        },
        4.2,
      );
      return {
        velocities: [note(0).velocity, note(1).velocity],
        centroids: [centroid(channel, 0.8, 1.2), centroid(channel, 2.8, 3.2)],
        levelsDb: [db(rms(channel, 0.8, 1.2)), db(rms(channel, 2.8, 3.2))],
      };
    };
    const velocity = await run();
    const gain = await run("gain");
    const out = (r: Awaited<ReturnType<typeof run>>) => ({
      velocities: r.velocities.map((v) => +v!.toFixed(3)),
      centroidHz: r.centroids.map((c) => Math.round(c)),
      levelDb: r.levelsDb.map((l) => +l.toFixed(1)),
    });
    console.log(`DYNAMICS LAYERS ${instrument} ` + JSON.stringify({ velocityMode: out(velocity), gainMode: out(gain) }));
    expect(velocity.centroids[1]).toBeGreaterThan(velocity.centroids[0]! * 1.15); // ff is brighter than pp, from the layer
    expect(velocity.levelsDb[1]).toBeGreaterThan(velocity.levelsDb[0]! + 6);
    // gain mode: velocity stays 0.8, so both notes use the same layer; the level still follows the marks
    expect(gain.velocities).toEqual([0.8, 0.8]);
    expect(Math.abs(Math.log(gain.centroids[1]! / gain.centroids[0]!))).toBeLessThan(0.1);
    expect(gain.levelsDb[1]).toBeGreaterThan(gain.levelsDb[0]! + 6);
  });
}

test("an unmarked note of the winds sounds at a similar level on each instrument (the layers are levelled against each other)", async () => {
  const levels: Record<string, number> = {};
  for (const [instrument, pitch] of [
    ["flute", 76],
    ["clarinet", 69],
    ["trumpet", 69],
    ["violin", 71],
    ["cello", 52],
  ] as const) {
    const { channel } = await render(instrument, [{ pitch, start: 0, duration: 4 }], {}, 2.2);
    levels[instrument] = +db(rms(channel, 0.8, 1.6)).toFixed(1);
  }
  console.log("UNMARKED LEVELS " + JSON.stringify(levels));
  const all = Object.values(levels);
  expect(Math.max(...all) - Math.min(...all)).toBeLessThan(12);
});
