/**
 * Dynamics and staccato, measured on an offline render of a sine through a saved sampler (one beat is half a
 * second at 120 BPM; base velocity 0.6, so none of the levels reaches the top of the velocity range).
 */
import { expect, test } from "vitest";
import type { DynamicsMode } from "@audiorective/score";
import { BPM, renderSong, rms } from "./render-helpers";

const beat = 60 / BPM;
/** Three one-second notes, marked pp, mf and ff in turn. */
const NOTES = [0, 2, 4].map((start) => ({ start, duration: 2 }));
const LEVELS = ["pp", "mf", "ff"] as const;

async function levels(mode: DynamicsMode | undefined) {
  const { channel, written } = await renderSong(
    NOTES,
    ({ mark, ids, setMode }) => {
      if (mode) setMode(mode);
      ids.forEach((id, i) => mark({ mark: "dynamic", noteIds: [id], data: { level: LEVELS[i] } }));
    },
    3.1,
  );
  const level = NOTES.map((_, i) => rms(channel, i + 0.2, i + 0.8));
  return { level, written, relative: level.map((x) => +(x / level[1]).toFixed(3)) };
}

for (const mode of [undefined, "velocity", "gain", "both"] as const) {
  test(`pp, mf and ff step up in order (${mode ?? "default"} mode)`, async () => {
    const { level, relative, written } = await levels(mode);
    console.log(
      `DYNAMICS ${mode ?? "default"} ` +
        JSON.stringify({
          rmsRelativeToMf: relative,
          velocities: written.map((w) => +w.velocity!.toFixed(3)),
          gainCurves: written.map((w) => !!w.gain),
        }),
    );
    expect(level[0]).toBeLessThan(level[1]);
    expect(level[1]).toBeLessThan(level[2]);
    // The documented factors are pp 0.45, mf 1 and ff 1.4 relative to mf.
    if (mode === "gain" || mode === "both") {
      expect(relative[0]).toBeGreaterThan(0.4);
      expect(relative[0]).toBeLessThan(0.5);
      expect(relative[2]).toBeGreaterThan(1.3);
      expect(relative[2]).toBeLessThan(1.5);
    }
    if (mode === "gain") expect(written.every((w) => w.velocity === 0.6)).toBe(true); // velocity untouched
    if (mode !== "gain") expect(written[0].velocity).toBeCloseTo(0.6 * (mode === "both" ? Math.sqrt(0.45) : 0.45), 3);
  });
}

test("a crescendo on one long note swells inside the note (gain curve), and the next note starts at the new level", async () => {
  const { channel, written } = await renderSong(
    [
      { start: 0, duration: 4 },
      { start: 4, duration: 2 },
    ],
    ({ mark, ids }) => {
      mark({ mark: "dynamic", noteIds: [ids[0]], data: { level: "p" } });
      mark({ mark: "dynamic", noteIds: [ids[1]], data: { level: "f" } });
      mark({ mark: "hairpin", range: { from: ids[0], to: ids[0] }, data: { direction: "crescendo" } });
    },
    3.1,
  );
  const early = rms(channel, 0.1, 0.4);
  const late = rms(channel, 1.5, 1.8);
  const next = rms(channel, 2.2, 2.8);
  console.log(
    "SWELL " + JSON.stringify({ lateOverEarly: +(late / early).toFixed(2), nextOverLate: +(next / late).toFixed(2), velocity: written[0].velocity }),
  );
  // The gain curve runs 1 to 2 (p 0.6 to f 1.2) over the 2 s note: its value at the windows' centres, 0.25 s and 1.65 s.
  const expected = (1 + 1.65 / 2) / (1 + 0.25 / 2);
  expect(Math.abs(late / early / expected - 1)).toBeLessThan(0.05);
  expect(written[0].velocity).toBeCloseTo(0.36, 3); // the start velocity: 0.6 x p
  expect(next).toBeGreaterThan(late * 0.9);
});

test("staccato: the note is silent after the first half of its length, and its written length is unchanged", async () => {
  const { channel, written } = await renderSong([{ start: 0, duration: 4 }], ({ mark, ids }) => mark({ mark: "staccato", noteIds: ids }), 2.6);
  const length = 4 * beat; // 2 s
  const before = rms(channel, 0.1, 0.9);
  const after = rms(channel, length * 0.6, length);
  const tail = rms(channel, length, length + 0.5);
  console.log(
    "STACCATO " +
      JSON.stringify({
        rmsAfter60PercentOverBefore: +(after / before).toExponential(2),
        tailOverBefore: +(tail / before).toExponential(2),
        lastGainPointBeat: written[0].gain?.at(-1)?.time,
      }),
  );
  expect(after / before).toBeLessThan(0.02);
  expect(tail / before).toBeLessThan(0.02);
  expect(written[0].gain?.at(-1)?.time).toBe(4); // the curve runs to the end of the written note
});
