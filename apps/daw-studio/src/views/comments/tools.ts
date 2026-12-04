import { effect } from "@audiorective/core";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { toast } from "../../io/toast";
import { t } from "../../i18n";
import { allComments } from "./model";
import { commentUi, setCommentMode } from "./state";
import { bubbleIcon } from "./layer";

/** Number of unresolved comments (tracked). */
export const openCount = (app: App): number => allComments(app.project).filter((c) => !c.resolved).length;

/**
 * The arrangement's comment controls (they sit in the 段落 corner): the comment-mode tool and the list toggle with the open
 * count. Returns the element and a dispose.
 */
export function mountCommentTools(app: App): { el: HTMLElement; dispose: () => void } {
  const d = disposer();
  const tool = h(
    "button",
    {
      class: "pill sm cm-tool",
      "data-role": "comment-tool",
      title: t("comments.tool.tip"),
      "aria-label": t("comments.tool"),
      "aria-pressed": "false",
      onclick: () => app.commands.run("comments.mode"),
    },
    bubbleIcon(),
    h("span", { text: "+" }),
  );
  const count = h("span", { class: "n", "data-role": "comment-open-count" });
  const toggle = h(
    "button",
    {
      class: "pill sm cm-toggle",
      "data-role": "comment-panel-toggle",
      "aria-pressed": "false",
      onclick: () => (commentUi.panel.value = !commentUi.panel.value),
    },
    bubbleIcon(),
    count,
  );
  d.add(
    effect(() => {
      const n = openCount(app);
      count.textContent = String(n);
      toggle.title = t("comments.panel.tip", { n });
      toggle.setAttribute("aria-label", t("comments.panel.toggle", { n }));
      toggle.setAttribute("aria-pressed", String(commentUi.panel.value));
    }),
  );
  d.add(effect(() => tool.setAttribute("aria-pressed", String(commentUi.mode.value))));
  return { el: h("span", { class: "cm-tools" }, tool, toggle), dispose: () => d.run() };
}

/** `C` toggles comment mode, Escape leaves it. Registered once with the arrangement; returns dispose. */
let hinted = false;
export function registerCommentMode(app: App): () => void {
  app.commands.register(
    "comments.mode",
    () => t("comments.cmd.mode"),
    () => {
      const on = !commentUi.mode.value;
      setCommentMode(on);
      if (on && !hinted) {
        hinted = true; // say it once per visit; the tool's tooltip keeps the explanation
        toast(t("comments.mode.hint"), "info", 4200);
      }
    },
  );
  app.commands.bind("KeyC", "comments.mode");
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !commentUi.mode.value) return;
    // a card that is open (composer, thread) takes the Escape first
    if (document.querySelector(".cm-pop")) return;
    setCommentMode(false);
  };
  window.addEventListener("keydown", onKey);
  return () => {
    window.removeEventListener("keydown", onKey);
    setCommentMode(false);
  };
}
