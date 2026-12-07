// The knob of a patch parameter (card, node and inspector share it): drag up and down, double-click to reset, arrow keys. A drag writes straight to the song while it moves
// (heard at once, no Undo step) and records one Undo step when it ends, the studio's gesture rule (see controls.ts).
import { effect, untracked } from "@audiorective/core";
import type { App } from "../../app";
import { h } from "../../dom";
import { t } from "../../i18n";
import { angleOf, formatValue, fromNorm, toNorm, type ParamDescription } from "./patch-state";

/** True while a knob or a node is being dragged: the editor then updates values in place instead of rebuilding its panels under the pointer. */
export const gesture = { active: false };

export type DialOptions = {
  label: string;
  description: Pick<ParamDescription, "min" | "max" | "scale" | "step" | "unit" | "default">;
  /** Tracked read of the song's value. */
  get(): number;
  /** Direct write to the song (no Undo step). */
  set(value: number): void;
  undoLabel: string;
  /** Extra element placed on the knob's corner (the expose dot). */
  corner?: HTMLElement;
};

/** Fills `host` (a `.knob`) with a dial, its value and its label; returns dispose. */
export function mountDial(host: HTMLElement, app: App, o: DialOptions): () => void {
  const d = o.description as ParamDescription;
  const dial = h("div", {
    class: "dial",
    role: "slider",
    tabindex: "0",
    "aria-label": o.label,
    "aria-valuemin": String(d.min),
    "aria-valuemax": String(d.max),
    title: t("devices.patch.canvas.knobTitle", { label: o.label }),
  });
  const value = h("span", { class: "v" });
  host.classList.add("knob");
  host.append(...(o.corner ? [o.corner] : []), dial, value, h("span", { class: "l", text: o.label }));
  const stop = effect(() => {
    const v = o.get();
    const text = formatValue(d, v);
    dial.style.setProperty("--a", `${angleOf(d, v)}deg`);
    dial.setAttribute("aria-valuenow", String(v));
    dial.setAttribute("aria-valuetext", text);
    value.textContent = text;
  });
  const commit = (from: number, to: number) => {
    if (to === from) return;
    // put the pre-gesture value back directly, then record the move as one edit
    o.set(from);
    app.project.edit(o.undoLabel, () => o.set(to), { author: app.author });
  };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    dial.setPointerCapture(e.pointerId);
    dial.focus();
    const y0 = e.clientY;
    const from = untracked(o.get);
    const n0 = toNorm(d, from);
    gesture.active = true;
    const move = (ev: PointerEvent) => o.set(fromNorm(d, n0 + (y0 - ev.clientY) / (ev.shiftKey ? 600 : 160)));
    const up = () => {
      dial.removeEventListener("pointermove", move);
      dial.removeEventListener("pointerup", up);
      dial.removeEventListener("pointercancel", up);
      gesture.active = false;
      commit(from, untracked(o.get));
    };
    dial.addEventListener("pointermove", move);
    dial.addEventListener("pointerup", up);
    dial.addEventListener("pointercancel", up);
  };
  const onDouble = () => commit(untracked(o.get), d.default as number);
  const onKey = (e: KeyboardEvent) => {
    const dir = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const from = untracked(o.get);
    const to = fromNorm(d, toNorm(d, from) + (dir * (e.shiftKey ? 1 : 5)) / 100);
    if (to !== from) app.project.edit(o.undoLabel, () => o.set(to), { author: app.author });
  };
  dial.addEventListener("pointerdown", onDown);
  dial.addEventListener("dblclick", onDouble);
  dial.addEventListener("keydown", onKey);
  return () => {
    stop();
    dial.removeEventListener("pointerdown", onDown);
    dial.removeEventListener("dblclick", onDouble);
    dial.removeEventListener("keydown", onKey);
    host.replaceChildren();
  };
}
