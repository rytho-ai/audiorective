import { describe, expect, it } from "vitest";
import { CHIP, chipSpot, type Box } from "../src/ui/chip-spot";

const [LEFT, RIGHT, TOP] = [100, 400, 200];
const box = (left: number, right: number, top: number, bottom: number): Box => ({ left, right, top, bottom });
const clear = (at: { x: number; y: number }, b: Box) =>
  b.left >= at.x + CHIP.width || b.right <= at.x || b.top >= at.y + CHIP.height || b.bottom <= at.y;

describe("chipSpot", () => {
  it("stays at the right end when nothing is there", () => {
    expect(chipSpot(LEFT, RIGHT, TOP, [])).toEqual({ x: RIGHT - CHIP.width, y: TOP });
    expect(chipSpot(LEFT, RIGHT, TOP, [box(110, 140, 190, 240)])).toEqual({ x: RIGHT - CHIP.width, y: TOP });
  });

  it("rises just enough to clear an accidental under it", () => {
    const sharp = box(362, 372, 222, 250);
    const at = chipSpot(LEFT, RIGHT, TOP, [sharp]);
    expect(at.x).toBe(RIGHT - CHIP.width);
    expect(at.y).toBeLessThan(TOP);
    expect(at.y).toBeGreaterThan(TOP - 12);
    expect(clear(at, sharp)).toBe(true);
  });

  it("moves left when a tall note leaves no room above", () => {
    const tall = box(370, 385, 100, 260);
    const at = chipSpot(LEFT, RIGHT, TOP, [tall]);
    expect(at.y).toBe(TOP);
    expect(at.x).toBeGreaterThanOrEqual(LEFT);
    expect(clear(at, tall)).toBe(true);
  });

  it("does not rise onto the staff above", () => {
    const taken = [box(362, 372, 222, 250), box(0, 1000, 150, 198)];
    const at = chipSpot(LEFT, RIGHT, TOP + 2, taken);
    for (const b of taken) expect(clear(at, b)).toBe(true);
  });

  it("keeps its usual place, inside the page, when nothing is free", () => {
    expect(chipSpot(LEFT, RIGHT, TOP, [box(0, 1000, 0, 1000)])).toEqual({ x: RIGHT - CHIP.width, y: TOP });
  });
});
