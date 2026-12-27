import { describe, expect, it } from "vitest";
import type { Note } from "../src/fingering";
import { PIECES, SLIDE_TIME, plan, strokes, travel } from "../src/score";

const line = (bpm: number, notes: Partial<Note>[]) =>
  plan({ id: "x", title: "x", bpm, beats: 8, notes: notes.map((n) => ({ at: 0, midi: 40, length: 1, velocity: 0.8, ...n })) });

/** Semitones the string sounds at `t`, by the stroke that rings then. */
const sounding = (list: ReturnType<typeof strokes>, t: number) => {
  const s = list.findLast((x) => x.on <= t)!;
  const points = s.expression?.pitch ?? [];
  const at = t - s.on;
  const k = points.findIndex((p) => p.time >= at - 1e-9);
  const [a, b] = [points[k - 1], points[k]];
  // straight lines between the points, the first and the last value outside them
  const cents = b ? (a ? a.value + ((b.value - a.value) * (at - a.time)) / (b.time - a.time) : b.value) : (points.at(-1)?.value ?? 0);
  return s.midi + cents / 100;
};

describe("what the instrument plays", () => {
  const plans = [
    ...PIECES.map((p) => plan(p)),
    ...PIECES.map((p) => plan(p, 160)),
    line(160, [{ at: 1 }, { at: 1.25, midi: 42, length: 0.1, slide: true }, { at: 1.5, midi: 44, slide: true }, { at: 1.6, midi: 45, hammer: true }]),
  ];
  it("plucks once for a note with slides and hammer-ons after it", () => {
    for (const p of plans) expect(strokes(p)).toHaveLength(p.notes.filter((n) => !n.slide && !n.hammer).length);
  });
  it("never strikes a string that is held, which would pluck it again", () => {
    for (const p of plans)
      for (let i = 0; i < 4; i++) {
        const own = strokes(p).filter((s) => s.string === i);
        own.forEach((s, k) => k && expect(s.on).toBeGreaterThan(own[k - 1]!.end));
      }
  });
  it("reaches the pitch of every slid and hammered note in time", () => {
    for (const p of plans) {
      const list = strokes(p);
      p.notes.forEach((n, i) => {
        // a slide hurries when the next slid or hammered note comes early
        const at = n.slide ? Math.min(n.on + SLIDE_TIME, (p.notes[i + 1]?.on ?? Infinity) - 1e-4) : n.on;
        if ((n.slide || n.hammer) && at < n.end) expect(sounding(list, at)).toBeCloseTo(n.midi, 6);
      });
    }
  });
  it("slides as the finger does", () => {
    const p = plan(PIECES.find((x) => x.id === "lantern")!);
    const i = p.notes.findIndex((n) => n.slide);
    const [from, to] = [p.notes[i - 1]!, p.notes[i]!];
    for (let u = 0; u <= 1; u += 0.05) {
      const finger = from.midi + (to.midi - from.midi) * travel(u);
      expect(Math.abs(sounding(strokes(p), to.on + u * SLIDE_TIME) - finger)).toBeLessThan(0.03);
    }
  });
});
