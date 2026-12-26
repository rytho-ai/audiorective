import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { LOOKS } from "../../glass-kit/src/glass";
import { Performer, type Part } from "../src/performer";
import { SONGS, toNote, type Song } from "../src/songs";
import { faceCurves } from "../src/voice/face.js";
import { CONSONANTS, isVowel, planSong } from "../src/voice/plan.js";

const BODIES = ["man", "woman"] as const;
const file = (name: string) => readFileSync(new URL(`../../glass-kit/assets/${name}-stage.bin`, import.meta.url));

describe.each(SONGS.map((s) => [s.title, s] as const))("%s", (_, song: Song) => {
  it("ends together, and every sound is one the voice knows", () => {
    const beats = BODIES.map((b) => song.parts[b].reduce((sum, n) => sum + n[1], 0));
    expect(beats[0]).toBeCloseTo(beats[1]!, 6);
    for (const b of BODIES)
      for (const n of song.parts[b].map(toNote) as { syllable?: { onset: string[]; nucleus: string; coda: string[] } }[]) {
        if (!n.syllable) continue;
        expect(isVowel(n.syllable.nucleus), n.syllable.nucleus).toBe(true);
        for (const c of [...n.syllable.onset!, ...n.syllable.coda!]) expect(CONSONANTS, c).toHaveProperty([c]);
      }
  });
  it("lets them breathe: no breath lasts longer than ten seconds", () => {
    for (const b of BODIES)
      for (const p of planSong(song.parts[b].map(toNote), { bpm: song.bpm, body: b }).phrases) expect(p.end - p.start).toBeLessThan(10);
  });
});

describe("the two on stage", () => {
  const song = SONGS[0]!;
  let him: Performer, her: Performer; // prettier-ignore
  beforeAll(async () => {
    vi.stubGlobal("fetch", async (url: string) => ({ arrayBuffer: async () => new Uint8Array(file(url)).buffer }));
    [him, her] = await Promise.all([Performer.load("man", "man", LOOKS.honey, "#fff"), Performer.load("woman", "woman", LOOKS.jade, "#fff")]);
    him.other = her;
    her.other = him;
    for (const p of [him, her]) {
      const plan = planSong(song.parts[p.body].map(toNote), { bpm: song.bpm, body: p.body });
      p.part = { song, plan, face: faceCurves(plan, { rate: 60 }) } satisfies Part;
    }
  }, 30000);
  const JOINTS = ["head", "wrist.L", "wrist.R", "lowerarm01.L", "lowerarm01.R", "root", "foot.L", "foot.R"];
  const pose = (p: Performer, t: number) => {
    p.perform(t);
    return JOINTS.map((j) => p.human.at(j));
  };

  it("draws the same picture for the same instant, in any order", () => {
    const first = pose(him, 13.2).map((v) => v.toArray()), jaw = him.state().jaw; // prettier-ignore
    pose(him, 3);
    pose(him, 30);
    expect(pose(him, 13.2).map((v) => v.toArray())).toEqual(first);
    expect(him.state().jaw).toBe(jaw);
  });
  it("breathes in before every phrase and out while singing", () => {
    for (const p of [him, her])
      for (const f of p.part!.plan.phrases) {
        const at = (t: number) => (p.perform(t), p.state().volume);
        expect(at(f.start)).toBeGreaterThan(at(f.start - 0.45) + 0.04);
        expect(at(f.end - 0.05)).toBeLessThan(at(f.start) - 0.15);
      }
  });
  it("opens the jaw for the vowel that asks for it", () => {
    const n = him.part!.plan.notes, jaw = (t: number) => (him.perform(t), him.state().jaw); // prettier-ignore
    const marching = n.find((x) => x.syllable?.nucleus === "ɑ")!, oo = n.find((x) => x.syllable?.nucleus === "u")!; // prettier-ignore
    expect(jaw(marching.t + 0.5)).toBeGreaterThan(jaw(oo.t + 1) + 0.1);
  });
  it("shuts the mouth for a hum and opens it again", () => {
    const syllable = (onset: string[], nucleus: string) => ({ onset, nucleus, coda: [] });
    const plan = planSong([{ midi: 66, beats: 2, syllable: syllable(["m"], "a") }, { midi: 66, beats: 2, syllable: syllable([], "m") }, { midi: 66, beats: 2, syllable: syllable(["m"], "a") }], { bpm: 120, body: "woman" }); // prettier-ignore
    const before = her.part;
    her.part = { song, plan, face: faceCurves(plan, { rate: 60 }) };
    const jaw = plan.notes.map((n) => (her.perform(n.t + 0.5), her.state().jaw));
    her.part = before;
    expect(jaw[0]).toBeGreaterThan(0.15);
    expect(jaw[1]).toBeLessThan(0.03);
    expect(jaw[2]).toBeCloseTo(jaw[0]!, 2);
  });
  it("never jumps, and keeps the feet on the floor", () => {
    const step = 1 / 60, last = new Map<Performer, THREE.Vector3[]>(); // prettier-ignore
    const feet = [him, her].map((p) => pose(p, 0).slice(6)); // prettier-ignore
    let worst = 0;
    for (let t = 0; t < 39; t += step)
      [him, her].forEach((p, i) => {
        const now = pose(p, t), before = last.get(p); // prettier-ignore
        if (before) now.forEach((v, k) => (worst = Math.max(worst, v.distanceTo(before[k]!))));
        now.slice(6).forEach((v, k) => expect(v.distanceTo(feet[i]![k]!)).toBeLessThan(0.004));
        last.set(p, now);
      });
    expect(worst).toBeLessThan(0.05); // 3 m/s at the very most
  }, 60000);
});
