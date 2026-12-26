/** Nothing jumps between pictures 1/60 s apart: through both pieces, drawn alone or one after the other, and at Stop, seek and change of piece. */
import { describe, expect, it } from "vitest";
import { songs } from "../src/score.js";
import { END } from "../src/player.js";
import { load } from "./harness.js";
import { follow, mm } from "./measure.js";

const { pianist, player } = load();
const bpm = 88,
  step = (s) => (s * bpm) / 30;
// 14 mm in a sixtieth is 0.84 m/s, a brisk move of a hand along the keys
const MOST = 0.014,
  // a hand sets off and stops softly: from one picture to the next its step changes by no more than this
  TWITCH = 0.0032;

describe("no jumps", () => {
  for (let song = 0; song < songs.length; song++)
    for (const [how, dt] of [
      ["each picture on its own", 0],
      ["played", 1 / 60],
    ]) {
      it(`piece ${song + 1}, ${how}`, () => {
        player.setSong(song);
        const seen = follow(pianist.human);
        for (let s = 0; s <= (END * 30) / bpm; s += 1 / 60) {
          player.pose({ t: step(s), dt, bpm, life: s });
          seen.see(s.toFixed(2));
        }
        const { most, twitch } = seen;
        console.log(`piece ${song + 1}, ${how}: ${mm(most.far)} (${most.part} at ${most.when} s), hands change by ${mm(twitch.far)} (${twitch.part} at ${twitch.when} s)`); // prettier-ignore
        expect(most.far).toBeLessThan(MOST);
        expect(twitch.far).toBeLessThan(TWITCH);
      });
    }

  it("at Stop, seek, change of piece, playing by hand and back", () => {
    const seen = follow(pianist.human),
      down = new Map();
    let life = 0,
      clock = 0,
      t = 0,
      pedal = false;
    const run = (name, seconds, { play = false, free = false, keys = [] } = {}) => {
      const pressed = new Map(keys.map((n) => [n, true]));
      for (let i = 0; i < seconds * 60; i++) {
        life += 1 / 60;
        clock += 1 / 60;
        if (play) t = Math.min(END, t + step(1 / 60));
        player.pose({ t, dt: 1 / 60, bpm, free, pressed, down, pedal, life, clock, touched: keys.length ? clock : -9 });
        seen.see(`${name} +${(i / 60).toFixed(2)}`);
      }
    };
    player.setSong(0);
    run("start", 0.5);
    run("play", 4, { play: true });
    run("stop", 1);
    t = 90;
    run("seek", 1.5);
    run("play", 2, { play: true });
    t = 10;
    run("seek while playing", 2, { play: true });
    player.setSong(1);
    t = 0;
    run("other piece", 1.5);
    run("play", 2, { play: true });
    run("chord by hand", 1, { free: true, keys: [48, 55, 64, 72] });
    pedal = true;
    run("another, pedalled", 1, { free: true, keys: [41, 45, 77, 81] });
    pedal = false;
    run("let go", 1, { free: true });
    run("back to the piece", 1.5, { play: true });
    console.log(`changes: ${mm(seen.most.far)} (${seen.most.part} at ${seen.most.when})`);
    // a change across the whole keyboard is glided over in a few tenths of a second
    expect(seen.most.far).toBeLessThan(0.045);
  });

  it("draws the same instant the same, in whatever order", () => {
    const picture = (s) => {
      player.pose({ t: step(s), dt: 0, bpm, life: s });
      return Object.values(pianist.human.bones).flatMap((b) => [...b.matrixWorld.elements]);
    };
    player.setSong(1);
    const first = [3.1, 16.27, 30, 41].map(picture);
    player.setSong(1);
    const again = [41, 30, 16.27, 3.1].map(picture).reverse();
    again.forEach((now, i) => expect(Math.max(...now.map((v, k) => Math.abs(v - first[i][k])))).toBeLessThan(1e-9));
  });
});
