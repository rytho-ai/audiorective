// Knob / fader / meter helpers over the library widgets, with the studio's gesture rule:
// direct writes while dragging, one Undo step on release.
import { cell, effect, untracked } from "@audiorective/core";
import { mountParameter } from "@audiorective/widgets";
import type { App } from "../../app";
import { h } from "../../dom";
import { t } from "../../i18n";
import { reduced } from "../../motion";
import { registerTarget } from "../../midi/targets";
import { midiService } from "../../midi/service";
import { settings } from "../../settings";
import { showMenu } from "../arrange/menu";

/** An external change (undo, redo, an agent edit) eases the control to its new value this fast; the person's own drag never eases. */
const TWEEN_MS = 140;

export interface ControlOptions {
  label: string;
  orientation: "rotary" | "vertical" | "horizontal";
  min: number;
  max: number;
  step?: number;
  scale?: "linear" | "log";
  /** Tracked read of the current value. */
  get(): number;
  /** The value an edit starts from and changes, when `get` can show a moving one. Shown during the edit. Default: `get`. */
  saved?(): number;
  /** True while `get` follows moving automation: the control then shows each value at once instead of easing to it. */
  live?(): boolean;
  /** Direct write (heard at once, no Undo step). */
  set(value: number): void;
  format(value: number): string;
  /** Undo label for the finished gesture. */
  undoLabel: string;
  /** Double-click resets to this value (as one Undo step). */
  reset?: number;
  /** Makes the control learnable: right-click offers 「MIDI Learn」, and a bound CC moves it. `key` is stable across rebuilds (see midi/targets.ts). */
  midi?: { key: string; label: string };
}

/** Mounts a library parameter control and wraps its gesture in one Undo step. Returns dispose. */
export function mountControl(host: HTMLElement, app: App, o: ControlOptions): () => void {
  // The widget reads a display value: it follows the real value at once while the person drags, and eases there
  // for changes that did not come from this control (undo / redo / agent), so the knob visibly travels.
  const display = cell(o.get());
  const saved = o.saved ?? o.get;
  const editing = cell(false);
  let lastWrite: number | null = null;
  let raf = 0;
  const stopFollow = effect(() => {
    const target = editing.value ? saved() : o.get();
    untracked(() => {
      cancelAnimationFrame(raf);
      const from = display.value;
      if (target === from) return;
      if (reduced() || lastWrite === target || o.live?.()) {
        display.value = target;
        return;
      }
      const t0 = performance.now();
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / TWEEN_MS);
        display.value = k >= 1 ? target : from + (target - from) * (1 - Math.pow(1 - k, 3));
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    });
  });
  const param = {
    get value() {
      return display.value;
    },
    set value(v: number) {
      lastWrite = v;
      cancelAnimationFrame(raf);
      o.set(v);
      display.value = v;
    },
  };
  const handle = mountParameter(host, {
    param,
    orientation: o.orientation,
    min: o.min,
    max: o.max,
    step: o.step,
    scale: o.scale,
    label: o.label,
    format: o.format,
  });
  let start: number | null = null;
  const begin = () => {
    if (start !== null) return;
    start = untracked(saved);
    editing.value = true;
    // The widget reads the value it moves from right after this.
    cancelAnimationFrame(raf);
    display.value = start;
  };
  const finish = () => {
    if (start === null) return;
    const from = start;
    start = null;
    const to = untracked(saved);
    if (to !== from) {
      // put the pre-gesture value back directly, then record the move as one edit
      o.set(from);
      app.project.edit(o.undoLabel, () => o.set(to), { author: app.author });
    }
    editing.value = false;
  };
  let dragging = false;
  const pointerEnd = () => {
    dragging = false;
    finish();
  };
  const down = () => {
    dragging = true;
    begin();
    window.addEventListener("pointerup", pointerEnd, { once: true });
    window.addEventListener("pointercancel", pointerEnd, { once: true });
  };
  host.addEventListener("pointerdown", down, true);
  // Only value keys start a keyboard gesture; Cmd+Z on a focused control must not be recorded as a move.
  const VALUE_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
  const keyBegin = (e: KeyboardEvent) => {
    if (VALUE_KEYS.has(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) begin();
  };
  host.addEventListener("keydown", keyBegin, true);
  // Shift is released during a drag (fine movement), and focus can leave before the value key is released.
  const keyEnd = () => {
    if (!dragging) finish();
  };
  host.addEventListener("keyup", keyEnd, true);
  host.addEventListener("focusout", keyEnd);
  const dbl = () => {
    if (o.reset === undefined) return;
    const from = saved();
    if (from === o.reset) return;
    app.project.edit(o.undoLabel, () => o.set(o.reset!), { author: app.author });
  };
  host.addEventListener("dblclick", dbl);

  // ---- MIDI Learn: right-click, then move a hardware control
  let unregister: (() => void) | null = null;
  let stopLearnMark: (() => void) | null = null;
  const onMenu = (e: MouseEvent) => {
    const m = o.midi;
    if (!m) return;
    e.preventDefault();
    e.stopPropagation();
    const midi = midiService(app);
    const bound = settings.midiBindings.value.find((b) => b.key === m.key);
    showMenu(e.clientX, e.clientY, [
      midi.learning.value?.key === m.key
        ? { label: t("devices.ctl.cancelLearn"), run: () => midi.cancelLearn() }
        : { label: "MIDI Learn", hint: t("devices.ctl.learnHint"), run: () => void midi.learn({ key: m.key, label: m.label }) },
      ...(bound ? [{ label: t("devices.ctl.clearBinding", { cc: bound.cc }), run: () => midi.removeBinding(bound) }] : []),
    ]);
  };
  if (o.midi) {
    const key = o.midi.key;
    unregister = registerTarget(key, {
      label: o.midi.label,
      min: o.min,
      max: o.max,
      scale: o.scale,
      get: () => untracked(saved),
      set: o.set,
      undoLabel: o.undoLabel,
    });
    host.dataset.midiKey = key;
    host.addEventListener("contextmenu", onMenu);
    stopLearnMark = effect(() => {
      host.classList.toggle("midi-learning", midiService(app).learning.value?.key === key);
      host.classList.toggle(
        "midi-bound",
        settings.midiBindings.value.some((b) => b.key === key),
      );
    });
  }
  return () => {
    unregister?.();
    stopLearnMark?.();
    host.removeEventListener("contextmenu", onMenu);
    host.removeEventListener("pointerdown", down, true);
    host.removeEventListener("keydown", keyBegin, true);
    host.removeEventListener("keyup", keyEnd, true);
    host.removeEventListener("focusout", keyEnd);
    host.removeEventListener("dblclick", dbl);
    cancelAnimationFrame(raf);
    stopFollow();
    handle.dispose();
    host.replaceChildren();
  };
}

/** Meter floor in dBFS: everything quieter reads as empty. */
const METER_FLOOR = -60;
const meterFrac = (db: number) => (Number.isNaN(db) ? 0 : db === Infinity ? 1 : Math.min(1, Math.max(0, (db - METER_FLOOR) / -METER_FLOOR)));

/**
 * Segmented level strip with a peak-hold tick; the numeric readout shows the same hold (1.2 s, then it falls 24 dB/s).
 * It reads the dBFS callback once per animation frame and draws it as it is: no CSS transition, no easing. Returns dispose.
 */
export function mountPeakMeter(host: HTMLElement, readout: HTMLElement, read: () => number): () => void {
  const cover = h("div", { class: "lvl-cover" });
  const tick = h("div", { class: "lvl-hold" });
  const lane = h("div", { class: "lvl-holdlane" }, tick);
  const el = h(
    "div",
    { class: "lvl", role: "meter", "aria-label": t("devices.ctl.peakLevel"), "aria-valuemin": String(METER_FLOOR), "aria-valuemax": "0" },
    cover,
    h("div", { class: "lvl-segs" }),
    lane,
  );
  host.append(el);
  let hold = -Infinity;
  let holdAt = 0;
  let last = 0;
  let raf = 0;
  let hot = false;
  const frame = () => {
    const v = untracked(read);
    const now = performance.now();
    if (v >= hold) {
      hold = v;
      holdAt = now;
    } else if (now - holdAt > 1200) {
      hold = Math.max(v, hold - ((now - Math.max(last, holdAt + 1200)) / 1000) * 24);
    }
    last = now;
    cover.style.transform = `scaleY(${1 - meterFrac(v)})`;
    lane.style.transform = `translateY(${(1 - meterFrac(hold)) * 100}%)`;
    const text = Number.isFinite(hold) && hold > -60 ? hold.toFixed(1) : "-∞"; // below -60 dBFS reads as silence
    if (readout.textContent !== text) readout.textContent = text;
    const nowHot = hold > -0.5;
    if (nowHot !== hot) {
      hot = nowHot;
      readout.classList.toggle("hot", hot);
      el.classList.toggle("hot", hot);
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(raf);
    el.remove();
  };
}

export const dbText = (linear: number) => (linear <= 0.0001 ? "-∞" : (20 * Math.log10(linear)).toFixed(1));
