/** The finger pads are on their keys while the notes sound: both pieces, whole, at three tempos, and chords held by hand. */
import { describe, expect, it } from "vitest";
import { songs } from "../src/score.js";
import { END } from "../src/player.js";
import { load } from "./harness.js";
import { mm } from "./measure.js";

const { player } = load();

describe("contacts", () => {
  for (let song = 0; song < songs.length; song++)
    for (const bpm of [46, 88, 148]) {
      it(`piece ${song + 1} at ${bpm} BPM`, () => {
        player.setSong(song);
        let worst = 0,
          sum = 0,
          count = 0,
          short = 0;
        for (let s = 0; s < (END * 30) / bpm; s += bpm === 88 ? 1 / 60 : 1 / 20) {
          const { report } = player.pose({ t: (s * bpm) / 30, dt: 0, bpm, life: s });
          for (const d of report.contacts) {
            worst = Math.max(worst, d);
            sum += d;
            count++;
          }
          short = Math.max(short, ...report.short);
        }
        console.log(`piece ${song + 1} at ${bpm}: ${count} contacts, mean ${mm(sum / count)}, worst ${mm(worst)}`);
        expect(count).toBeGreaterThan(500);
        expect(worst).toBeLessThan(0.002);
        expect(sum / count).toBeLessThan(0.0003);
        expect(short).toBe(0);
      });
    }

  const chords = [
    [60, 64, 67, 72],
    [48, 52, 55, 60],
    [60, 64, 67],
    [61, 65, 68, 73],
    [72, 76, 79, 84],
    [36, 43, 48],
    [60, 62, 64, 65, 67],
    [55, 59, 62, 67],
  ];
  it("holds chords played by hand", () => {
    player.setSong(0);
    let worst = 0;
    for (const chord of chords) {
      const pressed = new Map(chord.map((n) => [n, true])),
        down = new Map();
      player.pose({ t: 0, dt: 0, bpm: 88, life: 0 });
      let report;
      for (let i = 0; i < 90; i++)
        ({ report } = player.pose({ t: 0, dt: 1 / 60, bpm: 88, free: true, pressed, down, life: i / 60, clock: i / 60, touched: i / 60 }));
      expect(report.contacts.length).toBe(chord.length);
      worst = Math.max(worst, ...report.contacts);
    }
    console.log(`chords by hand: worst ${mm(worst)}`);
    expect(worst).toBeLessThan(0.002);
  });
});
