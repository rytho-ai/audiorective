// Small form controls for the settings panel, each bound to one cell of the settings store.
import { effect, type Cell } from "@audiorective/core";
import { h } from "../../dom";
import { t } from "../../i18n";
import { THEME_IDS } from "../../theme";
import type { ThemeChoice } from "../../settings";

type Dispose = { add(fn: () => void): void };

/** A row: label and control on one line, one muted line under it saying what the setting affects. */
export function row(label: string, control: Node | null, note?: string, attrs: Record<string, unknown> = {}): HTMLElement {
  return h(
    "div",
    { class: "st-row", ...attrs },
    h("div", { class: `st-line${label ? "" : " bare"}` }, label ? h("span", { class: "st-label" }, label) : null, control),
    note ? h("div", { class: "st-note" }, note) : null,
  );
}

/** Segmented buttons: the pressed one is the cell's value. */
export function seg<T extends string | number>(d: Dispose, cellRef: Cell<T>, items: ReadonlyArray<readonly [T, string]>, name: string): HTMLElement {
  const el = h("div", { class: "seg st-seg", "data-seg": name });
  const buttons = items.map(([value, label]) =>
    h("button", { class: "pill sm", "data-value": String(value), text: label, onclick: () => (cellRef.value = value) }),
  );
  el.append(...buttons);
  d.add(
    effect(() => {
      const cur = String(cellRef.value);
      buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === cur)));
    }),
  );
  return el;
}

/** An on / off pill. */
export function toggle(
  d: Dispose,
  cellRef: Cell<boolean>,
  name: string,
  labels: readonly [string, string] = [t("settings.on"), t("settings.off")],
): HTMLElement {
  const b = h("button", { class: "pill sm st-toggle", "data-setting": name, role: "switch", onclick: () => (cellRef.value = !cellRef.value) });
  d.add(
    effect(() => {
      const on = cellRef.value;
      b.setAttribute("aria-pressed", String(on));
      b.setAttribute("aria-checked", String(on));
      b.textContent = on ? labels[0] : labels[1];
    }),
  );
  return b;
}

export function select<T extends string | number>(
  d: Dispose,
  cellRef: Cell<T>,
  items: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>,
  name: string,
  parse: (raw: string) => T,
): HTMLSelectElement {
  const el = h("select", { class: "st-select", "data-setting": name }) as HTMLSelectElement;
  for (const it of items) el.append(h("option", { value: String(it.value), text: it.label, disabled: it.disabled ? "" : null }));
  el.addEventListener("change", () => (cellRef.value = parse(el.value)));
  d.add(effect(() => void (el.value = String(cellRef.value))));
  return el;
}

/** A number field; Enter / blur commits, typing never reaches the global shortcuts. */
export function numberField(
  d: Dispose,
  cellRef: Cell<number>,
  o: { min: number; max: number; step?: number; unit?: string; name: string },
): HTMLElement {
  const input = h("input", {
    class: "rec-num st-num",
    type: "number",
    min: String(o.min),
    max: String(o.max),
    step: String(o.step ?? 1),
    "data-setting": o.name,
    "aria-label": o.name,
  }) as HTMLInputElement;
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") input.blur();
  });
  input.addEventListener("change", () => {
    const v = Number(input.value);
    cellRef.value = Number.isFinite(v) ? Math.min(o.max, Math.max(o.min, v)) : cellRef.value;
    input.value = String(cellRef.value);
  });
  d.add(effect(() => void (document.activeElement !== input && (input.value = String(cellRef.value)))));
  return h("span", { class: "st-numwrap" }, input, o.unit ? h("span", { class: "st-unit" }, o.unit) : null);
}

/** A slider with a value read-out. */
export function slider(
  d: Dispose,
  cellRef: Cell<number>,
  o: { min: number; max: number; step: number; name: string; format: (v: number) => string },
): HTMLElement {
  const input = h("input", {
    class: "st-range",
    type: "range",
    min: String(o.min),
    max: String(o.max),
    step: String(o.step),
    "data-setting": o.name,
    "aria-label": o.name,
  }) as HTMLInputElement;
  const read = h("span", { class: "st-unit st-readout" });
  input.addEventListener("input", () => (cellRef.value = Number(input.value)));
  d.add(
    effect(() => {
      input.value = String(cellRef.value);
      read.textContent = o.format(cellRef.value);
    }),
  );
  return h("span", { class: "st-numwrap" }, input, read);
}

const THEME_CHOICES = [...THEME_IDS, "system"] as const;

/** The theme choice: one card per theme with a swatch of its own colours (the swatch carries data-theme, so theme.css paints it), plus 跟隨系統. */
export function themePicker(d: Dispose, cellRef: Cell<ThemeChoice>): HTMLElement {
  const el = h("div", { class: "th-picker", role: "radiogroup", "data-seg": "theme" });
  const cards = THEME_CHOICES.map((id) => {
    const swatch =
      id === "system"
        ? h(
            "span",
            { class: "th-sw th-sys", "aria-hidden": "true" },
            h("span", { class: "th-half", "data-theme": "canvas" }),
            h("span", { class: "th-half", "data-theme": "midnight" }),
          )
        : h(
            "span",
            { class: "th-sw", "data-theme": id, "aria-hidden": "true" },
            h("span", { class: "th-bar" }),
            h("span", { class: "th-dots" }, h("i", { class: "a" }), h("i", { class: "s" }), h("i", { class: "g" })),
          );
    return h(
      "button",
      { class: "th-card", role: "radio", "data-value": id, onclick: () => (cellRef.value = id) },
      swatch,
      h("span", { class: "th-name" }, t(`settings.theme.${id}`)),
    );
  });
  el.append(...cards);
  d.add(
    effect(() => {
      const cur = cellRef.value;
      cards.forEach((b) => {
        const on = b.dataset.value === cur;
        b.setAttribute("aria-checked", String(on));
        b.setAttribute("aria-pressed", String(on));
      });
    }),
  );
  return el;
}
