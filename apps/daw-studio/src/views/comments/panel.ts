import { effect, untracked } from "@audiorective/core";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { allComments, authorName, barLabel, excerpt, isAgentAuthor } from "./model";
import type { Comment } from "./model";
import { commentUi, chooseInPanel, type CommentFilter } from "./state";
import { avatar, relTime, renderThread, whereChip } from "./thread";
import { bubbleIcon } from "./layer";
import { openCount } from "./tools";

const FILTERS: Array<{ key: CommentFilter; label: "comments.filter.all" | "comments.filter.open" | "comments.filter.agent" | "comments.filter.me" }> =
  [
    { key: "all", label: "comments.filter.all" },
    { key: "open", label: "comments.filter.open" },
    { key: "agent", label: "comments.filter.agent" },
    { key: "me", label: "comments.filter.me" },
  ];

const matches = (app: App, c: Comment, f: CommentFilter): boolean =>
  f === "all" || (f === "open" && !c.resolved) || (f === "agent" && isAgentAuthor(c.author)) || (f === "me" && c.author === app.author);

/**
 * The collapsible right-hand list of every comment, sorted by time, with filters. Choosing an item scrolls the timeline to
 * it, highlights its span and opens its thread inside the list. Returns the panel element (append it next to the timeline) and a dispose.
 */
export function mountCommentPanel(app: App): { el: HTMLElement; dispose: () => void } {
  const d = disposer();
  const title = h("strong", { class: "cm-panel-title" });
  const sub = h("span", { class: "cm-panel-sub" });
  const close = h("button", { class: "pill sm", "data-role": "comment-panel-close", onclick: () => (commentUi.panel.value = false) });
  const chips = h("div", { class: "cm-filters", role: "group" });
  const list = h("div", { class: "cm-list", "data-role": "comment-list" });
  const inner = h(
    "div",
    { class: "cm-panel-inner", "data-role": "comment-panel" },
    h("div", { class: "cm-panel-head" }, title, sub, h("span", { class: "grow" }), close),
    chips,
    list,
  );
  const el = h("aside", { class: "cm-panel", "data-open": "false" }, inner);
  d.add(
    effect(() => {
      const open = commentUi.panel.value;
      el.dataset.open = String(open);
      el.toggleAttribute("inert", !open);
    }),
  );

  let thread: { dispose: () => void } | null = null;
  d.add(
    effect(() => {
      const all = allComments(app.project);
      const filter = commentUi.filter.value;
      const selected = commentUi.selected.value;
      const expanded = commentUi.inPanel.value;
      const n = openCount(app);
      title.textContent = t("comments.title");
      sub.textContent = t("comments.panel.open", { n });
      close.textContent = `${t("comments.panel.collapse")} ›`;
      chips.setAttribute("aria-label", t("comments.filter.aria"));
      const counts: Record<CommentFilter, number> = {
        all: all.length,
        open: all.filter((c) => !c.resolved).length,
        agent: all.filter((c) => isAgentAuthor(c.author)).length,
        me: all.filter((c) => c.author === app.author).length,
      };
      chips.replaceChildren(
        ...FILTERS.map((f) =>
          h(
            "button",
            {
              class: "cm-fchip",
              "data-cm-filter": f.key,
              "aria-pressed": String(filter === f.key),
              onclick: () => (commentUi.filter.value = f.key),
            },
            t(f.label),
            h("span", { class: "n", text: String(counts[f.key]) }),
          ),
        ),
      );
      // redrawing the list must not drop a reply being typed: keep the draft (thread.ts) and the focus
      const hadFocus = !!document.activeElement && list.contains(document.activeElement) && document.activeElement.tagName === "TEXTAREA";
      thread?.dispose();
      thread = null;
      queueMicrotask(() => hadFocus && list.querySelector<HTMLTextAreaElement>("textarea")?.focus());
      const shown = all.filter((c) => matches(app, c, filter));
      if (!shown.length) {
        list.replaceChildren(
          all.length
            ? h("div", { class: "cm-empty" }, h("b", { text: t("comments.empty.filtered") }), h("span", { text: t("comments.empty.filteredBody") }))
            : h(
                "div",
                { class: "cm-empty", "data-role": "comment-empty" },
                bubbleIcon(),
                h("b", { text: t("comments.empty.title") }),
                h("span", { text: t("comments.empty.body") }),
              ),
        );
        return;
      }
      list.replaceChildren(
        ...shown.map((c) => {
          const open = expanded === c.id;
          const item = h("div", {
            class: `cm-item${selected === c.id ? " selected" : ""}${c.resolved ? " resolved" : ""}${isAgentAuthor(c.author) ? " agent" : ""}`,
            "data-comment-item": c.id,
            "data-author": c.author,
          });
          if (open) {
            const th = untracked(() => renderThread(app, c.id));
            thread = th;
            item.append(th.el);
            return item;
          }
          const head = h(
            "button",
            { class: "cm-item-btn", "data-role": "comment-item", onclick: () => chooseInPanel(app, c) },
            h(
              "span",
              { class: "cm-item-top" },
              avatar(c.author),
              h("b", { class: isAgentAuthor(c.author) ? "agent" : "", text: authorName(c.author) }),
              h("span", { class: "cm-where", text: barLabel(app.project, c) }),
              c.resolved ? h("span", { class: "cm-tag ok", text: `✓ ${t("comments.resolved")}` }) : null,
            ),
            h("span", { class: "cm-item-text", text: excerpt(c.text, 90) }),
            h(
              "span",
              { class: "cm-item-meta" },
              whereChip(app, c),
              h("span", { text: `${t("comments.replies", { n: c.replies.length })} · ${relTime(c.createdAt)}` }),
            ),
          );
          item.append(head);
          return item;
        }),
      );
    }),
  );
  d.add(() => thread?.dispose());
  d.add(() => el.remove());
  return { el, dispose: () => d.run() };
}
