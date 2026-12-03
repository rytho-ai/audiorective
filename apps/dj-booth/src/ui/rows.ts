// ui/rows.ts: Settings rows in the shape of the Settings design: a card ("group") with a small caps title and rows of label + description
// on the left and one control on the right (segmented choice, switch, info value or button). A Settings section calls `group()` on the
// element the shell gives it. All text passed in is already translated (call `t()` when mounting; the page remounts on a language switch).
import type { Scope } from "../core/scope";
import { registerStrings, t } from "../core/i18n";
import { h } from "./dom";
import { segmented } from "./widgets";

interface RowBase {
  label: string;
  desc?: string;
  /** shows the "New" tag from the design */
  isNew?: boolean;
  /** a stable id for tests: becomes data-setting */
  id?: string;
}
registerStrings({ en: { "ui.rows.new": "New" }, "zh-Hant": { "ui.rows.new": "新增" } });

type ValueCell<T> = { value: T; subscribe(l: (v: T) => void, o?: { immediate?: boolean }): () => void };

function row(base: RowBase, control: Node): HTMLElement {
  const label = h("span", { class: "row-label" }, base.label, base.isNew ? h("span", { class: "tag-new" }, t("ui.rows.new")) : null);
  return h(
    "div",
    { class: "set-row", "data-setting": base.id },
    h("div", { class: "row-text" }, label, base.desc ? h("span", { class: "row-desc" }, base.desc) : null),
    control,
  );
}

export function group(el: HTMLElement, title: string, ...rows: HTMLElement[]) {
  el.classList.add("set-group");
  el.append(h("div", { class: "set-group-title" }, title), ...rows);
}

export function segRow<T extends string | number>(
  scope: Scope,
  o: RowBase & { options: readonly { value: T; label: string }[]; cell: ValueCell<T> },
) {
  return row(o, segmented(scope, o.label, o.options, o.cell));
}

export function toggleRow(scope: Scope, o: RowBase & { cell: ValueCell<boolean> }) {
  const b = h("button", { class: "switch", type: "button", role: "switch", "aria-label": o.label }, h("span", { class: "switch-knob" }));
  b.addEventListener("click", () => (o.cell.value = !o.cell.value));
  scope.sub(o.cell, (v) => b.setAttribute("aria-checked", String(v)));
  return row(o, b);
}

/** a read-only value; `value` may be a function so the row can show a live reading (refresh it yourself with `el.update()`) */
export function infoRow(o: RowBase & { value: string }) {
  const v = h("span", { class: "row-value" }, o.value);
  const el = row(o, v) as HTMLElement & { update?: (s: string) => void };
  el.update = (s) => (v.textContent = s);
  return el;
}

/** a row whose control is a link (a download): `update` changes the description and hides or shows the link */
export function linkRow(o: RowBase & { link: string; href: string; download?: string }) {
  const a = h("a", { class: "btn row-button", href: o.href, target: "_blank", rel: "noopener" }, o.link);
  if (o.download) a.setAttribute("download", o.download);
  const el = row(o, a) as HTMLElement & { update?: (desc: string, showLink: boolean) => void };
  el.update = (desc, showLink) => {
    const d = el.querySelector(".row-desc");
    if (d) d.textContent = desc;
    a.hidden = !showLink;
  };
  return el;
}

export function buttonRow(o: RowBase & { button: string; onClick: () => void }) {
  const b = h("button", { class: "btn row-button", type: "button" }, o.button);
  b.addEventListener("click", o.onClick);
  return row(o, b);
}
