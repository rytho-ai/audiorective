import "./instrument-controls.css";

// Keep native selects as the value and event source. Render a themed picker
// in the top layer so it also fits inside narrow, scrolling instrument panels.
if ("showPopover" in HTMLElement.prototype) {
  const menu = document.createElement("div");
  menu.className = "instrument-menu";
  menu.popover = "auto";
  menu.setAttribute("role", "listbox");
  document.body.append(menu);

  function open(select) {
    const rect = select.getBoundingClientRect();
    const name = select.getAttribute("aria-label") || "Options";
    menu.setAttribute("aria-label", name);
    menu.replaceChildren();
    let group;
    for (const option of select.options) {
      if (option.hidden || (option.disabled && !option.value)) continue;
      if (option.parentElement instanceof HTMLOptGroupElement && group !== option.parentElement) {
        group = option.parentElement;
        const title = document.createElement("small");
        title.textContent = group.label;
        menu.append(title);
      }
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = option.label;
      item.disabled = option.matches(":disabled");
      item.tabIndex = -1;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(option.selected));
      item.onclick = (event) => {
        menu.hidePopover();
        select.focus({ preventScroll: true });
        if (event.detail) select.blur();
        if (select.selectedIndex === option.index) return;
        select.selectedIndex = option.index;
        select.dispatchEvent(new Event("input", { bubbles: true }));
        select.dispatchEvent(new Event("change", { bubbles: true }));
      };
      menu.append(item);
    }
    menu.style.minWidth = Math.min(innerWidth - 16, Math.max(150, rect.width)) + "px";
    menu.style.inset = "0 auto auto 0";
    menu.showPopover();
    const left = Math.max(8, Math.min(rect.left, innerWidth - menu.offsetWidth - 8));
    const below = rect.bottom + 6;
    const top = below + menu.offsetHeight + 8 <= innerHeight ? below : Math.max(8, rect.top - menu.offsetHeight - 6);
    menu.style.inset = top + "px auto auto " + left + "px";
    const choices = [...menu.querySelectorAll("button:enabled")];
    const current = choices.find((item) => item.getAttribute("aria-selected") === "true") || choices[0];
    current?.focus({ preventScroll: true });
    if (current) menu.scrollTop = current.offsetTop + current.offsetHeight / 2 - menu.clientHeight / 2;
    menu.onkeydown = (event) => {
      event.stopPropagation();
      const i = choices.indexOf(document.activeElement);
      if (event.key === "Tab" || event.key === "Escape") {
        if (event.key === "Escape") event.preventDefault();
        menu.hidePopover();
        select.focus({ preventScroll: true });
        return;
      }
      const next = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: choices.length - 1 }[event.key];
      if (next !== undefined && choices.length) {
        event.preventDefault();
        choices[(next + choices.length) % choices.length]?.focus();
      }
    };
  }
  // The language control keeps its native picker: the menu sits outside the guide's modal dialog, which makes it inert.
  const themed = (target) => target instanceof HTMLSelectElement && !target.closest(".instrument-language") && !target.multiple && target.size <= 1;
  function pick(event) {
    const select = event.target;
    if (!themed(select) || select.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    if (menu.matches(":popover-open")) menu.hidePopover();
    else open(select);
  }
  document.addEventListener(
    "mousedown",
    (event) => {
      if (event.button === 0 && themed(event.target)) event.preventDefault();
    },
    true,
  );
  document.addEventListener("click", pick, true);
  document.addEventListener(
    "keydown",
    (event) => {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) pick(event);
    },
    true,
  );
  window.addEventListener("resize", () => menu.hidePopover());
}
