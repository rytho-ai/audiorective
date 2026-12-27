/** Every fret of every string, the chords of the app, and playing by hand all over the neck. */
import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { rig } from "./rig";
import { hands, watch, wristBend } from "./measure";
import { chords } from "../src/studio/music";
import { arrange, blankHands, chordNotes, handsAt, type Part } from "../src/studio/score";

const mm = (x: number) => +(x * 1000).toFixed(1);
const r = rig();
const look = watch(r, /^(?!legs)/);
const body = { nod: 0, sway: 0, look: 0.6, breath: 0.5, going: 1, life: 1 };

const skin = hands(r);
const NAMES = ["index", "middle", "ring", "pinky"];

/** Poses him as `part` has him at `t`: the deepest into the wood, the wrist and the worst pad. */
function measure(part: Part, t: number) {
  const now = handsAt(part, t, -0.82, r.guitarist.rest, blankHands(r.guitarist.rest));
  r.guitarist.apply(now, body);
  const { pick: _pick, ...pads } = r.guitarist.contacts(now);
  return { wood: Math.max(0, ...Object.values(look({}))), bend: wristBend(r.human), pad: Math.max(0, ...Object.values(pads)) };
}
type Found = Record<string, { most: number; where: string }>;
const note = (found: Found, key: string, value: number, where: string) => {
  if (value > (found[key]?.most ?? -Infinity)) found[key] = { most: value, where };
};
const told = (found: Found, unit = 1000) =>
  Object.entries(found).map(([key, { most, where }]) => `${key} ${(key === "wrist" ? most : most * unit).toFixed(1)} (${where})`).join(", "); // prettier-ignore

describe("any note", () => {
  for (const [from, to] of [
    [1, 11],
    [12, 22],
  ] as const)
    it(`is played at frets ${from} to ${to} without the hand or arm in the wood`, () => {
      const found: Found = {};
      for (let fret = from; fret <= to; fret++)
        for (let string = 0; string < 6; string++) {
          const part = arrange([{ t: 1, string, fret }], r.guitarist.grip),
            got = measure(part, 1),
            where = `string ${string} fret ${fret}`;
          note(found, "wood", got.wood, where);
          note(found, "wrist", got.bend, where);
          note(found, "pad", got.pad, where);
          // over the body the hand is in front of the strings
          if (fret < 12) continue;
          for (const name of ["thumb", "palm", ...NAMES].filter((n) => n !== NAMES[part.notes[0]!.finger]))
            note(found, "through the strings", skin.through(name), `${name}, ${where}`);
          note(found, "the other hand, short of 15 mm", 0.015 - skin.apart(), where);
        }
      console.log(`frets ${from}-${to}, mm and degrees: ${told(found)}`);
      expect(found.wood!.most).toBeLessThan(0.003);
      expect(found.wrist!.most).toBeLessThan(45);
      expect(found.pad!.most).toBeLessThan(0.001);
      expect(found["through the strings"]?.most ?? 0).toBeLessThan(0.0015);
      expect(found["the other hand, short of 15 mm"]?.most ?? 0).toBeLessThanOrEqual(0);
    });

  it("slides from fret to fret with any finger, over the end of the neck", () => {
    const found: Found = {};
    for (let finger = 0; finger < 4; finger++)
      for (const string of [0, 2, 5])
        for (let fret = 12.5 + finger; fret < 22; fret += 1.5) {
          const pressed = [{ finger, string, fret }],
            grip = r.guitarist.grip(pressed, fret - finger, string),
            where = `finger ${finger + 1} string ${string} fret ${fret}`;
          const got = measure({ notes: [], holds: [{ t: 0, grip, pressed, position: fret - finger, string }] }, 1);
          note(found, "wood", got.wood, where);
          note(found, "wrist", got.bend, where);
          note(found, "pad", got.pad, where);
        }
    console.log(`half way between frets, mm and degrees: ${told(found)}`);
    expect(found.wood!.most).toBeLessThan(0.0035);
    expect(found.wrist!.most).toBeLessThan(45);
    expect(found.pad!.most).toBeLessThan(0.001);
  });
});

describe("the chords", () => {
  it("are all held with their pads on the strings, clear of the open ones", () => {
    for (const [name, frets] of Object.entries(chords)) {
      const part = chordNotes(frets, 1, 0.021, r.guitarist.grip);
      const got = measure(part, 1.2);
      let mute = 0;
      frets.forEach((fret, string) => {
        if (fret === 0) for (const finger of ["thumb", "palm", ...NAMES]) mute = Math.max(mute, skin.through(finger, string));
      });
      console.log(`${name}: pad ${mm(got.pad)} mm, wood ${mm(got.wood)} mm, wrist ${got.bend.toFixed(0)} deg, into an open string ${mm(mute)} mm`);
      expect(got.pad, name).toBeLessThan(0.001);
      expect(got.wood, name).toBeLessThan(0.003);
      expect(got.bend, name).toBeLessThan(45);
      expect(mute, name).toBeLessThan(0.001);
    }
  });

  it("need no barre: no two strings ask for one finger", () => {
    for (const [name, frets] of Object.entries(chords)) {
      const fingers = chordNotes(frets, 1, 0.021, r.guitarist.grip)
        .notes.map((n) => n.finger)
        .filter((f) => f >= 0);
      expect(new Set(fingers).size, name).toBe(fingers.length);
    }
  });
});

describe("fingering", () => {
  it("puts each note under a finger that can reach it", () => {
    let seed = 3;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const notes = Array.from({ length: 40 }, (_, i) => ({ t: 1 + i * 0.6, string: Math.floor(random() * 6), fret: Math.floor(random() * 23) }));
    const part = arrange(notes, r.guitarist.grip);
    for (const note of part.notes) {
      if (!note.fret) expect(note.finger).toBe(-1);
      else expect(Math.abs(note.fret - note.position - note.finger), `fret ${note.fret} at ${note.position}`).toBeLessThanOrEqual(1);
    }
    for (const held of part.holds) expect(new Set(held.pressed.map((p) => p.finger)).size).toBe(held.pressed.length);
  });
});

describe("the way over the end of the neck", () => {
  it("takes the thumb round the wood, not through it", () => {
    let seed = 5;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const notes = Array.from({ length: 20 }, (_, i) => ({ t: 1 + i * 0.8, string: Math.floor(random() * 6), fret: Math.floor(random() * 23) }));
    const part = arrange(notes, r.guitarist.grip);
    let deep = 0,
      crossings = 0;
    part.holds.forEach((held, i) => {
      const before = part.holds[i - 1];
      if (!before || before.grip.over === held.grip.over) return;
      crossings++;
      for (let t = held.t - 0.5; t <= held.t; t += 0.04) deep = Math.max(deep, measure(part, t).wood);
    });
    console.log(`${crossings} times round the end of the neck: ${mm(deep)} mm into the wood at most`);
    expect(crossings).toBeGreaterThan(3);
    expect(deep).toBeLessThan(0.0035);
  });
});

let clock = 500;
/** Runs him by a clock of its own, which only goes forward, one picture after another, and tells how far anything went in one of them. */
function film(run: (film: { frame(draw: () => void, count?: number): void; now(): number; live(): void }) => void): Found {
  const begin = clock;
  const spy = vi.spyOn(performance, "now").mockImplementation(() => clock * 1000);
  const JOINTS = [
    ...["wrist.R", "lowerarm01.R", "wrist.L", "lowerarm01.L", "head"],
    ...[1, 2, 3, 4, 5].flatMap((f) => [2, 3].map((k) => `finger${f}-${k}.R`)),
  ];
  const found: Found = {};
  let last: THREE.Vector3[] | undefined,
    frames = 0;
  const frame = (draw: () => void, count = 1) => {
    for (let i = 0; i < count; i++) {
      clock += 1 / 60;
      draw();
      const now = JOINTS.map((n) => r.human.at(n));
      last?.forEach((p, k) =>
        note(found, JOINTS[k] === "head" ? "head" : "hands", p.distanceTo(now[k]!), `${JOINTS[k]} at ${(clock - begin).toFixed(2)}`),
      );
      last = now;
      if (frames++ % 5 === 0) note(found, "wood", Math.max(0, ...Object.values(look({}))), `at ${(clock - begin).toFixed(2)}`);
    }
  };
  try {
    run({ frame, now: () => clock, live: () => r.hands.live(clock, 0.42, 1 / 60, false) });
  } finally {
    spy.mockRestore();
  }
  return found;
}

describe("by hand", () => {
  it("goes all over the neck without a jump", () => {
    const found = film(({ frame, live }) => {
      for (const [string, fret] of [
        [2, 3],
        [0, 8],
        [5, 12],
        [1, 17],
        [5, 22],
        [0, 0],
        [3, 2],
        [0, 20],
        [5, 1],
      ] as const) {
        r.hands.played(string, fret);
        frame(live, 40);
      }
    });
    console.log(`by hand, mm in 1/60 s: ${told(found)}`);
    expect(found.hands!.most).toBeLessThan(0.035);
    expect(found.head!.most).toBeLessThan(0.005);
    expect(found.wood!.most).toBeLessThan(0.0035);
  });

  it("strums, slides and lets go without a jerk", () => {
    const found = film(({ frame, live }) => {
      frame(live, 30);
      for (const name of ["Em", "G", "D", "C"]) {
        r.hands.strummed(chords[name]!, 0.021);
        frame(live, 35);
      }
      r.hands.played(2, 9);
      frame(live, 30);
      for (let fret = 9; fret < 21; fret += 0.4) {
        r.hands.slid(2, fret);
        frame(live);
      }
      frame(live, 220);
    });
    console.log(`strums and a slide, mm in 1/60 s: ${told(found)}`);
    expect(found.hands!.most).toBeLessThan(0.035);
    expect(found.head!.most).toBeLessThan(0.005);
    expect(found.wood!.most).toBeLessThan(0.0035);
  });
});

describe("Play, Stop and change of piece", () => {
  it("lead from one to the other, hands, head and all", () => {
    const found = film(({ frame, live, now }) => {
      const song = (k: number, from: number, count: number) => {
        const start = now();
        frame(() => r.hands.song(k, from + now() - start, 0.42, now(), 1 / 60), count);
      };
      r.hands.played(5, 20);
      frame(live, 60);
      song(0, 0, 60);
      frame(live, 60);
      song(1, 0, 60);
      song(0, 4, 60);
      for (const stop of [0.3, 2.4, 7.1]) {
        song(0, stop - 0.3, 18);
        frame(live, 50);
      }
      song(1, 10.7, 60);
      frame(live, 60);
    });
    console.log(`Play, Stop, change of piece, mm in 1/60 s: ${told(found)}`);
    expect(found.hands!.most).toBeLessThan(0.035);
    expect(found.head!.most).toBeLessThan(0.005);
    expect(found.wood!.most).toBeLessThan(0.0035);
  });

  it("keeps his fingers on the strings on a machine that draws three pictures a second", () => {
    clock += 1;
    const spy = vi.spyOn(performance, "now").mockImplementation(() => clock * 1000);
    try {
      r.hands.live(clock, 0.42, 1 / 60, false);
      const slow: string[] = [];
      let off = 0;
      for (let t = 0; t < 9; t += 0.3) {
        clock += 0.3;
        const pads = r.hands.song(0, t, 0.42, clock, 0.3);
        if (t > 1) off = Math.max(off, ...Object.values(pads));
        slow.push(Object.keys(pads).join());
      }
      const held = slow.map((_, i) => Object.keys(r.hands.song(0, i * 0.3, 0.42, 1, 0)).join());
      expect(slow.slice(4)).toEqual(held.slice(4));
      expect(off).toBeLessThan(0.001);
    } finally {
      spy.mockRestore();
    }
  });
});
