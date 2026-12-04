import { effect } from "@audiorective/core";
import type { ProjectTrack } from "@audiorective/daw/project";
import type { ArrangeView } from "../arrange/arrange-ctx";
import { h, disposer } from "../../dom";
import { snapBeat } from "../../layout";
import { t } from "../../i18n";
import { allComments, authorName, barLabel, excerpt, isAgentAuthor, laneOf } from "./model";
import type { Comment } from "./model";
import { commentUi, revealComment } from "./state";
import { openComposer } from "./popover";

const DRAG_PX = 4;

const BUBBLE =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.5h10a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 13 11.5H8.2L5 14v-2.5H3A1.5 1.5 0 0 1 1.5 10V4A1.5 1.5 0 0 1 3 2.5z"/></svg>';
export const bubbleIcon = (): SVGElement => {
  const wrap = document.createElement("span");
  wrap.innerHTML = BUBBLE;
  return wrap.firstElementChild as SVGElement;
};

const ping = () => window.dispatchEvent(new Event("cm-layout"));

/** Open the thread popover of a comment and highlight it on the timeline. */
function openThread(id: string): void {
  commentUi.inPanel.value = null;
  commentUi.selected.value = id;
  commentUi.popover.value = commentUi.popover.value === id ? null : id;
}

/**
 * A press-and-drag in comment mode on `host` (a lane or the ruler): a click places a point comment, a drag a range, both snapped to
 * the arrangement snap (Alt = free). Releasing opens the composer next to the pointer; the dragged span stays drawn until it closes.
 */
function startDraft(e: PointerEvent, host: HTMLElement, view: ArrangeView, trackId: string | undefined, draftParent: HTMLElement): void {
  const { app, pxPerBeat } = view;
  e.preventDefault();
  e.stopPropagation();
  const rect = host.getBoundingClientRect();
  const beatAt = (ev: PointerEvent) => Math.max(0, snapBeat((ev.clientX - rect.left) / pxPerBeat, ev.altKey ? 0 : app.ui.snap.value));
  const x0 = e.clientX;
  const start = beatAt(e);
  let end = start;
  let dragging = false;
  const draft = h("div", { class: `cm-draft${trackId ? "" : " ruler"}`, "data-role": "comment-draft" });
  draft.style.left = `${start * pxPerBeat}px`;
  draftParent.append(draft);
  const paint = () => {
    const a = Math.min(start, end);
    const b = Math.max(start, end);
    draft.style.left = `${a * pxPerBeat}px`;
    draft.style.width = dragging ? `${Math.max(2, (b - a) * pxPerBeat)}px` : "2px";
  };
  paint();
  host.setPointerCapture(e.pointerId);
  const move = (ev: PointerEvent) => {
    if (!dragging && Math.abs(ev.clientX - x0) >= DRAG_PX) dragging = true;
    if (!dragging) return;
    end = beatAt(ev);
    view.extend(Math.max(start, end));
    paint();
  };
  const finish = (commit: boolean, ev?: PointerEvent) => {
    host.removeEventListener("pointermove", move);
    host.removeEventListener("pointerup", up);
    host.removeEventListener("pointercancel", cancel);
    if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
    if (!commit) return draft.remove();
    const a = Math.min(start, end);
    const b = Math.max(start, end);
    const range = dragging && b > a + 1e-6;
    // the composer sits just under the pointer so the person's eye stays where the gesture ended
    openComposer(
      app,
      { x: ev?.clientX ?? x0, y: (ev?.clientY ?? e.clientY) + 14 },
      { start: a, ...(range ? { end: b } : {}), ...(trackId ? { trackId } : {}) },
      (id) => {
        draft.remove();
        if (id) {
          commentUi.mode.value = false; // one comment per visit: back to editing
          commentUi.selected.value = id;
        }
      },
    );
  };
  const up = (ev: PointerEvent) => finish(true, ev);
  const cancel = () => finish(false);
  host.addEventListener("pointermove", move);
  host.addEventListener("pointerup", up);
  host.addEventListener("pointercancel", cancel);
}

function pinNode(app: ArrangeView["app"], c: Comment, cls: string): HTMLButtonElement {
  const where = c.end !== undefined ? barLabel(app.project, c) : "";
  const title = where
    ? t("comments.pin.titleRange", { author: authorName(c.author), where, text: excerpt(c.text, 60) })
    : t("comments.pin.title", { author: authorName(c.author), text: excerpt(c.text, 60) });
  const pin = h("button", {
    class: `${cls}${isAgentAuthor(c.author) ? " agent" : ""}${c.resolved ? " resolved" : ""}${commentUi.selected.value === c.id ? " selected" : ""}${commentUi.popover.value === c.id ? " open" : ""}`,
    "data-comment-pin": c.id,
    "data-author": c.author,
    title,
    "aria-label": title,
  }) as HTMLButtonElement;
  // a press on a pin must not start a seek, a band or a clip gesture underneath
  pin.addEventListener("pointerdown", (e) => e.stopPropagation());
  pin.addEventListener("click", (e) => {
    e.stopPropagation();
    openThread(c.id);
  });
  return pin;
}

/**
 * Comments on one lane: a badge at the comment's time (a range adds a tinted span under it), the open-comment count in the
 * track header, and in comment mode a catcher over the lane so a press places a comment instead of dragging a clip.
 */
export function renderCommentLane(lane: HTMLElement, head: HTMLElement, track: ProjectTrack, view: ArrangeView): () => void {
  const { app, pxPerBeat } = view;
  const d = disposer();
  const layer = h("div", { class: "cm-layer", "data-role": "comment-layer" });
  const catcher = h("div", { class: "cm-catch", "data-role": "comment-catch" });
  lane.append(catcher, layer);
  catcher.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    app.ui.selectedTrackId.value = track.id;
    startDraft(e, lane, view, track.id, layer);
  });

  const chip = h("button", { class: "cm-count", "data-role": "comment-count", hidden: true });
  const ms = head.querySelector(".ms");
  head.insertBefore(chip, ms);
  // the count sits under the M / S buttons so the track name keeps its room; in a short row it joins the line instead
  const rowH = parseFloat(head.closest<HTMLElement>(".arr-row")?.style.getPropertyValue("--row-h") ?? "") || 52;
  chip.classList.toggle("inline", rowH < 46);
  chip.addEventListener("click", (e) => {
    e.stopPropagation();
    const first = allComments(app.project).find((c) => laneOf(app.project, c) === track.id && !c.resolved);
    if (!first) return;
    revealComment(app, first); // the popover follows its badge once the timeline has scrolled there
    openThread(first.id);
  });
  chip.append(h("span", { class: "n" }));

  d.add(
    effect(() => {
      const mine = allComments(app.project).filter((c) => laneOf(app.project, c) === track.id);
      const nodes: HTMLElement[] = [];
      for (const c of mine) {
        if (c.end !== undefined) {
          nodes.push(
            h("div", {
              class: `cm-span${isAgentAuthor(c.author) ? " agent" : ""}${c.resolved ? " resolved" : ""}`,
              style: { left: `${c.start * pxPerBeat}px`, width: `${(c.end - c.start) * pxPerBeat}px` },
            }),
          );
        }
        const badge = pinNode(app, c, "cm-badge");
        badge.style.left = `${c.start * pxPerBeat}px`;
        badge.append(bubbleIcon());
        nodes.push(badge);
      }
      layer.replaceChildren(...nodes);
      const open = mine.filter((c) => !c.resolved).length;
      chip.hidden = open === 0;
      (chip.lastChild as HTMLElement).textContent = String(open);
      chip.title = t("comments.track.count", { n: open });
      chip.setAttribute("aria-label", chip.title);
      requestAnimationFrame(ping);
    }),
  );
  d.add(() => {
    catcher.remove();
    layer.remove();
    chip.remove();
  });
  return () => d.run();
}

/** Song-wide comments (and ones whose track is gone) as pins and spans on the ruler; in comment mode a press on the ruler places one. */
export function renderCommentRuler(view: ArrangeView): () => void {
  const { app, pxPerBeat } = view;
  const d = disposer();
  const ruler = view.scroll.querySelector<HTMLElement>(".arr-ruler");
  if (!ruler) return () => {};
  const layer = h("div", { class: "cm-ruler-layer", "data-role": "comment-ruler-layer" });
  ruler.append(layer);
  // capture phase: in comment mode the ruler's own seek / loop gestures stand aside
  const onDown = (e: PointerEvent) => {
    if (!commentUi.mode.value || e.button !== 0 || (e.target as HTMLElement).closest("[data-comment-pin]")) return;
    e.stopImmediatePropagation();
    startDraft(e, ruler, view, undefined, layer);
  };
  ruler.addEventListener("pointerdown", onDown, true);
  d.add(() => ruler.removeEventListener("pointerdown", onDown, true));
  d.add(
    effect(() => {
      const nodes: HTMLElement[] = [];
      for (const c of allComments(app.project)) {
        if (laneOf(app.project, c)) continue;
        if (c.end !== undefined) {
          nodes.push(
            h("div", {
              class: `cm-rspan${isAgentAuthor(c.author) ? " agent" : ""}${c.resolved ? " resolved" : ""}`,
              style: { left: `${c.start * pxPerBeat}px`, width: `${(c.end - c.start) * pxPerBeat}px` },
            }),
          );
        }
        const pin = pinNode(app, c, "cm-pin");
        pin.style.left = `${c.start * pxPerBeat}px`;
        nodes.push(pin);
      }
      layer.replaceChildren(...nodes);
      requestAnimationFrame(ping);
    }),
  );
  d.add(() => layer.remove());
  return () => d.run();
}

/** The highlight of the chosen comment: a band over its span (its lane's row, or the whole height for a song-wide one). */
export function renderCommentBand(inner: HTMLElement, view: ArrangeView): () => void {
  const { app, pxPerBeat } = view;
  const band = h("div", { class: "cm-band", "data-role": "comment-band", hidden: true });
  const host = h("div", { class: "arr-playhead-wrap", style: { top: "44px" } }, band);
  inner.append(host);
  const stop = effect(() => {
    const id = commentUi.selected.value;
    const c = id ? allComments(app.project).find((x) => x.id === id) : undefined;
    if (!c) {
      band.hidden = true;
      return;
    }
    const lane = laneOf(app.project, c);
    const row = lane ? view.laneEls.get(lane)?.closest<HTMLElement>(".arr-row") : null;
    band.hidden = false;
    band.dataset.comment = c.id;
    band.classList.toggle("agent", isAgentAuthor(c.author));
    band.style.left = `${c.start * pxPerBeat}px`;
    band.style.width = `${Math.max(2, ((c.end ?? c.start) - c.start) * pxPerBeat)}px`;
    band.style.top = row ? `${row.offsetTop - 44}px` : "0";
    band.style.bottom = row ? "auto" : "0";
    band.style.height = row ? `${row.offsetHeight}px` : "";
  });
  return () => {
    stop();
    host.remove();
  };
}
