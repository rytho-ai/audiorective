import { describe, expect, it } from "vitest";
import type { Note } from "../src/fingering";
import { PIECES, plan } from "../src/score";

const line = (bpm: number, notes: Partial<Note>[]) =>
  plan({ id: "x", title: "x", bpm, beats: 8, notes: notes.map((n) => ({ at: 0, midi: 40, length: 1, velocity: 0.8, ...n })) });

describe("a line written by someone else", () => {
  it("never asks for a note that ends before it begins", () => {
    for (const p of [
      line(160, [{ at: 1 }, { at: 2, midi: 43, length: 0.05 }, { at: 2.05, midi: 45 }]),
      line(160, [{ at: 1 }, { at: 1.125, midi: 42, length: 0.1, slide: true }, { at: 1.25, midi: 40 }]),
      line(160, [{ at: 1 }, { at: 1.25, midi: 42, length: 0.1, slide: true }, { at: 1.5, midi: 40, slide: true }]),
      ...PIECES.map((x) => plan(x, 160)),
    ])
      p.notes.forEach((n, i) => {
        expect(n.end, `note ${i}`).toBeGreaterThan(n.on);
        if (i) expect(n.on, `note ${i}`).toBeGreaterThan(p.notes[i - 1]!.on);
      });
  });
});
