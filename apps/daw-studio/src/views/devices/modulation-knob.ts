// The modulation rings of an effect knob: a purple arc per route (drag its handle to set the depth, bipolar), the gold dot of the heard value from the Workspace,
// and the readout showing what is heard. The knob's own pointer is the base (the song's value, the knob or an automation lane); routes never write it.
import { effect } from "@audiorective/core";
import type { ModulationRoute } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h } from "../../dom";
import { t } from "../../i18n";
import { bipolar, edit, gesture, routeKey, selectedRoute, signed, svg, trackOf } from "./modulation";

const CX = 32;
const radius = (i: number) => 19 + 3.5 * i;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const point = (r: number, n: number): [number, number] => {
  const a = ((-135 + 270 * n) * Math.PI) / 180;
  return [CX + r * Math.sin(a), CX - r * Math.cos(a)];
};
function arc(r: number, n0: number, n1: number): string {
  n0 = clamp01(n0);
  n1 = clamp01(n1);
  if (n1 - n0 < 0.004) {
    n1 = Math.min(1, n0 + 0.004);
    n0 = n1 - 0.004;
  }
  const [x0, y0] = point(r, n0);
  const [x1, y1] = point(r, n1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${(n1 - n0) * 270 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export type RingOptions = {
  trackId: string;
  slotId: string;
  parameterId: string;
  /** The knob's range and law, as its widget maps a value to an angle. */
  min: number;
  max: number;
  log: boolean;
  /** The knob's name in a sentence ("Filter · Cutoff"). */
  label: string;
  format(value: number): string;
  routes: readonly ModulationRoute[];
  /** The dial element and the readout, for a knob that is not a library widget (a rack insert's dial); defaults are the widget's. */
  control?: HTMLElement | null;
  readout?: HTMLElement | null;
};

const bubble = (() => {
  let el: HTMLElement | null = null;
  return {
    show(x: number, y: number, text: string) {
      el ??= document.body.appendChild(h("div", { class: "dv-mod-bubble" }));
      el.textContent = text;
      el.style.left = `${x + 14}px`;
      el.style.top = `${y - 30}px`;
    },
    hide() {
      el?.remove();
      el = null;
    },
  };
})();

/**
 * Draws the rings over the knob mounted in `host` (the `.dv-knob` of a parameter) and keeps them live: a frame reads the base and the heard value from the Workspace.
 * Returns the function that stops it. `modulated` is true when the knob has any route.
 */
export function mountRings(app: App, host: HTMLElement, o: RingOptions): () => void {
  const control = o.control ?? host.querySelector<HTMLElement>(".ar-parameter-input");
  const readout = o.readout ?? host.querySelector<HTMLElement>(".ar-parameter-value");
  if (!control || !o.routes.length) return () => undefined;
  const norm = (v: number) => clamp01(o.log ? Math.log(Math.max(v, o.min) / o.min) / Math.log(o.max / o.min) : (v - o.min) / (o.max - o.min));
  const value = (n: number) => (o.log ? o.min * Math.pow(o.max / o.min, clamp01(n)) : o.min + clamp01(n) * (o.max - o.min));
  const half = (o.max - o.min) / 2;
  const root = svg("svg", { viewBox: "0 0 64 64", class: "dv-rings", "aria-hidden": "false" });
  const track = svg("path", { class: "trk", d: arc(radius(0), 0, 1) });
  root.append(track);
  const groups = o.routes.map((route, i) => {
    const key = routeKey(route);
    const name = route.from.split(".")[0]!;
    const arcPath = svg("path", { class: "arc" });
    const hit = svg("path", { class: "hit", d: arc(radius(i), 0, 1) }, svg("title", {}));
    hit.firstChild!.textContent = t("devices.mod.arcTitle", { mod: name });
    const grab = svg("circle", { class: "hdh", r: 8 });
    const handle = svg("circle", {
      class: "hd",
      r: 3.6,
      tabindex: 0,
      role: "slider",
      "aria-label": t("devices.mod.depthAria", { mod: name, target: o.label }),
      "aria-valuemin": -100,
      "aria-valuemax": 100,
    });
    const g = svg("g", { class: "rt", "data-route": key }, arcPath, hit, grab, handle);
    root.append(g);
    return { route, key, i, g, arcPath, grab, handle };
  });
  const dot = svg("circle", { class: "dotv", "data-heard": "", r: 3 });
  root.append(dot);
  control.append(root);
  host.dataset.modulated = "true";

  const current = (key: string): ModulationRoute | undefined => trackOf(app, o.trackId)?.modulation.routes.find((r) => routeKey(r) === key);
  let reading: ReturnType<App["ws"]["effectModulation"]>;
  const frame = () => {
    reading = app.ws.effectModulation(o.trackId, o.slotId, o.parameterId);
    if (!reading) return;
    const b = reading.base;
    for (const g of groups) {
      const r = current(g.key);
      if (!r) continue;
      const delta = Math.abs(r.depth) * half;
      const lo = bipolar(r.from) ? b - delta : r.depth >= 0 ? b : b - delta;
      const hi = bipolar(r.from) ? b + delta : r.depth >= 0 ? b + delta : b;
      g.arcPath.setAttribute("d", arc(radius(g.i), norm(lo), norm(hi)));
      const [x, y] = point(radius(g.i), norm(b + r.depth * half));
      for (const el of [g.handle, g.grab]) {
        el.setAttribute("cx", x.toFixed(2));
        el.setAttribute("cy", y.toFixed(2));
      }
      g.handle.setAttribute("aria-valuenow", String(percent100(r.depth)));
      g.handle.setAttribute("aria-valuetext", signed(r.depth));
    }
    const [dx, dy] = point(radius(0), norm(reading.heard));
    dot.setAttribute("cx", dx.toFixed(2));
    dot.setAttribute("cy", dy.toFixed(2));
    if (readout) {
      const text = o.format(reading.heard);
      if (readout.textContent !== text) readout.textContent = text;
      readout.classList.add("dv-heard");
    }
    host.title = t("devices.mod.knobTitle", { base: o.format(b), heard: o.format(reading.heard) });
  };
  let raf = 0;
  const loop = () => {
    frame();
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  const stopSel = effect(() => {
    const sel = selectedRoute.value;
    for (const g of groups) g.g.classList.toggle("sel", g.key === sel);
  });

  const cleanups: Array<() => void> = [];
  for (const g of groups) {
    const write = (v: number) => {
      try {
        app.project.setTrackModulationDepth(o.trackId, g.route.from, g.route.to, v);
      } catch {
        /* the route went with an edit made meanwhile */
      }
    };
    const undo = t("devices.mod.undoDepth", { mod: g.route.from.split(".")[0]!, target: o.label });
    const read = () => current(g.key)?.depth ?? g.route.depth;
    const gest = gesture(app, undo, read, write);
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      selectedRoute.value = g.key;
      const box = control.getBoundingClientRect();
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      document.body.classList.add("dv-mod-dragging");
      const move = (ev: PointerEvent) => {
        const ang = (Math.atan2(ev.clientX - cx, -(ev.clientY - cy)) * 180) / Math.PI;
        const n = ang > 135 ? 1 : ang < -135 ? 0 : (ang + 135) / 270;
        const base = reading?.base ?? value(0.5);
        const depth = Math.max(-2, Math.min(2, Math.round(((value(n) - base) / half) * 50) / 50));
        gest.move(depth);
        bubble.show(ev.clientX, ev.clientY, `${g.route.from.split(".")[0]} ${signed(depth)}`);
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        document.body.classList.remove("dv-mod-dragging");
        bubble.hide();
        gest.end();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      move(e);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        edit(app, t("devices.mod.undoRemoveRoute"), () => app.project.removeTrackModulationRoute(o.trackId, g.route.from, g.route.to));
        return;
      }
      const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      const next = Math.max(-2, Math.min(2, Math.round((read() + step * (e.shiftKey ? 0.2 : 0.02)) * 50) / 50));
      edit(app, undo, () => app.project.setTrackModulationDepth(o.trackId, g.route.from, g.route.to, next));
      selectedRoute.value = g.key;
    };
    for (const el of [g.handle, g.grab, g.g.querySelector(".hit")!]) el.addEventListener("pointerdown", down as EventListener);
    g.handle.addEventListener("keydown", key as EventListener);
    cleanups.push(() => {
      for (const el of [g.handle, g.grab, g.g.querySelector(".hit")!]) el.removeEventListener("pointerdown", down as EventListener);
    });
  }
  return () => {
    cancelAnimationFrame(raf);
    stopSel();
    for (const c of cleanups) c();
    bubble.hide();
    root.remove();
  };
}

const percent100 = (depth: number) => Math.round(depth * 50);
