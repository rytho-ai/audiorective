// One themed listbox for every picker of an instrument page: its own selects and the language control.
import "./instrument-menu.css";

export type MenuItem = { label: string; selected: boolean; disabled?: boolean; group?: string; choose: () => void };

export const menusSupported = typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;
let menu: HTMLDivElement | undefined;
let owner: HTMLElement | undefined;
let pressedOwner = false;

export function closeMenu() {
  if (menu?.matches(":popover-open")) menu.hidePopover();
}

function create() {
  const el = document.createElement("div");
  el.className = "instrument-menu";
  el.popover = "auto";
  el.setAttribute("role", "listbox");
  el.addEventListener("toggle", (event) => {
    if (owner?.hasAttribute("aria-expanded")) owner.setAttribute("aria-expanded", String(event.newState === "open"));
  });
  // A press on the control closes the open menu before its click arrives. Remember it, so that click does not open the menu again.
  document.addEventListener("pointerdown", (event) => (pressedOwner = el.matches(":popover-open") && !!owner?.contains(event.target as Node)), true);
  window.addEventListener("resize", closeMenu);
  return el;
}

/** Opens the menu under `control`, or closes it when `control` already has it open. */
export function toggleMenu(control: HTMLElement, name: string, items: MenuItem[]) {
  menu ??= create();
  const wasOpen = pressedOwner || (menu.matches(":popover-open") && owner === control);
  pressedOwner = false;
  closeMenu();
  if (wasOpen) return;
  owner = control;
  const list = menu;
  // A modal dialog makes everything outside it inert, so the menu moves inside the one that holds the control.
  const host = control.closest("dialog") ?? document.body;
  if (list.parentElement !== host) host.append(list);
  list.setAttribute("aria-label", name);
  list.replaceChildren();
  let group: string | undefined;
  for (const { label, selected, disabled = false, group: title, choose } of items) {
    if (title !== undefined && title !== group) {
      group = title;
      const heading = document.createElement("small");
      heading.textContent = title;
      list.append(heading);
    }
    // Not a button: each guide styles the buttons of its dialog, and those rules would repaint the options.
    const item = document.createElement("div");
    item.textContent = label;
    if (disabled) item.setAttribute("aria-disabled", "true");
    item.tabIndex = -1;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(selected));
    item.onclick = (event) => {
      event.stopPropagation();
      if (disabled) return;
      closeMenu();
      control.focus({ preventScroll: true });
      if (event.detail) control.blur();
      if (!selected) choose();
    };
    list.append(item);
  }
  // The language button sits inside the pill that people see.
  const rect = (control.closest(".instrument-language") ?? control).getBoundingClientRect();
  list.style.minWidth = Math.min(innerWidth - 16, rect.width) + "px";
  list.style.inset = "0 auto auto 0";
  list.showPopover();
  // Line up with the control's nearer edge: a control on the right opens toward the middle of the page.
  const fromRight = rect.left + rect.width / 2 > innerWidth / 2;
  const left = Math.max(8, Math.min(fromRight ? rect.right - list.offsetWidth : rect.left, innerWidth - list.offsetWidth - 8));
  const below = rect.bottom + 6;
  const under = below + list.offsetHeight + 8 <= innerHeight;
  const top = under ? below : Math.max(8, rect.top - list.offsetHeight - 6);
  list.style.setProperty("--menu-origin", (under ? "top " : "bottom ") + (fromRight ? "right" : "left"));
  list.style.inset = top + "px auto auto " + left + "px";
  const choices = [...list.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled])')];
  const current = choices.find((item) => item.getAttribute("aria-selected") === "true") ?? choices[0];
  current?.focus({ preventScroll: true });
  if (current) list.scrollTop = current.offsetTop + current.offsetHeight / 2 - list.clientHeight / 2;
  list.onkeydown = (event) => {
    event.stopPropagation();
    if (event.key === "Tab" || event.key === "Escape") {
      if (event.key === "Escape") event.preventDefault();
      closeMenu();
      control.focus({ preventScroll: true });
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!event.repeat) (document.activeElement as HTMLElement).click();
      return;
    }
    const i = choices.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: choices.length - 1 }[event.key];
    if (next !== undefined && choices.length) {
      event.preventDefault();
      choices[(next + choices.length) % choices.length]?.focus();
    }
  };
}
