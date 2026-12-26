import { describe, expect, it } from "vitest";
import { fingering, place, type Note } from "../src/fingering";
import { OPEN, nextFinger } from "../src/bass-model.js";
import { PIECES, plan } from "../src/score";

const n = (at: number, midi: number, extra: Partial<Note> = {}): Note => ({ at, midi, length: 0.4, velocity: 0.8, ...extra });

describe("fingering", () => {
  it("reaches every note of both pieces with a finger inside a four-fret hand", () => {
    for (const piece of PIECES) {
      const p = plan(piece);
      for (const h of p.notes) {
        expect(OPEN[h.string]! + h.fret).toBe(h.midi);
        expect(h.fret).toBeGreaterThanOrEqual(0);
        expect(h.fret).toBeLessThanOrEqual(20);
        if (h.fret === 0) expect(h.finger).toBe(0);
        else {
          expect(h.finger).toBeGreaterThanOrEqual(1);
          expect(h.finger).toBeLessThanOrEqual(4);
          expect(h.fret - h.position + 1).toBe(h.finger);
        }
      }
      expect(p.duration).toBeGreaterThan(20);
    }
  });

  it("stays in position for a line that fits one hand", () => {
    const got = fingering([n(0, 36), n(0.5, 38, {}), n(1, 41), n(1.5, 43), n(2, 36)]);
    expect(new Set(got.filter((f) => f.fret).map((f) => f.position)).size).toBe(1);
  });

  it("slides along one string with one finger and does not pluck", () => {
    const [a, b] = fingering([n(0, 45), n(0.5, 50, { slide: true })]);
    expect(b!.string).toBe(a!.string);
    expect(b!.finger).toBe(a!.finger);
    expect(b!.fret - a!.fret).toBe(5);
    expect(b!.pluck).toBeNull();
  });

  it("hammers on the ringing string inside the same hand", () => {
    const [a, b] = fingering([n(0, 43), n(0.3, 45, { hammer: true })]);
    expect(b!.string).toBe(a!.string);
    expect(b!.position).toBe(a!.position);
    expect(b!.pluck).toBeNull();
  });

  it("alternates index and middle, and rakes down to a lower string", () => {
    const same = fingering([n(0, 43), n(0.3, 43), n(0.6, 43), n(0.9, 43)]);
    expect(same.map((f) => f.pluck)).toEqual([0, 1, 0, 1]);
    expect(nextFinger({ finger: 1, string: 2 }, 1, 0.3)).toBe(1);
    expect(nextFinger({ finger: 1, string: 1 }, 2, 0.3)).toBe(0);
    expect(nextFinger({ finger: 1, string: 2 }, 1, 2)).toBe(0);
  });

  it("refuses a note the bass does not have and places live notes near the hand", () => {
    expect(() => fingering([n(0, 20)])).toThrow(RangeError);
    expect(place(45, 2).fret).toBeLessThanOrEqual(7);
    expect(OPEN[place(45, 7).string]! + place(45, 7).fret).toBe(45);
  });
});
