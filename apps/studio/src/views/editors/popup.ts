import { h } from "../../dom";

export interface PopupItem {
  label: string;
  active?: boolean;
  onPick: () => void;
}

/** Tiny anchored menu: items are laid out in columns; closes on pick, outside click or Escape. */
export function openPopup(anchor: HTMLElement, columns: PopupItem[][], opts: { keepOpen?: boolean } = {}): () => void {
  const box = h("div", { class: "pr-popup" });
  const close = () => {
    box.remove();
    window.removeEventListener("pointerdown", onOutside, true);
    window.removeEventListener("keydown", onKey, true);
  };
  const onOutside = (e: PointerEvent) => {
    if (!box.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  const fill = () => {
    box.replaceChildren(
      ...columns.map((items) =>
        h(
          "div",
          { class: "pr-popup-col" },
          ...items.map((it) =>
            h("button", {
              class: "pr-popup-item",
              "aria-pressed": it.active ? "true" : "false",
              text: it.label,
              onclick: () => {
                it.onPick();
                if (opts.keepOpen) {
                  // re-read active flags is the caller's job; keep simple: close
                }
                close();
              },
            }),
          ),
        ),
      ),
    );
  };
  fill();
  document.body.append(box);
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${Math.max(8, r.top - box.offsetHeight - 6)}px`;
  window.addEventListener("pointerdown", onOutside, true);
  window.addEventListener("keydown", onKey, true);
  return close;
}
