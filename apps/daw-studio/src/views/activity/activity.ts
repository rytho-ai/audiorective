// The status line and activity log at the right end of the dock strip: the latest message stays visible, the button opens
// the recent history (status, warnings, errors with their time). Toasts keep working; every toast also lands here.
import { warningText } from "../devices/sidechain";
import { effect, untracked } from "@audiorective/core";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t, locale } from "../../i18n";
import { activity, activityUnread, clearActivity, logActivity, type ActivityEntry } from "../../io/activity";
import "./activity.css";

const kindLabel = (kind: ActivityEntry["kind"]) => t(`activity.kind.${kind}`);
const timeText = (at: number) => new Date(at).toLocaleTimeString(locale(), { hour12: false });

/** Mounts the status line + log button into `host`; returns its disposer. */
export function mountActivity(host: HTMLElement, app: App): () => void {
  const d = disposer();
  const line = h("span", { class: "act-line", "data-role": "status-line", "aria-live": "polite" });
  const badge = h("span", { class: "act-badge", "data-role": "activity-badge" });
  const button = h(
    "button",
    { class: "pill sm act-btn", "data-role": "activity-open", "aria-haspopup": "dialog", "aria-expanded": "false" },
    h("span", { class: "act-label" }),
    badge,
  );
  const root = h("div", { class: "act" }, line, button);
  host.append(root);
  d.add(() => root.remove());

  // the latest message is the status line; the log button shows how many warnings / errors were not read yet
  d.add(
    effect(() => {
      const list = activity.value;
      const last = list[list.length - 1];
      const unread = activityUnread.value;
      button.querySelector<HTMLElement>(".act-label")!.textContent = t("activity.button");
      button.title = t("activity.title");
      button.setAttribute("aria-label", unread ? t("activity.unread", { n: unread }) : t("activity.button"));
      badge.textContent = unread ? String(unread) : "";
      badge.hidden = !unread;
      line.textContent = last ? last.message : t("activity.idle");
      line.dataset.kind = last?.kind ?? "idle";
      line.title = last ? `${timeText(last.at)} · ${last.message}` : "";
    }),
  );

  // workspace warnings (a plug-in that failed to load, a clip that could not be scheduled...) join the log as they appear
  let seen = new Set<string>();
  d.add(
    effect(() => {
      const entries = app.ws.cells.warningEntries.value;
      untracked(() => {
        const now = new Set<string>();
        for (const w of entries) {
          const key = `${w.time}|${w.code}|${w.message}`;
          now.add(key);
          // severity "error" = audio missing or wrong; "warning" = the song plays but differs from what was asked
          if (!seen.has(key)) logActivity(warningText(app, w), w.severity === "error" ? "error" : "warn", { code: w.code, at: w.time });
        }
        seen = now;
      });
    }),
  );

  let close: (() => void) | null = null;
  const open = () => {
    if (close) return close();
    const list = h("div", { class: "act-list", role: "log", "aria-live": "off", "data-role": "activity-list" });
    const clear = h("button", {
      class: "pill sm",
      "data-role": "activity-clear",
      text: t("activity.clear"),
      onclick: () => clearActivity(),
    });
    const panel = h(
      "div",
      { class: "act-panel", role: "dialog", "aria-label": t("activity.title"), "data-role": "activity-panel" },
      h("div", { class: "act-head" }, h("strong", {}, t("activity.title")), h("span", { class: "spacer" }), clear),
      list,
    );
    document.body.append(panel);
    const place = () => {
      const r = button.getBoundingClientRect();
      panel.style.bottom = `${window.innerHeight - r.top + 6}px`;
      panel.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
    };
    place();
    window.addEventListener("resize", place);
    const render = () => {
      const entries = activity.value;
      clear.disabled = entries.length === 0;
      list.replaceChildren();
      if (!entries.length) {
        list.append(h("div", { class: "act-empty" }, t("activity.empty")));
        return;
      }
      // newest first
      for (const e of [...entries].reverse())
        list.append(
          h(
            "div",
            { class: "act-row", "data-kind": e.kind, ...(e.code ? { "data-code": e.code, title: e.code } : {}) },
            h("span", { class: "act-time" }, timeText(e.at)),
            h("span", { class: "act-kind" }, kindLabel(e.kind)),
            h("span", { class: "act-msg" }, e.message),
          ),
        );
    };
    const stop = effect(() => {
      activity.value;
      untracked(render);
    });
    activityUnread.value = 0;
    button.setAttribute("aria-expanded", "true");
    const onDown = (e: Event) => {
      if (!panel.contains(e.target as Node) && !button.contains(e.target as Node)) close?.();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close?.();
        button.focus();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    close = () => {
      stop();
      window.removeEventListener("resize", place);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      panel.remove();
      button.setAttribute("aria-expanded", "false");
      activityUnread.value = 0;
      close = null;
    };
  };
  button.addEventListener("click", open);
  d.add(() => close?.());
  return () => d.run();
}
