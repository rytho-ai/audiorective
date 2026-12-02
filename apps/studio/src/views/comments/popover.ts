import { effect, untracked } from "@audiorective/core";
import type { App } from "../../app";
import { h } from "../../dom";
import { leave } from "../../motion";
import { t } from "../../i18n";
import { renderThread } from "./thread";
import { addComment, barLabel } from "./model";
import type { NewComment } from "./model";
import { commentUi } from "./state";
import { whereChip } from "./thread";

/** Where a floating card goes: beside an anchor rect, kept inside the window. */
function place(pop: HTMLElement, anchor: { left: number; right: number; top: number; bottom: number }): void {
  const w = pop.offsetWidth;
  const hgt = pop.offsetHeight;
  const room = window.innerWidth - anchor.right - 12;
  const x = room >= w ? anchor.right + 8 : Math.max(8, anchor.left - w - 8);
  const y = Math.min(Math.max(8, anchor.top - 8), Math.max(8, window.innerHeight - hgt - 8));
  pop.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
  pop.style.top = `${y}px`;
}

const pinEl = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-comment-pin="${CSS.escape(id)}"]`);

/**
 * The thread popover of the comment in `commentUi.popover`, anchored to its badge or pin (C in the mock-up). Follows the
 * anchor while the timeline scrolls or redraws, hides while the anchor is scrolled out of view, closes on Escape or a
 * press outside it. Mounted once with the arrangement. Returns dispose.
 */
export function mountThreadPopover(app: App): () => void {
  let pop: HTMLElement | null = null;
  let dispose: (() => void) | null = null;
  let shownId: string | null = null;

  const close = () => {
    dispose?.();
    dispose = null;
    if (pop) leave(pop);
    pop = null;
    shownId = null;
  };
  const reposition = () => {
    if (!pop || !shownId) return;
    const a = pinEl(shownId);
    const scroll = document.querySelector<HTMLElement>('[data-role="arrange-scroll"]');
    if (!a || !scroll) {
      pop.style.visibility = "hidden";
      return;
    }
    const r = a.getBoundingClientRect();
    const s = scroll.getBoundingClientRect();
    const visible = r.right > s.left + 170 && r.left < s.right && r.bottom > s.top + 44 && r.top < s.bottom;
    pop.style.visibility = visible ? "" : "hidden";
    if (visible) place(pop, r);
  };

  const stop = effect(() => {
    const id = commentUi.popover.value;
    untracked(() => {
      if (id === shownId) return;
      close();
      if (!id) return;
      const thread = renderThread(app, id, {
        onClose: () => (commentUi.popover.value = null),
        onGone: () => queueMicrotask(() => commentUi.popover.value === id && (commentUi.popover.value = null)),
      });
      pop = h("div", { class: "cm-pop thread", role: "dialog", "data-role": "comment-popover" }, thread.el);
      dispose = thread.dispose;
      shownId = id;
      document.body.append(pop);
      reposition();
    });
  });

  const onScroll = () => requestAnimationFrame(reposition);
  const onDown = (e: PointerEvent) => {
    if (!pop) return;
    const target = e.target as HTMLElement;
    if (pop.contains(target) || target.closest("[data-comment-pin], [data-role=comment-panel]")) return;
    commentUi.popover.value = null;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && pop) {
      e.stopPropagation();
      commentUi.popover.value = null;
    }
  };
  window.addEventListener("cm-layout", reposition);
  window.addEventListener("resize", reposition);
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("keydown", onKey, true);
  document.addEventListener("scroll", onScroll, true);
  return () => {
    stop();
    close();
    window.removeEventListener("cm-layout", reposition);
    window.removeEventListener("resize", reposition);
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("keydown", onKey, true);
    document.removeEventListener("scroll", onScroll, true);
  };
}

/**
 * The composer card for a new comment: a text box next to where the person pressed. Ctrl+Enter sends, Escape or a press
 * outside cancels. `done(id)` runs after either (id is null when cancelled). One at a time.
 */
let closeComposer: (() => void) | null = null;
export function openComposer(app: App, at: { x: number; y: number }, input: Omit<NewComment, "text">, done: (id: string | null) => void): void {
  closeComposer?.();
  const box = h("textarea", {
    class: "cm-input",
    rows: "3",
    placeholder: t("comments.composer.placeholder"),
    "aria-label": t("comments.composer.title"),
    "data-role": "comment-input",
  }) as HTMLTextAreaElement;
  const submit = h("button", { class: "pill sm on", "data-role": "comment-submit", text: t("comments.composer.submit") });
  const cancel = h("button", { class: "pill sm", "data-role": "comment-cancel", text: t("comments.composer.cancel") });
  const preview = {
    id: "",
    author: app.author,
    start: input.start,
    ...(input.end !== undefined ? { end: input.end } : {}),
    ...(input.trackId ? { trackId: input.trackId } : {}),
    text: "",
    resolved: false,
    createdAt: 0,
    replies: [],
  };
  const pop = h(
    "div",
    { class: "cm-pop composer", role: "dialog", "data-role": "comment-composer" },
    h("div", { class: "cm-thread-head" }, h("b", { class: "cm-author", text: t("comments.composer.title") })),
    h("div", { class: "cm-thread-meta" }, h("span", { class: "cm-where", text: barLabel(app.project, preview) }), whereChip(app, preview)),
    box,
    h(
      "div",
      { class: "cm-reply-row" },
      h("span", { class: "cm-hint", text: t("comments.composer.hint") }),
      h("span", { class: "cm-btns" }, cancel, submit),
    ),
  );
  document.body.append(pop);
  place(pop, { left: at.x, right: at.x, top: at.y, bottom: at.y });

  let finished = false;
  const finish = (id: string | null) => {
    if (finished) return;
    finished = true;
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("keydown", onKey, true);
    closeComposer = null;
    leave(pop);
    done(id);
  };
  const send = () => {
    const id = addComment(app, { ...input, text: box.value });
    if (id) finish(id);
  };
  const onDown = (e: PointerEvent) => {
    if (!pop.contains(e.target as Node)) finish(null);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      finish(null);
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      send();
    }
  };
  submit.addEventListener("click", send);
  cancel.addEventListener("click", () => finish(null));
  // the pointer-up that opened the card must not count as "outside"
  setTimeout(() => window.addEventListener("pointerdown", onDown, true));
  window.addEventListener("keydown", onKey, true);
  closeComposer = () => finish(null);
  box.focus();
}
