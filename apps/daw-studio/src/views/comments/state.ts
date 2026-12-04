import { cell } from "@audiorective/core";
import type { App } from "../../app";
import { reduced } from "../../motion";
import { ORIGIN_W } from "../../layout";
import type { Comment } from "./model";

export type CommentFilter = "all" | "open" | "agent" | "me";

/**
 * Session-only UI state of the comments (what is open, not what is said): the mode, the list panel and which comment is
 * highlighted. The comments themselves live in the song (model.ts).
 */
export const commentUi = {
  /** Comment mode: clicks on lanes and the ruler place comments instead of editing clips. */
  mode: cell(false),
  /** The collapsible list panel. */
  panel: cell(false),
  filter: cell<CommentFilter>("all"),
  /** Highlighted on the timeline (band) and in the list. */
  selected: cell<string | null>(null),
  /** Thread popover anchored to a badge or pin. */
  popover: cell<string | null>(null),
  /** Thread expanded inside the list panel. */
  inPanel: cell<string | null>(null),
};

/** Reply drafts survive the list redrawing (an edit by someone else must not eat what is being typed). */
export const replyDrafts = new Map<string, string>();

const scroller = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-role="arrange-scroll"]');

/** Scroll the timeline so the comment's start is in view (a quarter in from the left, its lane visible). */
export function revealComment(app: App, c: Comment): void {
  const scroll = scroller();
  if (!scroll) return;
  const px = app.ui.pxPerBeat.value;
  const visibleW = scroll.clientWidth - ORIGIN_W;
  const x = c.start * px;
  const fits = x >= scroll.scrollLeft && (c.end ?? c.start) * px <= scroll.scrollLeft + visibleW - 24;
  const left = fits ? scroll.scrollLeft : Math.max(0, x - visibleW * 0.25);
  let top = scroll.scrollTop;
  const row = c.trackId ? scroll.querySelector<HTMLElement>(`[data-track-row="${CSS.escape(c.trackId)}"]`) : null;
  if (row) {
    const sticky = 44; // ruler + section rows
    if (row.offsetTop < scroll.scrollTop + sticky) top = Math.max(0, row.offsetTop - sticky);
    else if (row.offsetTop + row.offsetHeight > scroll.scrollTop + scroll.clientHeight) top = row.offsetTop + row.offsetHeight - scroll.clientHeight;
  }
  scroll.scrollTo({ left, top, behavior: reduced() ? "auto" : "smooth" });
}

/** Move the playhead to the comment's start. */
export function jumpToComment(app: App, c: Comment): void {
  app.ws.seek(app.project.tempoMap.beatToSeconds(c.start));
}

/** A list item was chosen: highlight it on the timeline, scroll there and open its thread in the panel. */
export function chooseInPanel(app: App, c: Comment): void {
  commentUi.popover.value = null;
  commentUi.selected.value = c.id;
  commentUi.inPanel.value = c.id;
  revealComment(app, c);
}

export function setCommentMode(on: boolean): void {
  commentUi.mode.value = on;
  if (on) commentUi.popover.value = null;
}
