import { menusSupported, toggleMenu } from "./instrument-menu";
import "./instrument-controls.css";

// Keep native selects as the value and event source. Render a themed picker
// in the top layer so it also fits inside narrow, scrolling instrument panels.
if (menusSupported) {
  const themed = (target) => target instanceof HTMLSelectElement && !target.multiple && target.size <= 1;
  const itemsOf = (select) =>
    [...select.options]
      .filter((option) => !option.hidden && !(option.disabled && !option.value))
      .map((option) => ({
        label: option.label,
        selected: option.selected,
        disabled: option.matches(":disabled"),
        group: option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : undefined,
        choose() {
          select.selectedIndex = option.index;
          select.dispatchEvent(new Event("input", { bubbles: true }));
          select.dispatchEvent(new Event("change", { bubbles: true }));
        },
      }));
  function pick(event) {
    const select = event.target;
    if (!themed(select) || select.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    toggleMenu(select, select.getAttribute("aria-label") || "Options", itemsOf(select));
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
}
