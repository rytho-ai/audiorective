import { effect } from "@audiorective/core";
import type { App } from "../../app";
import { h } from "../../dom";
import { locale, t } from "../../i18n";
import { trackColor } from "../../colors";
import { allComments, authorInitial, authorName, barLabel, deleteComment, excerpt, isAgentAuthor, laneOf, replyTo, setResolved } from "./model";
import type { Comment } from "./model";
import { jumpToComment, replyDrafts, revealComment } from "./state";

/** "3 minutes ago", "yesterday": the person's own language. */
export function relTime(ms: number): string {
  const diff = ms - Date.now();
  const abs = Math.abs(diff);
  if (abs < 45_000) return t("comments.time.now");
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), "hour");
  return rtf.format(Math.round(diff / 86_400_000), "day");
}

export const avatar = (author: string): HTMLElement =>
  h("span", { class: `cm-avatar${isAgentAuthor(author) ? " agent" : ""}`, "aria-hidden": "true" }, authorInitial(author));

/** The track chip (colour dot + name) or "whole song" when the comment belongs to no lane. */
export function whereChip(app: App, c: Comment): HTMLElement {
  const lane = laneOf(app.project, c);
  const track = lane ? app.project.tracks.find((x) => x.id === lane) : null;
  return track
    ? h("span", { class: "cm-chip" }, h("span", { class: "cm-dot", style: { background: trackColor(app.project, track.id) } }), track.name)
    : h("span", { class: "cm-chip" }, t("comments.song"));
}

export interface ThreadOptions {
  /** Show the close button (the popover); the panel collapses its own items. */
  onClose?: () => void;
  /** The comment disappeared (deleted, or an undo removed it). */
  onGone?: () => void;
}

/**
 * One conversation: the comment, its replies, a reply box, and jump / resolve / delete. The message list and buttons follow the
 * song; the reply box is built once so typing is never interrupted. Returns the element and a dispose.
 */
export function renderThread(app: App, id: string, opts: ThreadOptions = {}): { el: HTMLElement; dispose: () => void } {
  const find = (): Comment | undefined => allComments(app.project).find((c) => c.id === id);
  const head = h("div", { class: "cm-thread-head" });
  const meta = h("div", { class: "cm-thread-meta" });
  const msgs = h("div", { class: "cm-msgs" });
  const box = h("textarea", {
    class: "cm-input",
    rows: "2",
    placeholder: t("comments.reply.placeholder"),
    "aria-label": t("comments.reply.placeholder"),
    "data-role": "comment-reply-input",
  }) as HTMLTextAreaElement;
  box.value = replyDrafts.get(id) ?? "";
  const send = h("button", { class: "pill sm on", "data-role": "comment-reply-send", text: t("comments.reply.send") });
  const actions = h("div", { class: "cm-actions" });
  const confirm = h("div", { class: "cm-confirm", hidden: true, "data-role": "comment-delete-confirm-box" });
  const el = h(
    "div",
    { class: "cm-thread", "data-comment-thread": id },
    head,
    meta,
    msgs,
    h(
      "div",
      { class: "cm-reply" },
      box,
      h("div", { class: "cm-reply-row" }, h("span", { class: "cm-hint", text: t("comments.composer.hint") }), send),
    ),
    actions,
    confirm,
  );

  const submit = () => {
    const text = box.value;
    if (!text.trim()) return;
    box.value = "";
    replyDrafts.delete(id);
    replyTo(app, id, text);
  };
  send.addEventListener("click", submit);
  box.addEventListener("input", () => replyDrafts.set(id, box.value));
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    }
  });

  const message = (author: string, at: number, text: string) =>
    h(
      "div",
      { class: "cm-msg", "data-author": author },
      avatar(author),
      h(
        "div",
        { class: "cm-msg-body" },
        h(
          "div",
          { class: "cm-msg-head" },
          h("b", { class: isAgentAuthor(author) ? "agent" : "", text: authorName(author) }),
          h("span", { class: "cm-time", text: relTime(at) }),
        ),
        h("div", { class: "cm-text", text }),
      ),
    );

  const stop = effect(() => {
    const c = find();
    if (!c) {
      opts.onGone?.();
      return;
    }
    el.classList.toggle("resolved", c.resolved);
    el.dataset.author = c.author;
    head.replaceChildren(
      avatar(c.author),
      h("b", { class: `cm-author${isAgentAuthor(c.author) ? " agent" : ""}`, text: authorName(c.author) }),
      h("span", { class: "cm-time", text: relTime(c.createdAt) }),
      ...(c.resolved ? [h("span", { class: "cm-tag ok", text: `✓ ${t("comments.resolved")}` })] : []),
      h("span", { class: "grow" }),
      ...(opts.onClose
        ? [h("button", { class: "icon-btn sm", "aria-label": t("comments.act.close"), "data-role": "comment-close", onclick: opts.onClose }, "×")]
        : []),
    );
    meta.replaceChildren(h("span", { class: "cm-where", text: barLabel(app.project, c) }), whereChip(app, c));
    msgs.replaceChildren(
      h("div", { class: "cm-text main", "data-role": "comment-text", text: c.text }),
      ...c.replies.map((r) => message(r.author, r.createdAt, r.text)),
    );
    actions.replaceChildren(
      h("button", {
        class: "pill sm",
        "data-role": "comment-jump",
        text: t("comments.act.jump"),
        onclick: () => {
          jumpToComment(app, c);
          revealComment(app, c);
        },
      }),
      h("button", {
        class: "pill sm",
        "data-role": "comment-resolve",
        text: t(c.resolved ? "comments.act.reopen" : "comments.act.resolve"),
        onclick: () => setResolved(app, c.id, !c.resolved),
      }),
      h("span", { class: "grow" }),
      h("button", { class: "pill sm danger-ghost", "data-role": "comment-delete", text: t("comments.act.delete"), onclick: () => askDelete(c) }),
    );
  });

  function askDelete(c: Comment) {
    const body = excerpt(c.text, 28);
    confirm.hidden = false;
    confirm.replaceChildren(
      h("div", {
        class: "cm-confirm-text",
        text: c.replies.length
          ? t("comments.delete.confirmReplies", { text: body, n: c.replies.length })
          : t("comments.delete.confirm", { text: body }),
      }),
      h(
        "div",
        { class: "cm-confirm-row" },
        h("button", {
          class: "pill sm",
          "data-role": "comment-delete-cancel",
          text: t("comments.delete.cancel"),
          onclick: () => (confirm.hidden = true),
        }),
        h("button", {
          class: "pill sm danger",
          "data-role": "comment-delete-confirm",
          text: t("comments.delete.ok"),
          onclick: () => {
            confirm.hidden = true;
            deleteComment(app, c.id);
          },
        }),
      ),
    );
  }

  return {
    el,
    dispose: () => {
      stop();
      el.remove();
    },
  };
}
