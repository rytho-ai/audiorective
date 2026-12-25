/** Where a proposal's ✓ ✕ chip goes: near the top right corner of the measure's box, clear of every note, accidental and staff. Pure geometry, no DOM. */

/** A rectangle on the page, in pixels. */
export type Box = Readonly<{ left: number; right: number; top: number; bottom: number }>;

export const CHIP = { width: 58, height: 26 } as const;
/** Air kept between the chip and what is drawn. */
const AIR = 3;
const STEP = 4;
/** How far the chip may rise above its usual place before it covers something after all. */
const LIFT_MAX = 72;

/**
 * The top left corner of the chip for a measure from `left` to `right`, `top` being its usual y. It takes the free place nearest to the usual
 * one (the right end), rising before it moves left; with no free place it stays at the usual one.
 */
export function chipSpot(left: number, right: number, top: number, taken: readonly Box[]): { x: number; y: number } {
  const home = { x: right - CHIP.width, y: top };
  let best: { x: number; y: number; cost: number } | undefined;
  for (let lift = 0; lift <= LIFT_MAX && top - lift >= 0; lift += STEP)
    for (let slide = 0; slide === 0 || home.x - slide >= left; slide += STEP) {
      const cost = lift + slide * 2;
      if (best && cost >= best.cost) break;
      const [x, y] = [home.x - slide, top - lift];
      const covers = taken.some((b) => b.left < x + CHIP.width + AIR && b.right > x - AIR && b.top < y + CHIP.height + AIR && b.bottom > y - AIR);
      if (!covers) best = { x, y, cost };
    }
  return best ? { x: best.x, y: best.y } : home;
}
