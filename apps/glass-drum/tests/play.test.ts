import type { PieceName } from "../src/pieces";
import { describe, expect, it } from "vitest";
import { Kit as Model, packHit, unpackHit } from "../src/kit-model.js";
import { createKit } from "../src/kit";
import { createPlayer } from "../src/player";
import { GM } from "../src/pieces";
import { SONGS, songHits, songSeconds, twoHands } from "../src/songs";
import { assignLimbs, HAND_GAP, type Played } from "../src/sticking";

const limbs = (played: Played[], at: number) => Object.fromEntries(played.filter((h) => Math.abs(h.at - at) < 0.02).map((h) => [h.piece, h.limb]));

describe("sticking", () => {
  it("gives the feet the kick and the pedal, the right hand the hat, the left the backbeat", () => {
    const played = assignLimbs([
      { at: 0, piece: "kick", velocity: 1 },
      { at: 0, piece: "hat", velocity: 0.7 },
      { at: 0.5, piece: "snare", velocity: 0.8 },
      { at: 0.5, piece: "hat", velocity: 0.7 },
      { at: 1, piece: "pedal", velocity: 0.5 },
    ]);
    expect(limbs(played, 0)).toEqual({ kick: "RF", hat: "R" });
    expect(limbs(played, 0.5)).toEqual({ snare: "L", hat: "R" });
    expect(limbs(played, 1)).toEqual({ pedal: "LF" });
  });
  it("alternates a fast run and keeps the hands from crossing", () => {
    const run = assignLimbs([0, 0.1, 0.2, 0.3, 0.4].map((at) => ({ at, piece: "snare" as const, velocity: 0.7 })));
    expect(run.map((h) => h.limb)).toEqual(["L", "R", "L", "R", "L"]);
    const toms = assignLimbs([
      { at: 0, piece: "floor", velocity: 0.7 },
      { at: 0, piece: "tomHi", velocity: 0.7 },
    ]);
    expect(limbs(toms, 0)).toEqual({ floor: "R", tomHi: "L" });
  });
  it("takes whichever hand is free for the crash", () => {
    const played = assignLimbs([
      { at: 0, piece: "crash", velocity: 0.8 },
      { at: 0, piece: "hat", velocity: 0.6 },
      { at: 2, piece: "crash", velocity: 0.8 },
      { at: 2, piece: "snare", velocity: 0.8 },
    ]);
    expect(limbs(played, 0)).toEqual({ crash: "L", hat: "R" });
    expect(limbs(played, 2)).toEqual({ crash: "L", snare: "R" });
  });
  for (const song of SONGS)
    it(`plays every note of ${song.name} with no hand twice within ${HAND_GAP * 1000} ms`, () => {
      const played = assignLimbs(songHits(song));
      expect(played.filter((h) => !h.limb)).toEqual([]);
      for (const hand of ["R", "L"] as const) {
        const at = played.filter((h) => h.limb === hand).map((h) => h.at);
        for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(HAND_GAP);
      }
      expect(songSeconds(song)).toBeGreaterThanOrEqual(20);
    });
});

describe("contacts on time", () => {
  for (const song of SONGS)
    it(`${song.name}: at the note within 5 mm, 40 ms earlier at least 40 mm away`, () => {
      const kit = createKit();
      const player = createPlayer(kit);
      const played = player.load(songHits(song));
      let at = 0,
        before = 0,
        worstAt = 0,
        leastBefore = Infinity,
        which = "",
        whichBefore = "";
      for (const hit of played) {
        player.perform(hit.at);
        const c = player.contacts(hit.at).find((c) => c.limb === hit.limb)!;
        if (c.distance > worstAt) {
          worstAt = c.distance;
          which = `${hit.limb} ${hit.piece} @${hit.at.toFixed(3)}`;
        }
        at++;
        // a normal stroke: a stick or the beater, falling (the side stick turns on its tip, the pedal chick is the left heel)
        if (hit.piece === "sidestick" || hit.piece === "pedal" || hit.piece === "sticks") continue;
        player.perform(hit.at - 0.04);
        const early = player.contacts(hit.at).find((c) => c.limb === hit.limb)!;
        const far = hit.limb === "RF" ? early.distance : early.distance;
        if (far < leastBefore) {
          leastBefore = far;
          whichBefore = `${hit.limb} ${hit.piece} @${hit.at.toFixed(3)}`;
        }
        before++;
      }
      console.log(
        `${song.name}: ${at} contacts, worst ${(worstAt * 1000).toFixed(3)} mm (${which}); ${before} strokes 40 ms early, nearest ${(leastBefore * 1000).toFixed(1)} mm (${whichBefore})`,
      );
      expect(worstAt).toBeLessThan(0.005);
      expect(leastBefore).toBeGreaterThanOrEqual(0.04);
    });

  it("moves the sticks without a jump", () => {
    const player = createPlayer(createKit());
    for (const song of SONGS) {
      player.load(songHits(song));
      const last = { R: null as null | [number, number, number], L: null as null | [number, number, number] };
      let worst = 0;
      for (let t = -0.5; t < songSeconds(song); t += 0.002) {
        player.perform(t);
        for (const hand of ["R", "L"] as const) {
          const p = player.sticks[hand].tip.toArray() as [number, number, number];
          if (last[hand]) worst = Math.max(worst, Math.hypot(p[0] - last[hand]![0], p[1] - last[hand]![1], p[2] - last[hand]![2]));
          last[hand] = p;
        }
      }
      console.log(`${song.name}: fastest tip step ${(worst * 1000).toFixed(1)} mm in 2 ms`);
      expect(worst).toBeLessThan(0.03);
    }
  });
});

describe("the sound", () => {
  const render = (model: Model, seconds: number) => Float32Array.from({ length: seconds * 48000 }, () => model.sample());
  const rms = (x: Float32Array, a: number, b: number) => Math.sqrt(x.slice(a * 48000, b * 48000).reduce((s, v) => s + v * v, 0) / ((b - a) * 48000));

  it("packs velocity and place into one number", () => {
    for (const [v, s] of [
      [1 / 127, 0],
      [0.5, 0.5],
      [1, 1],
      [0.8, undefined],
    ] as const) {
      const out = unpackHit(Math.fround(packHit(v, s)));
      expect(out.velocity).toBeCloseTo(Math.round(v * 127) / 127, 6);
      if (s === undefined) expect(out.spot).toBeUndefined();
      else expect(out.spot).toBeCloseTo(s, 3);
    }
  });
  it("lets the hat ring by its opening and chicks when the foot closes it", () => {
    const tail = (note: number) => {
      const m = new Model(48000);
      m.hit(note, 0.8);
      return rms(render(m, 1), 0.2, 0.4);
    };
    expect(tail(GM.open)).toBeGreaterThan(tail(GM.hat) * 30);
    const m = new Model(48000);
    m.pedal(1);
    m.hit(GM.hat, 0.8);
    const ringing = rms(render(m, 1), 0.1, 0.2);
    m.pedal(0);
    const after = render(m, 1);
    expect(rms(after, 0, 0.03)).toBeGreaterThan(0.001);
    expect(rms(after, 0.2, 0.4)).toBeLessThan(ringing / 30);
  });
  it("sounds different at the centre and at the rim", () => {
    const bright = (spot: number) => {
      const m = new Model(48000);
      m.hit(GM.tomHi, 0.8, spot);
      const x = render(m, 1);
      let d = 0;
      for (let i = 1; i < 9600; i++) d += (x[i]! - x[i - 1]!) ** 2;
      return Math.sqrt(d / 9600) / rms(x, 0, 0.2);
    };
    expect(bright(0.9)).toBeGreaterThan(bright(0) * 1.2);
  });
  it("falls silent and costs little on the songs", () => {
    for (const song of SONGS) {
      const m = new Model(48000),
        hits = songHits(song),
        frames = Math.ceil(songSeconds(song) * 48000);
      let next = 0,
        peak = 0;
      const start = performance.now();
      for (let i = 0; i < frames; i++) {
        while (next < hits.length && hits[next]!.at * 48000 <= i) {
          const h = hits[next++]!;
          m.queue(i, GM[h.piece], packHit(h.velocity, h.spot));
        }
        peak = Math.max(peak, Math.abs(m.tick(i, 0)));
      }
      const share = (performance.now() - start) / (frames / 48);
      console.log(`${song.name}: kit costs ${(share * 100).toFixed(1)}% of one core, peak ${peak.toFixed(3)}`);
      // 5 to 13% on a quiet machine; the limit only catches a model that has become a different thing
      expect(share).toBeLessThan(0.45);
      expect(peak).toBeLessThan(0.9);
      for (let i = 0; i < 48000 * 14; i++) m.sample();
      expect(m.idle).toBe(true);
    }
  });
});

describe("a part written by someone else", () => {
  it("keeps the two loudest strokes of one instant for two hands, and leaves the feet alone", () => {
    const at = (piece: PieceName, velocity: number) => ({ beat: 0, piece, velocity });
    const kept = twoHands([at("snare", 0.9), at("tomHi", 0.5), at("floor", 0.7), at("crash", 1), at("kick", 0.4), at("pedal", 0.3)], 100);
    expect(kept.map((n) => n.piece).sort()).toEqual(["crash", "kick", "pedal", "snare"]);
  });
});
