/** The fingering a pianist would accept, and keys that are held about as long as they sound. */
import { describe, expect, it } from "vitest";
import { compose, isBlack, songs } from "../src/score.js";
import { load } from "./harness.js";

const { player } = load();

describe("fingering", () => {
  for (let song = 0; song < songs.length; song++) {
    it(`piece ${song + 1}: every note has a finger, chords run in order, no thumb on a black key`, () => {
      player.setSong(song);
      const score = player.score;
      expect(score.length).toBe(compose(song).length);
      for (const a of score) {
        expect(a.finger).toBeGreaterThanOrEqual(0);
        expect(a.finger).toBeLessThanOrEqual(4);
        if (a.finger === 0) expect(isBlack(a.n)).toBe(false);
        // two notes struck together by one hand: the higher one is further to the treble side
        for (const b of score) if (b.h === a.h && b.start === a.start && b.n > a.n) expect((b.finger - a.finger) * (a.h ? 1 : -1)).toBeGreaterThan(0);
      }
    });

    it(`piece ${song + 1}: no key is let go much before its note ends`, () => {
      player.setSong(song);
      let worst = 0;
      for (const a of player.score) worst = Math.max(worst, ((a.start + a.len - player.plan.ends.get(a)) * 30) / 88);
      console.log(`piece ${song + 1}: earliest ${(worst * 1000).toFixed(0)} ms before the note ends`);
      // a finger or a key that is needed again has to come up first
      expect(worst).toBeLessThan(0.095);
    });
  }
});
