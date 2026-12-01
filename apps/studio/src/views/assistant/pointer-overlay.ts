import { effect } from "@audiorective/core";
import { selectionFor, selectionsOf } from "@audiorective/daw/selection";
import type { App } from "../../app";
import { HEADER_W, RULER_H, SECTION_H, ROW_H } from "../../layout";
import { h } from "../../dom";
import "./assistant.css";

/**
 * Draws every OTHER writer's pointer (violet caret + name tag on the track lane) and outlines the clips in their
 * selection, in a layer laid over the arrangement. It also records the person's own pointer
 * (selectionFor(project, app.author).point) while the mouse moves over the lanes, so an agent can read it.
 *
 * The arrangement rebuilds its inner DOM on every edit, so this layer lives next to the scroller (not inside it)
 * and reads lane/clip rectangles from the DOM on each refresh.
 */
export function mountWriterPointers(app: App): () => void {
  const layer = h("div", { class: "wp-layer" });
  const viewport = h("div", { class: "wp-viewport" });
  layer.append(viewport);

  let raf = 0;
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(() => ((raf = 0), refresh()));
  };

  const writerColor = (name: string) => (name === app.author ? "var(--text)" : "var(--agent)");

  function refresh() {
    const scroll = document.querySelector<HTMLElement>('[data-role="arrange-scroll"]');
    if (!scroll || !scroll.parentElement) {
      layer.remove();
      return;
    }
    const host = scroll.parentElement;
    if (layer.parentElement !== host) host.append(layer);
    const layerRect = layer.getBoundingClientRect();
    const sRect = scroll.getBoundingClientRect();
    const vpLeft = sRect.left - layerRect.left + HEADER_W;
    const vpTop = sRect.top - layerRect.top + RULER_H + SECTION_H;
    Object.assign(viewport.style, {
      left: `${vpLeft}px`,
      top: `${vpTop}px`,
      width: `${Math.max(0, scroll.clientWidth - HEADER_W)}px`,
      height: `${Math.max(0, scroll.clientHeight - RULER_H - SECTION_H)}px`,
    });
    const vpRect = viewport.getBoundingClientRect();
    const ppb = app.ui.pxPerBeat.value;
    const nodes: HTMLElement[] = [];
    const writers = selectionsOf(app.project).value;
    for (const [name, state] of Object.entries(writers)) {
      if (name === app.author) continue; // the person sees their own mouse
      const color = writerColor(name);
      for (const id of state.clipIds) {
        const clip = scroll.querySelector<HTMLElement>(`.arr-clip[data-clip-id="${CSS.escape(id)}"]`);
        if (!clip) continue;
        const r = clip.getBoundingClientRect();
        nodes.push(
          h("div", {
            class: "wp-clip-outline",
            "data-writer": name,
            style: {
              left: `${r.left - vpRect.left}px`,
              top: `${r.top - vpRect.top}px`,
              width: `${r.width}px`,
              height: `${r.height}px`,
              borderColor: color,
            },
          }),
        );
      }
      const p = state.pointer;
      if (!p) continue;
      const lane = p.trackId ? scroll.querySelector<HTMLElement>(`.arr-lane[data-track-id="${CSS.escape(p.trackId)}"]`) : null;
      const lr = lane?.getBoundingClientRect();
      const x = (lr ? lr.left : vpRect.left + 0) - vpRect.left + p.beat * ppb;
      const top = lr ? lr.top - vpRect.top : 0;
      const height = lr ? lr.height || ROW_H : vpRect.height;
      nodes.push(
        h(
          "div",
          { class: "wp-pointer", "data-writer": name, style: { left: `${x}px`, top: `${top}px`, height: `${height}px`, "--wp": color } },
          h("div", { class: "wp-tag", text: name }),
        ),
      );
    }
    viewport.replaceChildren(...nodes);
  }

  // ---- everyone else: redraw when selections, zoom, tracks or the arrangement DOM change
  const stop = effect(() => {
    selectionsOf(app.project).value;
    app.ui.pxPerBeat.value;
    app.project.tracks;
    schedule();
  });
  const mo = new MutationObserver(schedule);
  const observeRoot = document.querySelector(".shell-main") ?? document.body;
  mo.observe(observeRoot, { childList: true, subtree: true });
  const onScroll = () => schedule();
  document.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onScroll);

  // ---- the person: record the pointer over the lanes (throttled)
  let last = 0;
  let pending: number | null = null;
  let lastKey = "";
  const post = (value: { trackId: string; beat: number } | null) => {
    const key = value ? `${value.trackId}:${value.beat.toFixed(2)}` : "none";
    if (key === lastKey) return;
    lastKey = key;
    try {
      selectionFor(app.project, app.author).point(value);
    } catch {
      /* a track that is being removed: ignore */
    }
  };
  const onMove = (e: PointerEvent) => {
    const lane = (e.target as Element | null)?.closest?.<HTMLElement>(".arr-lane");
    const trackId = lane?.dataset.trackId;
    if (!lane || !trackId) {
      if (lastKey !== "none") post(null);
      return;
    }
    const beat = Math.max(0, (e.clientX - lane.getBoundingClientRect().left) / app.ui.pxPerBeat.value);
    const now = performance.now();
    if (pending) clearTimeout(pending);
    if (now - last > 60) {
      last = now;
      post({ trackId, beat });
    } else pending = window.setTimeout(() => ((last = performance.now()), post({ trackId, beat })), 60);
  };
  const onLeave = () => post(null);
  document.addEventListener("pointermove", onMove, true);
  document.documentElement.addEventListener("pointerleave", onLeave);
  schedule();

  return () => {
    stop();
    mo.disconnect();
    document.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onScroll);
    document.removeEventListener("pointermove", onMove, true);
    document.documentElement.removeEventListener("pointerleave", onLeave);
    if (pending) clearTimeout(pending);
    if (raf) cancelAnimationFrame(raf);
    layer.remove();
    try {
      selectionFor(app.project, app.author).point(null);
    } catch {
      /* project already gone */
    }
  };
}
