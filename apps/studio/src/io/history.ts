/** Undo / redo buttons, history popover, and the receipt toasts for undo / redo. */
import { effect } from "@audiorective/core";
import type { App } from "../app";
import { h, disposer } from "../dom";
import { openPopover, toast } from "./toast";
import { t } from "../i18n";

const svg = (path: string) => {
  const wrap = document.createElement("span");
  wrap.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  return wrap.firstElementChild!;
};
const ICON = {
  undo: '<path d="M6 3 3 6l3 3"/><path d="M3 6h6a4 4 0 0 1 0 8H6"/>',
  redo: '<path d="m10 3 3 3-3 3"/><path d="M13 6H7a4 4 0 0 0 0 8h3"/>',
};

interface Receipt {
  status: string;
  code?: string;
  message?: string;
}

const REASONS: Record<string, () => string> = {
  "nothing-to-undo": () => t("history.nothingToUndo"),
  "nothing-to-redo": () => t("history.nothingToRedo"),
};

/** The library prefixes agent edits with "Agent: "; show that prefix in the current language. */
const zhLabel = (label: string) => label.replace(/^Agent: /, t("history.agentPrefix"));

export function mountHistory(app: App): { group: HTMLElement; openHistory: (anchor: HTMLElement) => void; dispose: () => void } {
  const d = disposer();

  function report(kind: "undo" | "redo", receipt: Receipt) {
    if (receipt.status === "applied") return;
    const verb = kind === "undo" ? t("history.verb.undo") : t("history.verb.redo");
    if (receipt.status === "conflict") {
      toast(t("history.conflict", { verb }), "warn", 5000);
    } else {
      const code = receipt.code ?? receipt.status;
      toast(REASONS[code]?.() ?? t("history.failed", { verb, code, message: receipt.message ? t("history.msgSep") + receipt.message : "" }), "warn");
    }
  }
  const run = (kind: "undo" | "redo") => {
    const receipt = (kind === "undo" ? app.project.undo() : app.project.redo()) as Receipt;
    report(kind, receipt);
  };
  app.commands.register(
    "edit.undo",
    () => t("history.undo"),
    () => run("undo"),
  );
  app.commands.register(
    "edit.redo",
    () => t("history.redo"),
    () => run("redo"),
  );

  const undoBtn = h("button", { class: "icon-btn", "data-role": "undo", onclick: () => run("undo") }, svg(ICON.undo));
  const redoBtn = h("button", { class: "icon-btn", "data-role": "redo", onclick: () => run("redo") }, svg(ICON.redo));

  d.add(
    effect(() => {
      const hs = app.project.cells.history.value;
      undoBtn.toggleAttribute("disabled", !hs.undo);
      redoBtn.toggleAttribute("disabled", !hs.redo);
      undoBtn.title = hs.undo ? t("history.undoTip", { label: zhLabel(hs.undo) }) : t("history.nothingToUndo");
      redoBtn.title = hs.redo ? t("history.redoTip", { label: zhLabel(hs.redo) }) : t("history.nothingToRedo");
      undoBtn.setAttribute("aria-label", t("history.undo"));
      redoBtn.setAttribute("aria-label", t("history.redo"));
    }),
  );

  let close: (() => void) | null = null;
  /** Opens the edit-history popover under `anchor` (the 檔案 pill: the history lives in its menu). */
  function openHist(anchor: HTMLElement) {
    if (close) return close();
    const list = h("div", { class: "hist-list", "data-role": "history-list" });
    const stop = effect(() => {
      const entries = app.project.cells.historyEntries.value;
      list.replaceChildren();
      if (!entries.length) list.append(h("div", { class: "hist-empty" }, t("history.empty")));
      for (const e of entries) {
        list.append(
          h(
            "div",
            { class: "hist-row", "data-side": e.side },
            h("span", { class: "l" }, zhLabel(e.label)),
            h("span", { class: "a" }, `${e.author ?? app.author}${e.side === "redo" ? t("history.redoable") : ""}`),
          ),
        );
      }
    });
    close = openPopover(anchor, list, () => {
      stop();
      close = null;
    });
  }
  d.add(() => close?.());

  return { group: h("div", { class: "io-group" }, undoBtn, redoBtn), openHistory: openHist, dispose: () => d.run() };
}
