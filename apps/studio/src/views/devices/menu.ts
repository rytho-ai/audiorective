import { h } from "../../dom";

/** A small popup list anchored under an element; closes on outside click or Escape. */
export function openMenu(anchor: HTMLElement, items: ReadonlyArray<{ label: string; hint?: string; run: () => void }>): void {
  document.querySelectorAll(".dv-menu").forEach((m) => m.remove());
  const rect = anchor.getBoundingClientRect();
  const menu = h(
    "div",
    { class: "dv-menu", role: "menu" },
    ...items.map((it) =>
      h(
        "button",
        {
          class: "dv-menu-item",
          role: "menuitem",
          onclick: () => {
            close();
            it.run();
          },
        },
        h("span", {}, it.label),
        it.hint ? h("small", {}, it.hint) : null,
      ),
    ),
  );
  document.body.append(menu);
  const top = Math.min(rect.bottom + 4, window.innerHeight - menu.offsetHeight - 8);
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, top)}px`;
  const onDown = (e: Event) => {
    if (!menu.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  function close() {
    menu.remove();
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
  }
  setTimeout(() => {
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
  });
}
