/**
 * The two strokes of a crescendo or diminuendo hairpin, as plain numbers.
 *
 * Engraving practice (Behind Bars): the open end of a hairpin is about one staff space wide and stays that wide however long the
 * hairpin is; only its slope changes. A hairpin that goes on after a line break is not cut at a closed point or a full opening:
 * the piece before the break ends part open, and the piece after it starts part open, so the eye reads one continuous swell.
 */

/** Height of the open end of a hairpin, in pixels at the score's scale (one staff space is 10 px), the same for every length. */
export const HAIRPIN_OPEN = 11;
/** How open the stroke is, as a share of `HAIRPIN_OPEN`, where a hairpin is cut by a system break. */
const BREAK_OPEN = 0.5;
/** A middle piece (a hairpin over three or more systems) keeps a gentle slope: these shares at its two ends, growing or closing. */
const MIDDLE_NEAR = 0.4;
const MIDDLE_FAR = 0.6;

export type HairpinShape = {
  /** x of the left and right ends, and y of the middle line the two strokes open around. */
  x0: number;
  x1: number;
  y: number;
  /** true: opens toward the right (crescendo). */
  crescendo: boolean;
  /** This piece goes on from the system before (its start is cut) / goes on in the next system (its end is cut). */
  continued?: boolean;
  continues?: boolean;
};

export type HairpinStrokes = {
  /** The opening (full height between the two strokes) at the left and right end. */
  openLeft: number;
  openRight: number;
  /** [x, y] of the two ends of the upper stroke and of the lower stroke. */
  upper: [[number, number], [number, number]];
  lower: [[number, number], [number, number]];
};

/** How open each end is: a closed end is 0, an open end is `HAIRPIN_OPEN`, an end cut by a system break is partly open. */
export function hairpinOpenings(shape: Pick<HairpinShape, "crescendo" | "continued" | "continues">): { left: number; right: number } {
  const { crescendo, continued, continues } = shape;
  // `grows` is the end of the swell that is further along: open for a crescendo's right end, a diminuendo's left end.
  const near = crescendo ? continued : continues; // the closed-point end of the whole mark lies inside this piece unless this is set
  const far = crescendo ? continues : continued;
  let closedEnd = near ? BREAK_OPEN : 0;
  let openEnd = far ? BREAK_OPEN : 1;
  if (near && far) {
    closedEnd = MIDDLE_NEAR;
    openEnd = MIDDLE_FAR;
  }
  const a = closedEnd * HAIRPIN_OPEN;
  const b = openEnd * HAIRPIN_OPEN;
  return crescendo ? { left: a, right: b } : { left: b, right: a };
}

export function hairpinStrokes(shape: HairpinShape): HairpinStrokes {
  const { left, right } = hairpinOpenings(shape);
  const { x0, x1, y } = shape;
  return {
    openLeft: left,
    openRight: right,
    upper: [
      [x0, y - left / 2],
      [x1, y - right / 2],
    ],
    lower: [
      [x0, y + left / 2],
      [x1, y + right / 2],
    ],
  };
}

type Ctx = {
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  stroke(): unknown;
  closePath(): unknown;
  save(): unknown;
  restore(): unknown;
  setLineWidth(w: number): unknown;
};

/** A hairpin ready to be drawn in a VexFlow context after the rest of the score (it has the `setContext` / `draw` of a VexFlow element). */
export class Hairpin {
  private ctx?: Ctx;
  constructor(private readonly shape: () => HairpinShape) {}
  setContext(ctx: Ctx): this {
    this.ctx = ctx;
    return this;
  }
  draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { upper, lower } = hairpinStrokes(this.shape());
    ctx.save();
    ctx.setLineWidth(1.3);
    ctx.beginPath();
    ctx.moveTo(...upper[0]);
    ctx.lineTo(...upper[1]);
    ctx.moveTo(...lower[0]);
    ctx.lineTo(...lower[1]);
    ctx.stroke();
    ctx.closePath();
    ctx.restore();
  }
}
