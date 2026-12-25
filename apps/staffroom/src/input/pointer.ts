/**
 * Pointer input on the score: hit testing of notes and rests, selection, Shift+click ranges, and moving the input cursor.
 *
 * Reads: `state.layout`, `state.input`.
 */

import { proposals } from "../app/agent-session";
import { wrap } from "../app/dom";
import { context, map, mine, parts, syncMine, tabOf } from "../app/model";
import { endTriplet, state } from "../app/state";
import { extendSelection, selectHit, selectMeasures } from "../edit/entry";
import type { Layout } from "../render";
import { toBeats } from "@audiorective/score";
import { staffBox } from "../ui/overlay";
import { scheduleRender } from "../ui/render-loop";

/** A drag along a staff longer than this selects whole measures. */
const DRAG = 28;

/** Clicks on the score: accept or drop a proposal, select, extend a range, move the input cursor; a drag selects whole measures. */
export function bindPointer() {
  wrap.addEventListener("pointerdown", (ev) => {
    const t = ev.target as HTMLElement;
    const accept = t.closest<HTMLElement>("[data-accept]")?.dataset.accept;
    const drop = t.closest<HTMLElement>("[data-drop]")?.dataset.drop;
    if (accept || drop) {
      const measure = Number(accept ?? drop);
      if (accept) proposals.accept({ measure });
      else proposals.drop({ measure });
      ev.preventDefault();
      return;
    }
    if (!state.layout) return;
    void context.resume();
    const r = wrap.getBoundingClientRect();
    const x = ev.clientX - r.left;
    const y = ev.clientY - r.top;
    const box = state.layout.staves.find((s) => x >= s.x && x <= s.x + s.width && y >= s.top - 28 && y <= s.bottom + 28);
    if (!box) {
      state.selection = null;
      syncMine(null, []);
      scheduleRender();
      return;
    }
    // A staff can carry two parts (SATB); every voice drawn on the clicked staff is a candidate.
    const rowTop = box.top;
    const sameRow = (h: Layout["hits"][number]) => h.measure === box.measure && staffBox(h.part, h.staff, h.measure)?.top === rowTop;
    // A part written in numbers under its staff has two sets of targets for the same notes; either may be clicked.
    const hits = [...state.layout.hits, ...state.layout.numbered].filter(sameRow);
    const rowParts = state.layout.staves.filter((s) => s.top === rowTop && s.measure === box.measure);
    let best: (typeof hits)[number] | undefined;
    let bestKey = 0;
    let bestD = Infinity;
    for (const h of hits) {
      const dx = Math.abs(h.x - x);
      if (dx > 14) continue;
      if (h.rest) {
        // A rest of the second voice sits at the same place along the bar as the first voice's: the click's height tells them apart.
        const d = dx + (h.ys.length ? Math.abs(h.ys[0] - y) * 0.6 : 0);
        if (d < bestD) [best, bestD, bestKey] = [h, d, 0];
        continue;
      }
      h.ys.forEach((yy, k) => {
        const d = dx + Math.abs(yy - y) * 0.6;
        if (Math.abs(yy - y) < 12 && d < bestD) [best, bestD, bestKey] = [h, d, k];
      });
    }
    if (ev.shiftKey && !state.input && best && !best.rest && state.selection?.kind === "notes" && state.selection.part === best.part) {
      extendSelection(best.noteIds[bestKey]);
      return;
    }
    if (state.input) {
      // In input mode a click moves the cursor to the nearest column at or before the click.
      const cols = state.layout.columns.get(box.measure) ?? [];
      const col = [...cols].reverse().find((c) => c.x <= x + 8) ?? cols[0];
      // Upper half of a shared staff types into its first voice, lower half into the second.
      const target = rowParts.length > 1 && y > (box.top + box.bottom) / 2 ? rowParts[1] : rowParts[0];
      const tuning = tabOf(target.part, target.staff);
      const string = tuning
        ? Math.max(1, Math.min(tuning.length, Math.round(((y - box.top) / (box.bottom - box.top)) * (tuning.length - 1)) + 1))
        : 1;
      endTriplet();
      state.input = { part: target.part, staff: target.staff, pos: col ? col.start : map().measures[box.measure].startTick, string };
      mine.point({ trackId: parts()[target.part].trackId, beat: toBeats(state.input.pos) });
      scheduleRender();
      return;
    }
    if (ev.button === 0 && ev.pointerType !== "touch") dragMeasures(ev.clientX, box); // a finger scrolls the page
    if (best) selectHit(best, best.rest ? undefined : bestKey);
    else {
      const rest = hits.filter((h) => h.rest).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
      if (rest && Math.abs(rest.x - x) < 40) selectHit(rest);
      else {
        state.selection = null;
        syncMine(null, []);
        scheduleRender();
      }
    }
  });
}

/** Follow a drag that started at `x0` in the measure of `box`, along its staff, and select the measures it covers. */
function dragMeasures(x0: number, box: Layout["staves"][number]) {
  let dragging = false;
  let last = -1;
  const move = (ev: PointerEvent) => {
    dragging ||= Math.abs(ev.clientX - x0) > DRAG;
    if (!dragging || !state.layout) return;
    const r = wrap.getBoundingClientRect();
    const [x, y] = [ev.clientX - r.left, ev.clientY - r.top];
    // The staves of the part the drag began on; the pointer may leave them up or down, and may go on to another system.
    const mine = state.layout.staves.filter((s) => s.part === box.part && s.staff === box.staff);
    const system = [...state.layout.systems].sort((a, b) => Math.abs((a.top + a.bottom) / 2 - y) - Math.abs((b.top + b.bottom) / 2 - y))[0];
    const row = mine.filter((s) => s.system === system.system);
    const over = row.find((s) => x <= s.x + s.width) ?? row[row.length - 1];
    if (!over || over.measure === last) return;
    last = over.measure;
    selectMeasures(box.part, box.staff, box.measure, over.measure);
  };
  const stop = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", stop);
    removeEventListener("pointercancel", stop);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", stop);
  addEventListener("pointercancel", stop);
}
