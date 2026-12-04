// A controller-style fader: a slot, a cap, pointer drag, arrow keys, double-click to reset. Value n is 0..1 (1 = top / right).
import type { Scope } from "../../core/scope";
import { h } from "../../ui/dom";

export interface FaderOptions {
  vertical: boolean;
  label: string;
  get: () => number;
  set: (n: number) => void;
  home: number;
  /** text for aria-valuetext */
  text?: (n: number) => string;
  /** a centre mark across the slot (pitch fader) */
  centreMark?: boolean;
  data?: Record<string, string>;
}

export function fader(scope: Scope, o: FaderOptions): { el: HTMLElement; refresh: () => void } {
  const cap = h("div", { class: "fd-cap" });
  const travel = h("div", { class: "fd-travel" }, cap);
  const el = h(
    "div",
    {
      class: `fd ${o.vertical ? "fd-v" : "fd-h"}`,
      role: "slider",
      tabindex: 0,
      "aria-label": o.label,
      "aria-orientation": o.vertical ? "vertical" : "horizontal",
      "aria-valuemin": 0,
      "aria-valuemax": 100,
    },
    h("div", { class: "fd-slot" }),
    o.centreMark ? h("div", { class: "fd-mark" }) : null,
    travel,
  );
  for (const [k, v] of Object.entries(o.data ?? {})) el.dataset[k] = v;
  let shown = -1;
  const refresh = () => {
    const n = Math.min(1, Math.max(0, o.get()));
    if (Math.abs(n - shown) < 0.0005) return;
    shown = n;
    if (o.vertical) cap.style.top = `${(1 - n) * 100}%`;
    else cap.style.left = `${n * 100}%`;
    el.setAttribute("aria-valuenow", String(Math.round(n * 100)));
    el.setAttribute("aria-valuetext", o.text ? o.text(n) : `${Math.round(n * 100)}%`);
  };
  const fromPointer = (e: PointerEvent) => {
    const r = travel.getBoundingClientRect();
    const n = o.vertical ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    o.set(Math.min(1, Math.max(0, n)));
    refresh();
  };
  let drag = false;
  scope.on(el, "pointerdown", (e: PointerEvent) => {
    if (e.button !== 0) return;
    drag = true;
    el.setPointerCapture(e.pointerId);
    el.focus();
    fromPointer(e);
  });
  scope.on(el, "pointermove", (e: PointerEvent) => drag && fromPointer(e));
  const up = () => (drag = false);
  scope.on(el, "pointerup", up);
  scope.on(el, "pointercancel", up);
  scope.on(el, "dblclick", () => {
    o.set(o.home);
    refresh();
  });
  scope.on(el, "keydown", (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const d = e.key === "ArrowUp" || e.key === "ArrowRight" ? step : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -step : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    o.set(Math.min(1, Math.max(0, o.get() + d)));
    refresh();
  });
  refresh();
  return { el, refresh };
}
