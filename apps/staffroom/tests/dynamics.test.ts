import { describe, expect, it } from "vitest";
import { LEVEL_FACTOR, dynamicsTimeline } from "../src/score/dynamics";
import type { DynamicsMode, MarkInstance, RangeMark } from "../src/score/marks";
import { at, note, soundFor } from "./helpers";

// Five quarter notes, one per beat.
const N = [0, 1, 2, 3, 4].map((i) => note(60 + i, i, 1));
const [a, b, c, d, e] = N.map((n) => n.id);
const dyn = (level: string) => ({ dynamic: { level } });
const cresc = (from: string, to: string, direction = "crescendo"): RangeMark => ({ mark: "hairpin", from, to, data: { direction } });

const velocities = (marks: Record<string, Record<string, Record<string, unknown>>>, ranges: RangeMark[], mode?: DynamicsMode, notes = N) => {
  const sound = soundFor(notes, marks, { ranges, settings: mode ? { dynamicsMode: mode } : {} });
  return notes.map((n) => sound.get(n.id)?.velocity ?? 1);
};
/** The level a note ends up with at its start: velocity times the gain curve's first value. */
const startLevel = (sound: ReturnType<typeof soundFor>, id: string) =>
  (sound.get(id)?.velocity ?? 1) * (sound.get(id)?.expression?.gain?.[0].value ?? 1);
const endLevel = (sound: ReturnType<typeof soundFor>, id: string) =>
  (sound.get(id)?.velocity ?? 1) * (sound.get(id)?.expression?.gain?.at(-1)?.value ?? 1);

describe("step dynamics", () => {
  it("documents the level factors relative to mf", () => {
    expect(LEVEL_FACTOR).toEqual({ pp: 0.45, p: 0.6, mp: 0.8, mf: 1, f: 1.2, ff: 1.4 });
  });

  it("applies from the marked note on, in its part, until the next dynamic", () => {
    const v = velocities({ [b]: dyn("p"), [d]: dyn("f") }, []);
    expect(v).toEqual([1, 0.6, 0.6, 1.2, 1.2]);
  });

  it("is quiet as pp and loud as ff, in order", () => {
    const levels = ["pp", "p", "mp", "mf", "f", "ff"].map((l) => velocities({ [a]: dyn(l) }, [])[0]);
    expect(levels).toEqual([0.45, 0.6, 0.8, 1, 1.2, 1.4]);
  });

  it("leaves a note before any dynamic alone", () => {
    expect(soundFor(N, { [c]: dyn("pp") }).has(a)).toBe(false);
  });
});

describe("dynamics modes: the same level, three ways to sound it", () => {
  const marks = { [a]: dyn("p"), [c]: dyn("ff") };
  it("velocity: a velocity multiplier, no curve", () => {
    const s = soundFor(N, marks, { settings: { dynamicsMode: "velocity" } });
    expect(s.get(a)).toEqual({ velocity: 0.6 });
    expect(s.get(d)).toEqual({ velocity: 1.4 });
  });
  it("gain: a gain curve on each note, velocity untouched", () => {
    const s = soundFor(N, marks, { settings: { dynamicsMode: "gain" } });
    expect(s.get(a)?.velocity).toBeUndefined();
    expect(s.get(a)?.expression?.gain).toEqual([
      { time: 0, value: 0.6 },
      { time: 1, value: 0.6 },
    ]);
    expect(s.get(d)?.expression?.gain?.[0].value).toBe(1.4);
  });
  it("both: velocity and gain each take the square root, together the whole factor", () => {
    const s = soundFor(N, marks, { settings: { dynamicsMode: "both" } });
    expect(s.get(a)?.velocity).toBeCloseTo(Math.sqrt(0.6), 6);
    expect(s.get(a)?.expression?.gain?.[0].value).toBeCloseTo(Math.sqrt(0.6), 3);
    expect(startLevel(s, a)).toBeCloseTo(0.6, 2);
    expect(startLevel(s, c)).toBeCloseTo(1.4, 2);
  });
  it("default: velocity for steps", () => {
    expect(soundFor(N, marks).get(a)).toEqual({ velocity: 0.6 });
  });
});

describe("hairpins", () => {
  it("across several notes, ramp velocity from the level before to the next dynamic", () => {
    // p ... crescendo over the first four notes ... f
    const v = velocities({ [a]: dyn("p"), [e]: dyn("f") }, [cresc(a, d)]);
    expect(v.map((x) => +x.toFixed(3))).toEqual([0.6, 0.8, 1, 1.2, 1.2]);
  });

  it("a diminuendo runs down to the next dynamic", () => {
    const v = velocities({ [a]: dyn("f"), [e]: dyn("p") }, [cresc(a, d, "diminuendo")]);
    expect(v.map((x) => +x.toFixed(3))).toEqual([1.2, 1, 0.8, 0.6, 0.6]);
  });

  it("with no dynamic after it, goes one step up (or down) the scale", () => {
    expect(velocities({ [a]: dyn("p") }, [cresc(a, c)]).map((x) => +x.toFixed(3))).toEqual([0.6, 0.7, 0.8, 0.8, 0.8]);
    expect(velocities({ [a]: dyn("f") }, [cresc(a, c, "diminuendo")]).map((x) => +x.toFixed(3))).toEqual([1.2, 1.1, 1, 1, 1]);
  });

  it("starts from mf when nothing was written before", () => {
    expect(velocities({ [d]: dyn("f") }, [cresc(a, c)]).map((x) => +x.toFixed(3))).toEqual([1, 1.1, 1.2, 1.2, 1.2]);
  });

  it("stops at the next dynamic when that comes inside the hairpin", () => {
    const v = velocities({ [a]: dyn("p"), [c]: dyn("f") }, [cresc(a, e)]);
    expect(v.map((x) => +x.toFixed(3))).toEqual([0.6, 0.9, 1.2, 1.2, 1.2]);
  });

  it("on a single long note, uses a gain curve on that note and keeps the start velocity", () => {
    const long = [note(60, 0, 4), note(62, 4, 1)];
    const s = soundFor(long, { [long[0].id]: dyn("p"), [long[1].id]: dyn("f") }, { ranges: [cresc(long[0].id, long[0].id)] });
    expect(s.get(long[0].id)?.velocity).toBe(0.6);
    const gain = s.get(long[0].id)?.expression?.gain;
    expect(at(gain, 0)).toBe(1);
    expect(at(gain, 4)).toBe(2); // 0.6 -> 1.2 relative to the start level
    expect(startLevel(s, long[0].id)).toBeCloseTo(0.6, 3);
    expect(endLevel(s, long[0].id)).toBeCloseTo(1.2, 3);
    expect(s.get(long[1].id)).toEqual({ velocity: 1.2 }); // the next note starts at the new level
  });

  it("on a single note: velocity mode cannot swell, gain mode swells the whole way, both splits it", () => {
    const long = [note(60, 0, 4), note(62, 4, 1)];
    const marks = { [long[0].id]: dyn("p"), [long[1].id]: dyn("f") };
    const ranges = [cresc(long[0].id, long[0].id)];
    const sound = (mode: DynamicsMode) => soundFor(long, marks, { ranges, settings: { dynamicsMode: mode } });
    const v = sound("velocity").get(long[0].id)!;
    expect(v).toEqual({ velocity: 0.6 });
    const g = sound("gain").get(long[0].id)!;
    expect(g.velocity).toBeUndefined();
    expect(at(g.expression?.gain, 0)).toBe(0.6);
    expect(at(g.expression?.gain, 4)).toBe(1.2);
    const both = sound("both");
    expect(startLevel(both, long[0].id)).toBeCloseTo(0.6, 2);
    expect(endLevel(both, long[0].id)).toBeCloseTo(1.2, 2);
  });

  it("in gain mode swells inside each note across a multi-note hairpin", () => {
    const s = soundFor(N, { [a]: dyn("p"), [e]: dyn("f") }, { ranges: [cresc(a, d)], settings: { dynamicsMode: "gain" } });
    expect(startLevel(s, a)).toBeCloseTo(0.6, 3);
    expect(endLevel(s, a)).toBeCloseTo(0.8, 3); // up to where the next note starts
    expect(startLevel(s, d)).toBeCloseTo(1.2, 3);
  });

  it("a hairpin whose end note is before its start note runs the same way", () => {
    const forward = velocities({ [a]: dyn("p"), [e]: dyn("f") }, [cresc(a, d)]);
    expect(velocities({ [a]: dyn("p"), [e]: dyn("f") }, [cresc(d, a)])).toEqual(forward);
  });
});

describe("the timeline", () => {
  it("says who owns each note's level", () => {
    const instances: MarkInstance[] = [
      { mark: "dynamic", note: a, data: { level: "p" } },
      { mark: "hairpin", note: b, to: c, data: { direction: "crescendo" } },
    ];
    const t = dynamicsTimeline(N, instances);
    expect([a, b, c, d, e].map((id) => t.get(id)?.owner)).toEqual(["dynamic", "hairpin", "hairpin", "hairpin", "hairpin"]);
  });
});
