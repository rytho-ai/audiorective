import { h } from "../../dom";
import { collapse, reduced, slideFrom, spawn, animate, DUR } from "../../motion";

/**
 * Continuity for the arrangement, whose DOM is rebuilt on every edit.
 * Before a rebuild we remember where every clip and row sat; after it we compare:
 *   - a clip or row that moved slides from its old place (FLIP), so undo / redo / an agent edit shows what changed;
 *   - a new one grows out of its own position;
 *   - a removed one leaves a short-lived ghost that collapses where it was.
 * The person's own drags keep their dropped offset until the rebuild, so the snapshot sees where they landed and they settle without a jump.
 * Positions come from offset*, which transforms of running animations never disturb.
 */

interface ClipPos {
  x: number;
  y: number;
  w: number;
  h: number;
  trackId: string;
  color: string;
  title: string;
}
interface RowPos {
  y: number;
  h: number;
  label: string;
  edge: string;
}
export interface ArrangeSnapshot {
  project: unknown;
  pxPerBeat: number;
  clips: Map<string, ClipPos>;
  rows: Map<string, RowPos>;
}

const rowKey = (row: HTMLElement): string | null => {
  const lane = row.querySelector<HTMLElement>(":scope > .arr-lane");
  if (row.classList.contains("add-row")) return "add";
  if (!lane) return null;
  if (lane.dataset.autoLane) return `a:${lane.dataset.trackId}:${lane.dataset.autoLane}`;
  return lane.dataset.trackId ?? null;
};

export function captureArrange(scroll: HTMLElement, project: unknown, pxPerBeat: number): ArrangeSnapshot | null {
  const inner = scroll.querySelector<HTMLElement>(".arr-inner");
  if (!inner || reduced()) return null;
  const clips = new Map<string, ClipPos>();
  const rows = new Map<string, RowPos>();
  for (const row of Array.from(inner.querySelectorAll<HTMLElement>(":scope > .arr-row"))) {
    const key = rowKey(row);
    if (!key) continue;
    const name = row.querySelector<HTMLElement>(".name, .lbl");
    rows.set(key, {
      y: row.offsetTop,
      h: row.offsetHeight,
      label: name?.textContent ?? "",
      edge: row.querySelector<HTMLElement>(".edge")?.style.background ?? "",
    });
    const lane = row.querySelector<HTMLElement>(":scope > .arr-lane");
    if (!lane || lane.dataset.autoLane) continue;
    for (const el of Array.from(lane.querySelectorAll<HTMLElement>(":scope > .arr-clip[data-clip-id]"))) {
      // a clip the person just dropped still carries its drag offset as an inline translate: that is where it is on screen
      const drag = /translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(el.style.transform);
      clips.set(el.dataset.clipId!, {
        x: lane.offsetLeft + el.offsetLeft + (drag ? Number(drag[1]) : 0),
        y: row.offsetTop + el.offsetTop + (drag ? Number(drag[2]) : 0),
        w: el.offsetWidth,
        h: el.offsetHeight,
        trackId: lane.dataset.trackId ?? "",
        color: el.style.getPropertyValue("--clip-tone"),
        title: el.querySelector(".title")?.textContent ?? "",
      });
    }
  }
  return { project, pxPerBeat, clips, rows };
}

/** Compare the fresh DOM with the snapshot taken before the rebuild and play the continuity motion. */
export function playArrangeMotion(before: ArrangeSnapshot | null, scroll: HTMLElement, project: unknown, pxPerBeat: number): void {
  if (!before || before.project !== project || before.pxPerBeat !== pxPerBeat || reduced()) return;
  const inner = scroll.querySelector<HTMLElement>(".arr-inner");
  if (!inner) return;

  // ---- rows
  const rowEls = new Map<string, HTMLElement>();
  const rowDy = new Map<string, number>();
  const seen = new Set<string>();
  for (const row of Array.from(inner.querySelectorAll<HTMLElement>(":scope > .arr-row"))) {
    const key = rowKey(row);
    if (!key) continue;
    seen.add(key);
    rowEls.set(key, row);
    const old = before.rows.get(key);
    if (!old) {
      // a new row grows in; the rows below slide down to make room
      animate(
        row,
        [
          { opacity: 0, transform: "translateY(-10px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        DUR.spawn,
      );
      rowDy.set(key, 0);
      continue;
    }
    const dy = old.y - row.offsetTop;
    rowDy.set(key, dy);
    slideFrom(row, 0, dy);
  }
  for (const [key, old] of before.rows) {
    if (seen.has(key)) continue;
    // a removed row leaves a ghost that collapses in place
    const ghost = h(
      "div",
      { class: "arr-row-ghost", style: { top: `${old.y}px`, height: `${old.h}px` } },
      h("span", { class: "edge", style: { background: old.edge || "var(--muted)" } }),
      h("span", { class: "name" }, old.label),
    );
    inner.append(ghost);
    collapse(ghost, DUR.spawn);
  }

  // ---- clips
  const now = new Map<string, HTMLElement>();
  for (const el of Array.from(inner.querySelectorAll<HTMLElement>(".arr-lane:not(.auto-lane) > .arr-clip[data-clip-id]")))
    now.set(el.dataset.clipId!, el);
  let created = 0;
  for (const [id, el] of now) {
    const old = before.clips.get(id);
    const lane = el.parentElement as HTMLElement;
    const row = lane.parentElement as HTMLElement;
    if (!old) {
      if (++created <= 80) spawn(el);
      continue;
    }
    const key = rowKey(row);
    if (!key || !before.rows.has(key)) continue; // rides along with its new row
    const x = lane.offsetLeft + el.offsetLeft;
    const y = row.offsetTop + el.offsetTop;
    slideFrom(el, old.x - x, old.y - y - (rowDy.get(key) ?? 0));
  }
  for (const [id, old] of before.clips) {
    if (now.has(id) || !seen.has(old.trackId)) continue;
    // a removed clip: its ghost fades out where it was (unless its whole row went away with it)
    const ghost = h(
      "div",
      {
        class: "arr-clip arr-clip-ghost",
        style: { left: `${old.x}px`, top: `${old.y}px`, width: `${old.w}px`, height: `${old.h}px` },
      },
      h("span", { class: "title" }, old.title),
    );
    ghost.style.setProperty("--clip-tone", old.color);
    inner.append(ghost);
    collapse(ghost, DUR.spawn);
  }
}
