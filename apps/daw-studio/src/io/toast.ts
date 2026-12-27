/** Toasts and a small confirm dialog, reusable by every view: `toast("已儲存")`, `await confirmDialog({...})`. */
import { h } from "../dom";
import { leave } from "../motion";
import { t } from "../i18n";
import { logActivity } from "./activity";
import "./io.css";

export type ToastKind = "info" | "ok" | "warn" | "error";

let host: HTMLElement | null = null;
function ensureHost(): HTMLElement {
  if (host && host.isConnected) return host;
  host = h("div", { class: "toast-host", "aria-live": "polite" });
  document.body.append(host);
  return host;
}

/** Show a short message at the bottom of the page. Returns a function that dismisses it early. */
export function toast(message: string, kind: ToastKind = "info", ms = 3600, action?: { label: string; run: () => void }): () => void {
  logActivity(message, kind);
  const el = h("div", { class: `toast ${kind}`, role: "status" }, message);
  if (action)
    el.append(
      h("button", {
        class: "toast-act",
        "data-role": "toast-action",
        text: action.label,
        onclick: (e: Event) => {
          e.stopPropagation();
          action.run();
          close();
        },
      }),
    );
  ensureHost().append(el);
  const close = () => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 200);
  };
  const timer = ms > 0 ? setTimeout(close, ms) : 0;
  el.addEventListener("click", () => {
    clearTimeout(timer);
    close();
  });
  return () => {
    clearTimeout(timer);
    close();
  };
}

export interface ConfirmOptions {
  title: string;
  body?: string;
  okLabel?: string;
  cancelLabel?: string;
  /** Destructive: the OK button is drawn in red. */
  danger?: boolean;
}

/** Modal yes/no. Resolves true on OK, false on cancel / Escape / backdrop click. */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (v: boolean) => {
      window.removeEventListener("keydown", onKey, true);
      // a dialog opened right after this one must be the only one answering to these roles while this one fades out
      ok.removeAttribute("data-role");
      cancel.removeAttribute("data-role");
      leave(backdrop);
      resolve(v);
    };
    const ok = h(
      "button",
      { class: `pill ${opts.danger ? "danger" : "on"}`, "data-role": "confirm-ok", onclick: () => finish(true) },
      opts.okLabel ?? t("common.ok"),
    );
    const cancel = h(
      "button",
      { class: "pill", "data-role": "confirm-cancel", onclick: () => finish(false) },
      opts.cancelLabel ?? t("common.cancel"),
    );
    const box = h(
      "div",
      { class: "modal", role: "alertdialog" },
      h("h3", {}, opts.title),
      opts.body ? h("p", {}, opts.body) : null,
      h("div", { class: "modal-actions" }, cancel, ok),
    );
    const backdrop = h("div", { class: "modal-backdrop", onmousedown: (e: Event) => e.target === backdrop && finish(false) }, box);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        finish(false);
      } else if (e.key === "Enter") {
        e.stopPropagation();
        finish(true);
      }
    };
    window.addEventListener("keydown", onKey, true);
    document.body.append(backdrop);
    ok.focus();
  });
}

/** A generic modal shell for dialogs (export, help). Returns the body element and a close function. */
export function openModal(
  title: string,
  body: HTMLElement,
  opts: { wide?: boolean; onClose?: () => void } = {},
): { close: () => void; root: HTMLElement } {
  const close = () => {
    window.removeEventListener("keydown", onKey, true);
    leave(backdrop);
    opts.onClose?.();
  };
  const head = h(
    "div",
    { class: "modal-head" },
    h("h3", {}, title),
    h("button", { class: "icon-btn sm", "aria-label": t("common.close"), onclick: close }, "×"),
  );
  const box = h("div", { class: `modal ${opts.wide ? "wide" : ""}`, role: "dialog" }, head, body);
  const backdrop = h("div", { class: "modal-backdrop", onmousedown: (e: Event) => e.target === backdrop && close() }, box);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  };
  window.addEventListener("keydown", onKey, true);
  document.body.append(backdrop);
  return { close, root: box };
}

/** Anchored popover under `anchor`, higher up when it would leave the page. Closes on outside click or Escape. */
export function openPopover(anchor: HTMLElement, content: HTMLElement, onClose?: () => void): () => void {
  const pop = h("div", { class: "popover" }, content);
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${Math.max(8, Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 8))}px`;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8))}px`;
  const close = () => {
    document.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("keydown", onKey, true);
    pop.remove();
    onClose?.();
  };
  const onDown = (e: Event) => {
    if (!pop.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  setTimeout(() => {
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
  });
  return close;
}
