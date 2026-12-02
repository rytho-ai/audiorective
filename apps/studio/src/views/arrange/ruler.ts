import { effect } from "@audiorective/core";
import { h, disposer } from "../../dom";
import { snapBeat } from "../../layout";
import { setLoopRegion } from "./loop-region";
import type { ArrangeView } from "./arrange-ctx";
import { t } from "../../i18n";

/** Bar numbers, loop range (orange when enabled) and click/drag to seek. Returns dispose. */
export function renderRuler(host: HTMLElement, view: ArrangeView): () => void {
  const { app, pxPerBeat, totalBeats } = view;
  const d = disposer();
  const project = app.project;
  const ruler = h("div", { class: "arr-ruler", style: { width: "var(--lane-w)", height: "22px" } });
  host.append(ruler);

  // bar lines and numbers
  const barPx = project.meterMap.barBeatsAt(0) * pxPerBeat;
  const step = [1, 2, 4, 8, 16, 32, 64].find((s) => barPx * s >= 80) ?? 64;
  let nextBar = 1;
  const addTicks = (upToBeat: number) => {
    for (; ; nextBar++) {
      const beat = project.meterMap.barToBeat(nextBar);
      if (beat > upToBeat) break;
      const x = beat * pxPerBeat;
      const major = (nextBar - 1) % step === 0;
      const before = loopAnchor();
      const tick = h("div", { class: `tick${major ? " major" : ""}`, style: { left: `${x}px` } });
      const num = major ? h("div", { class: "num", style: { left: `${x}px` } }, String(nextBar)) : null;
      if (before) ruler.insertBefore(tick, before);
      else ruler.append(tick);
      if (num) before ? ruler.insertBefore(num, before) : ruler.append(num);
    }
  };
  // the loop bar is appended below; ticks added later (timeline extended mid-drag) go before it
  const loopAnchor = (): Element | null => ruler.querySelector(":scope > .arr-loop");
  addTicks(totalBeats);
  view.extenders.push(addTicks);

  // loop range
  const loop = h("div", { class: "arr-loop", title: t("arrange.loop.tip") });
  const edgeL = h("div", { class: "edge l", "data-handle": "loop-start" });
  const edgeR = h("div", { class: "edge r", "data-handle": "loop-end" });
  loop.append(edgeL, edgeR);
  ruler.append(loop);
  d.add(
    effect(() => {
      const region = app.ws.loop.cells.region.value;
      const on = app.ws.loop.cells.enabled.value;
      loop.style.display = region ? "" : "none";
      if (region) {
        loop.style.left = `${region.startBeat * pxPerBeat}px`;
        loop.style.width = `${(region.endBeat - region.startBeat) * pxPerBeat}px`;
      }
      loop.classList.toggle("on", on);
    }),
  );

  // seek by click or drag (snapped to ui.snap)
  const seekTo = (e: PointerEvent) => {
    const rect = ruler.getBoundingClientRect();
    const beat = Math.max(0, snapBeat((e.clientX - rect.left) / pxPerBeat, app.ui.snap.value));
    app.ws.seek(app.project.tempoMap.beatToSeconds(beat));
  };
  let dragging = false;
  // loop bar: drag the body to move, an edge to resize (snapped); one undo step on release
  const startLoopDrag = (e: PointerEvent) => {
    const region = app.ws.loop.cells.region.value;
    if (!region) return;
    const mode = e.target === edgeL ? "start" : e.target === edgeR ? "end" : "move";
    const x0 = e.clientX;
    const len = region.endBeat - region.startBeat;
    const min = Math.max(app.ui.snap.value, 0.25);
    let next = { ...region };
    const move = (ev: PointerEvent) => {
      const snap = ev.altKey ? 0 : app.ui.snap.value;
      const dBeat = (ev.clientX - x0) / pxPerBeat;
      if (mode === "move") {
        const start = Math.max(0, snapBeat(region.startBeat + dBeat, snap));
        next = { startBeat: start, endBeat: start + len };
      } else if (mode === "start") {
        next = { startBeat: Math.min(Math.max(0, snapBeat(region.startBeat + dBeat, snap)), region.endBeat - min), endBeat: region.endBeat };
      } else {
        next = { startBeat: region.startBeat, endBeat: Math.max(snapBeat(region.endBeat + dBeat, snap), region.startBeat + min) };
      }
      loop.style.left = `${next.startBeat * pxPerBeat}px`;
      loop.style.width = `${(next.endBeat - next.startBeat) * pxPerBeat}px`;
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (next.startBeat !== region.startBeat || next.endBeat !== region.endBeat) setLoopRegion(app, next);
      else {
        loop.style.left = `${region.startBeat * pxPerBeat}px`;
        loop.style.width = `${len * pxPerBeat}px`;
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const down = (e: PointerEvent) => {
    if (loop.contains(e.target as Node)) {
      e.preventDefault();
      startLoopDrag(e);
      return;
    }
    dragging = true;
    ruler.setPointerCapture(e.pointerId);
    seekTo(e);
  };
  const move = (e: PointerEvent) => dragging && seekTo(e);
  const up = () => (dragging = false);
  ruler.addEventListener("pointerdown", down);
  ruler.addEventListener("pointermove", move);
  ruler.addEventListener("pointerup", up);
  ruler.addEventListener("pointercancel", up);
  d.add(() => ruler.remove());
  return () => d.run();
}
