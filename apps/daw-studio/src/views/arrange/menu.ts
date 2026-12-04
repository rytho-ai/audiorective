import { h } from "../../dom";
import { leave } from "../../motion";
import { t } from "../../i18n";

export type MenuItem =
  | { label: string; run: () => void; disabled?: boolean; danger?: boolean; hint?: string; checked?: boolean }
  | "sep"
  | { node: HTMLElement };

let closeCurrent: (() => void) | null = null;

/** A small dark context menu at a screen position. One at a time; closes on outside click, Escape, scroll. */
export function showMenu(x: number, y: number, items: MenuItem[]): void {
  closeCurrent?.();
  const menu = h("div", { class: "arr-menu", role: "menu" });
  for (const it of items) {
    if (it === "sep") menu.append(h("div", { class: "sep" }));
    else if ("node" in it) menu.append(it.node);
    else {
      const row = h(
        "button",
        {
          class: `item${it.danger ? " danger" : ""}`,
          role: "menuitem",
          disabled: it.disabled,
          onclick: () => {
            close();
            it.run();
          },
        },
        h("span", { class: "tick" }, it.checked ? "✓" : ""),
        h("span", { class: "lbl" }, it.label),
        it.hint ? h("span", { class: "hint" }, it.hint) : null,
      );
      menu.append(row);
    }
  }
  document.body.append(menu);
  const w = menu.offsetWidth;
  const hgt = menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - w - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - hgt - 4))}px`;

  const onDown = (e: PointerEvent) => {
    if (!menu.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  function close() {
    menu.remove();
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("blur", close);
    window.removeEventListener("wheel", close, true);
    if (closeCurrent === close) closeCurrent = null;
  }
  closeCurrent = close;
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("blur", close);
  window.addEventListener("wheel", close, { capture: true, passive: true });
}

export function closeMenu(): void {
  closeCurrent?.();
}

/** Modal dialog with optional text input. Resolves the input text (or true), or null when cancelled. */
export function showDialog(opts: { title: string; body?: string; input?: string; confirm: string; danger?: boolean }): Promise<string | true | null> {
  return new Promise((resolve) => {
    const input =
      opts.input !== undefined ? h("input", { class: "arr-dialog-input", type: "text", value: opts.input, "data-role": "dialog-input" }) : null;
    const done = (v: string | true | null) => {
      leave(overlay);
      resolve(v);
    };
    const ok = h(
      "button",
      { class: `pill sm${opts.danger ? " danger" : " on"}`, "data-role": "dialog-confirm", onclick: () => done(input ? input.value : true) },
      opts.confirm,
    );
    const cancel = h("button", { class: "pill sm", onclick: () => done(null) }, t("arrange.dialog.cancel"));
    const box = h(
      "div",
      { class: "arr-dialog", role: "dialog" },
      h("div", { class: "title" }, opts.title),
      opts.body ? h("div", { class: "body" }, opts.body) : null,
      input,
      h("div", { class: "actions" }, cancel, ok),
    );
    const overlay = h("div", { class: "arr-dialog-overlay", onpointerdown: (e: Event) => e.target === overlay && done(null) }, box);
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") done(null);
      else if (e.key === "Enter") done(input ? input.value : true);
      e.stopPropagation();
    });
    document.body.append(overlay);
    if (input) {
      input.focus();
      input.select();
    } else ok.focus();
  });
}
