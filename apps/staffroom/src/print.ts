/**
 * The printed page: A4 portrait geometry, the plain-ink paint, and the cut of a drawn score into pages by whole systems. Pure, so the
 * page breaks can be tested without a browser; the drawing itself is export/pages.ts.
 *
 * Reads: nothing (the systems are passed in).
 */

import type { Paint } from "./render";

export const PAGE_MM = { width: 210, height: 297 } as const;
/** Margins in millimetres; the bottom one also holds the page number. */
export const MARGIN_MM = { left: 15, right: 15, top: 15, bottom: 18 } as const;
/** The editor draws a five-line staff 40 px high; on paper it is 7 mm, so one layout pixel is this many millimetres. */
export const MM_PER_PX = 7 / 40;
/** The width the score is laid out at, in layout pixels: the page between its side margins. */
export const PRINT_WIDTH = Math.floor((PAGE_MM.width - MARGIN_MM.left - MARGIN_MM.right) / MM_PER_PX);
/** Room above the first system of page 1 for the title (and, with one, the line under it), in millimetres. */
export const TITLE_MM = 14;
export const SUBTITLE_MM = 7;

/** Black on white and nothing else: no selection, agent or rest colour. */
export const PRINT_PAINT: Paint = { ink: "#000000", you: "#000000", agent: "#000000", muted: "#000000" };

/** The vertical extent a system owns in the drawn score, in layout pixels (`slotTop` and `slotBottom` of its box). */
export type Slot = Readonly<{ slotTop: number; slotBottom: number }>;
export type PageCut = Readonly<{
  /** The first and last system on the page (indexes into the slots). */
  first: number;
  last: number;
  /** The part of the drawn score the page shows, in layout pixels from its top. */
  from: number;
  to: number;
}>;

/** How tall the music may be on a page, in layout pixels, with `above` millimetres of the top taken by a title. */
export const roomPx = (above = 0) => (PAGE_MM.height - MARGIN_MM.top - MARGIN_MM.bottom - above) / MM_PER_PX;

/**
 * Cut the systems into pages: each page takes systems while they fit in `firstRoom` pixels (page 1, under the title) or `room` (every other
 * page). A page always holds at least one system, so one taller than the page still gets its own.
 */
export function paginate(slots: readonly Slot[], firstRoom: number, room: number): PageCut[] {
  const pages: PageCut[] = [];
  let first = 0;
  while (first < slots.length) {
    const limit = pages.length ? room : firstRoom;
    let last = first;
    while (last + 1 < slots.length && slots[last + 1].slotBottom - slots[first].slotTop <= limit) last++;
    pages.push({ first, last, from: slots[first].slotTop, to: slots[last].slotBottom });
    first = last + 1;
  }
  return pages;
}

/** A vertical stretch of ink in the drawn score, in layout pixels from its top. */
export type Ink = readonly [from: number, to: number];

/**
 * Where to cut the score between two systems: in the middle of the widest clear band of paper within `reach` pixels of the boundary the
 * layout gives (what a system hangs below its slot, such as a pedal line, is not cut through). With no clear band there, the boundary itself.
 */
export function cutBetween(ink: readonly Ink[], boundary: number, reach: number): number {
  const lo = boundary - reach;
  const hi = boundary + reach;
  const near = ink.filter(([from, to]) => to > lo && from < hi).sort((a, b) => a[0] - b[0]);
  let best: [number, number] | undefined;
  let edge = lo;
  for (const [from, to] of near) {
    if (from > edge && (!best || from - edge > best[1] - best[0])) best = [edge, from];
    edge = Math.max(edge, to);
  }
  if (hi > edge && (!best || hi - edge > best[1] - best[0])) best = [edge, hi];
  return best && best[1] - best[0] >= 2 ? (best[0] + best[1]) / 2 : boundary;
}
