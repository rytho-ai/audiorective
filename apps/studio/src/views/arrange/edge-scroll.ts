import { HEADER_W, ORIGIN_W } from "../../layout";
import type { ArrangeView } from "./arrange-ctx";

const ZONE = 48;
const MAX_SPEED = 28; // px per frame

/**
 * Auto-scroll the arrangement while a gesture holds the pointer near the left/right edge, and grow the
 * timeline when the right end is reached (so a clip can be dragged past the old end of the song).
 * `tick` is called after every scroll step so the gesture can recompute from the last pointer position.
 * `scrolled()` is how far the scroller moved since the gesture began (add it to the pointer delta).
 */
export function startEdgeScroll(view: ArrangeView, tick: () => void) {
  const s = view.scroll;
  const startLeft = s.scrollLeft;
  let x = 0;
  let active = false;
  let raf = 0;
  const loop = () => {
    raf = requestAnimationFrame(loop);
    if (!active) return;
    const r = s.getBoundingClientRect();
    let v = 0;
    if (x > r.right - ZONE) v = Math.min(1, (x - (r.right - ZONE)) / ZONE) * MAX_SPEED;
    else if (x < r.left + HEADER_W + ZONE) v = -Math.min(1, (r.left + HEADER_W + ZONE - x) / ZONE) * MAX_SPEED;
    if (!v) return;
    if (v > 0) view.extend((s.scrollLeft + s.clientWidth + v * 4 - ORIGIN_W) / view.pxPerBeat);
    const before = s.scrollLeft;
    s.scrollLeft = Math.max(0, before + v);
    if (s.scrollLeft !== before) tick();
  };
  raf = requestAnimationFrame(loop);
  return {
    /** Feed the latest pointer x. */
    update(clientX: number) {
      x = clientX;
      active = true;
    },
    scrolled: () => s.scrollLeft - startLeft,
    stop() {
      cancelAnimationFrame(raf);
    },
  };
}
