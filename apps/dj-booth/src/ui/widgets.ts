// ui/widgets.ts: shared widgets used by every layout: command buttons, the rotary knob, the level bar, segmented control. Widgets take
// values and callbacks, never raw colours (they use skin tokens through CSS classes in ui/base.css).
import type { App } from "../core/app";
import type { Scope } from "../core/scope";
import { h, svg } from "./dom";

/**
 * A button bound to a command: it carries `data-cmd="<id>"` (key hints find controls by it). A command with a `release` (CUE, nudge) is
 * a hold: pointer down runs it, pointer up / leave / cancel releases it. Others run on click.
 */
export function cmdBtn(app: App, id: string, label: Node | string, opts: { class?: string; title?: string; aria?: string } = {}): HTMLButtonElement {
  const cmd = app.commands.get(id);
  const b = h(
    "button",
    {
      class: `btn ${opts.class ?? ""}`.trim(),
      type: "button",
      "data-cmd": id,
      title: opts.title,
      "aria-label": opts.aria ?? (typeof label === "string" ? undefined : app.commands.label(id)),
    },
    label,
  );
  if (cmd?.release) {
    let down = false;
    const end = () => {
      if (!down) return;
      down = false;
      app.commands.run(id, "up");
    };
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      down = true;
      b.setPointerCapture(e.pointerId);
      app.commands.run(id, "down");
    });
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", end);
    b.addEventListener("lostpointercapture", end);
  } else b.addEventListener("click", () => app.commands.run(id, "down"));
  return b;
}

/** toggle a class from a boolean; returns the element for chaining */
export function lit(el: Element, on: boolean, cls = "on") {
  if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
  if (el instanceof HTMLButtonElement && (el.classList.contains("btn") || el.getAttribute("role") === "switch"))
    el.setAttribute("aria-pressed", String(on));
}

export interface KnobOptions {
  label: string;
  /** accessible name; defaults to label */
  aria?: string;
  /** 0..1 */
  get: () => number;
  set: (n: number) => void;
  /** double-click returns here (0..1) */
  home: number;
  /** text for the value, e.g. "-3.0 dB" */
  text?: (n: number) => string;
  /** the arc fills from home to the value instead of from 0 */
  centred?: boolean;
}

/**
 * Rotary knob, 270 degrees. Drag up or down, wheel, arrow keys, double-click to reset. `refresh()` redraws from `get()`; call it from a
 * frame callback or a subscription (it only touches the DOM when the value moved).
 */
export function svgKnob(scope: Scope, o: KnobOptions): { el: HTMLElement; refresh: () => void } {
  const R = 15;
  const pt = (deg: number) => [20 + R * Math.cos((deg * Math.PI) / 180), 20 + R * Math.sin((deg * Math.PI) / 180)] as const;
  const arc = (a0: number, a1: number) => {
    const [x0, y0] = pt(a0);
    const [x1, y1] = pt(a1);
    return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${R} ${R} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };
  const track = svg("circle", { cx: 20, cy: 20, r: R, class: "knob-track", "stroke-dasharray": "70.7 94.2", transform: "rotate(135 20 20)" });
  const value = svg("path", { class: "knob-arc", fill: "none" });
  const body = svg("svg", { width: 34, height: 34, viewBox: "0 0 40 40", "aria-hidden": "true" }, track, value);
  const name = h("span", { class: "knob-label" }, o.label);
  const el = h(
    "div",
    { class: "knob", role: "slider", tabindex: 0, "aria-label": o.aria ?? o.label, "aria-valuemin": 0, "aria-valuemax": 100 },
    body as unknown as Node,
    name,
  );
  let shown = -1;
  const refresh = () => {
    const n = Math.min(1, Math.max(0, o.get()));
    if (Math.abs(n - shown) < 0.0005) return;
    shown = n;
    const from = o.centred ? 135 + 270 * o.home : 135;
    const to = 135 + 270 * Math.max(0.004, n);
    value.setAttribute("d", Math.abs(to - from) < 0.5 ? "" : arc(Math.min(from, to), Math.max(from, to)));
    el.setAttribute("aria-valuenow", String(Math.round(n * 100)));
    el.setAttribute("aria-valuetext", o.text ? o.text(n) : `${Math.round(n * 100)}%`);
    el.title = `${o.aria ?? o.label}: ${o.text ? o.text(n) : `${Math.round(n * 100)}%`}`;
  };
  const move = (n: number) => {
    o.set(Math.min(1, Math.max(0, n)));
    refresh();
  };
  let drag: { y: number; v: number } | null = null;
  scope.on(el, "pointerdown", (e: PointerEvent) => {
    if (e.button !== 0) return;
    drag = { y: e.clientY, v: o.get() };
    el.setPointerCapture(e.pointerId);
    el.focus();
  });
  scope.on(el, "pointermove", (e: PointerEvent) => {
    if (drag) move(drag.v + (drag.y - e.clientY) / (e.shiftKey ? 600 : 150));
  });
  const up = () => (drag = null);
  scope.on(el, "pointerup", up);
  scope.on(el, "pointercancel", up);
  scope.on(el, "dblclick", () => move(o.home));
  scope.on(
    el,
    "wheel",
    (e: WheelEvent) => {
      e.preventDefault();
      move(o.get() - Math.sign(e.deltaY) * 0.03);
    },
    { passive: false },
  );
  scope.on(el, "keydown", (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const d = e.key === "ArrowUp" || e.key === "ArrowRight" ? step : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -step : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    move(o.get() + d);
  });
  refresh();
  return { el, refresh };
}

/** A level bar of `segments` LEDs from a dB reading: green below -6 dB, then cue colour, then danger at 0. `set(db)` is cheap. */
export function levelBar(segments: number, vertical = false): { el: HTMLElement; set: (db: number) => void } {
  const leds = Array.from({ length: segments }, () => h("span", { class: "led" }));
  const el = h("div", { class: `meter ${vertical ? "meter-v" : ""}`, role: "img", "aria-label": "level" }, ...leds);
  let lit = -1;
  return {
    el,
    set(db) {
      // -42 dB at the first segment, 0 dB at the last
      const n = db <= -42 ? 0 : Math.min(segments, Math.ceil(((db + 42) / 42) * segments));
      if (n === lit) return;
      lit = n;
      leds.forEach((l, i) => {
        const on = i < n;
        const zone = i >= segments - 1 ? "hot" : i >= segments - 3 ? "warm" : "ok";
        l.className = on ? `led on ${zone}` : "led";
      });
    },
  };
}

/** Segmented choice (radiogroup). Used by Settings rows and popovers. */
export function segmented<T extends string | number>(
  scope: Scope,
  label: string,
  options: readonly { value: T; label: string }[],
  cell: { value: T; subscribe(l: (v: T) => void, o?: { immediate?: boolean }): () => void },
): HTMLElement {
  const buttons = options.map((o) => {
    const b = h("button", { class: "seg-btn", type: "button", role: "radio", "data-value": String(o.value) }, o.label);
    b.addEventListener("click", () => (cell.value = o.value));
    return { b, value: o.value };
  });
  const el = h("div", { class: "seg", role: "radiogroup", "aria-label": label }, ...buttons.map((x) => x.b));
  scope.sub(cell, (v) => buttons.forEach((x) => x.b.setAttribute("aria-checked", String(x.value === v))));
  return el;
}
