import { describe, expect, it } from "vitest";
import { Pattern } from "../src/engine/pattern";

describe("pattern and the bar-line commit", () => {
  it("a tap cycles the note forward through the seven slots and the secondary tap clears", () => {
    const p = new Pattern();
    const seen: number[] = [];
    for (let i = 0; i < 7; i++) {
      p.set(3, p.next(3, false), false);
      seen.push(p.pending[3]!);
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 0]);
    p.set(3, 5, false);
    expect(p.next(3, true)).toBe(0);
  });

  it("while playing, an edit waits for the bar line", () => {
    const p = new Pattern();
    expect(p.set(0, 2, false)).toBe(false);
    expect(p.pending[0]).toBe(2);
    expect(p.heard[0]).toBe(0);
    p.latch();
    expect(p.heard[0]).toBe(2);
  });

  it("an edit while the next bar line is scheduled but not started is heard on it, and says so", () => {
    const p = new Pattern();
    p.set(5, 4, false);
    p.latch(); // the bar line is given to the audio thread
    expect(p.set(5, 6, true)).toBe(true); // an edit before it starts
    expect(p.heard[5]).toBe(6);
    expect(p.set(5, 6, true)).toBe(false); // the same slot again: nothing to re-issue
  });

  it("stopped, pending is heard at once", () => {
    const p = new Pattern();
    p.set(1, 3, true);
    expect(p.heard[1]).toBe(3);
    p.set(2, 1, false);
    p.settle();
    expect(p.heard).toEqual(p.pending);
  });
});
