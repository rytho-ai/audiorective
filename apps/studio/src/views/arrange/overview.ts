import { effect, untracked } from "@audiorective/core";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { GUTTER_W, ORIGIN_W, clipSpanBeats } from "../../layout";
import { trackColor, trackColorsExt } from "../../colors";
import { audibleBeat } from "../../audible-position";
import { orderedLaneTracks } from "./arrange-ctx";
import { trackHeight, trackHeightsExt } from "./track-height";
import "./overview.css";
import { t } from "../../i18n";

const STORE_KEY = "studio.arrange.overview.collapsed";
const readCollapsed = (): boolean => {
  try {
    return localStorage.getItem(STORE_KEY) === "1";
  } catch {
    return false;
  }
};

/**
 * 「全曲總覽」: a compact map of the whole song above the arrangement. Clips in track colour, the playhead (read from the
 * audible clock every frame, never eased) and the window the arrangement shows. Click centres the window, dragging it scrolls;
 * Arrow / Page Up / Page Down / Home / End scroll while it has focus. Width, zoom and row heights follow the arrangement.
 */
export function mountOverview(host: HTMLElement, scroll: HTMLElement, app: App): () => void {
  const d = disposer();
  const toggle = h("button", {
    class: "ov-toggle",
    "data-role": "overview-toggle",
    "aria-label": t("arrange.overview.collapseAria"),
    title: t("arrange.overview.toggle"),
  });
  const label = h("div", { class: "ov-label" }, h("span", {}, t("arrange.overview.title")), toggle);
  const art = h("div", { class: "ov-art", "aria-hidden": "true" });
  const win = h("div", { class: "ov-window", "data-role": "overview-window", "aria-hidden": "true" });
  const head = h("span", { class: "ov-head", "aria-hidden": "true" });
  const map = h(
    "div",
    {
      class: "ov-map",
      tabindex: "0",
      role: "scrollbar",
      "aria-orientation": "horizontal",
      "aria-label": t("arrange.overview.mapAria"),
      "data-role": "overview",
    },
    art,
    win,
    head,
  );
  const root = h("div", { class: "ov", "data-role": "overview-row" }, label, map);
  host.prepend(root);

  const setCollapsed = (on: boolean) => {
    root.classList.toggle("collapsed", on);
    toggle.setAttribute("aria-expanded", String(!on));
    toggle.textContent = on ? "▾" : "▴";
    try {
      localStorage.setItem(STORE_KEY, on ? "1" : "0");
    } catch {
      /* storage unavailable: the choice just doesn't persist */
    }
  };
  setCollapsed(readCollapsed());
  toggle.addEventListener("click", () => setCollapsed(!root.classList.contains("collapsed")));

  // ---- the clip art: positions are unitless beats over --tb (total beats), so a wider timeline needs no rebuild.
  // Row heights are what the arrangement really shows: a track's row plus the automation lanes open under it, read from
  // the arrangement's own DOM (it is rebuilt when lanes open or close, which the observers below pick up).
  const groupHeights = (ids: string[]): Array<{ row: number; group: number }> =>
    ids.map((id) => {
      const rowEl = scroll.querySelector<HTMLElement>(`[data-track-row="${CSS.escape(id)}"]`);
      if (!rowEl) {
        const fallback = trackHeight(app.project, id);
        return { row: fallback, group: fallback };
      }
      let group = rowEl.offsetHeight;
      for (
        let n = rowEl.nextElementSibling;
        n && (n.classList.contains("auto-row") || n.classList.contains("auto-pick-row"));
        n = n.nextElementSibling
      )
        group += (n as HTMLElement).offsetHeight;
      return { row: rowEl.offsetHeight, group };
    });
  const drawArt = () => {
    const project = app.project;
    const tracks = orderedLaneTracks(project);
    const heights = groupHeights(tracks.map((t) => t.id));
    const sum = heights.reduce((a, b) => a + b.group, 0) || 1;
    const frag = document.createDocumentFragment();
    let y = 0;
    tracks.forEach((t, i) => {
      const color = trackColor(project, t.id);
      const { row, group } = heights[i]!;
      const top = y / sum;
      const hh = row / sum;
      y += group;
      for (const clip of project.tracks.find((x) => x.id === t.id)?.clips ?? []) {
        const { start, end } = clipSpanBeats(project, clip);
        if (end <= start) continue;
        const el = h("span", { class: "ov-clip" });
        el.style.setProperty("--s", String(start));
        el.style.setProperty("--l", String(end - start));
        el.style.top = `${top * 100 + hh * 8}%`;
        el.style.height = `${hh * 84}%`;
        el.style.background = color;
        frag.append(el);
      }
    });
    art.replaceChildren(frag);
    root.dataset.rows = heights.map((x) => x.group).join(",");
  };
  d.add(
    effect(() => {
      const project = app.project;
      orderedLaneTracks(project);
      project.tracks; // tracked: any clip edit
      project.tempoMap;
      project.extension(trackColorsExt).value;
      project.extension(trackHeightsExt).value;
      app.ui.automationOpen.value; // tracked: lanes open / close
      untracked(drawArt);
    }),
  );
  // the arrangement swaps its content when it rebuilds (after the effect above ran): redraw once the new rows exist or change size
  let artFrame = 0;
  const redrawSoon = () => {
    if (artFrame) return;
    artFrame = requestAnimationFrame(() => {
      artFrame = 0;
      drawArt();
    });
  };
  const resizeObs = new ResizeObserver(redrawSoon);
  const watchInner = () => {
    resizeObs.disconnect();
    const inner = scroll.firstElementChild;
    if (inner) resizeObs.observe(inner);
  };
  const mutObs = new MutationObserver(() => {
    watchInner();
    redrawSoon();
  });
  mutObs.observe(scroll, { childList: true });
  watchInner();
  d.add(() => {
    mutObs.disconnect();
    resizeObs.disconnect();
    cancelAnimationFrame(artFrame);
  });

  // ---- geometry: the timeline's pixels (scroll content minus the sticky header column)
  const ppb = () => app.ui.pxPerBeat.value;
  // timeline pixels start after the header column and the start gutter; the first GUTTER_W of scrolling only moves the gutter away
  const totalPx = () => Math.max(1, scroll.scrollWidth - ORIGIN_W);
  const laneLeft = () => Math.max(0, scroll.scrollLeft - GUTTER_W);
  const visiblePx = () => Math.max(0, scroll.scrollLeft + scroll.clientWidth - ORIGIN_W - laneLeft());
  const scrollForLane = (px: number) => (px <= 0 ? 0 : px + GUTTER_W);
  const maxScroll = () => Math.max(0, scroll.scrollWidth - scroll.clientWidth);

  let last = "";
  const sync = () => {
    const total = totalPx();
    const left = laneLeft();
    const key = `${total}|${left}|${visiblePx()}|${ppb()}`;
    if (key !== last) {
      last = key;
      root.style.setProperty("--tb", String(total / ppb()));
      win.style.left = `${(left / total) * 100}%`;
      win.style.width = `${Math.min(100, (visiblePx() / total) * 100)}%`;
      const sec = (px: number) => Math.round(app.project.tempoMap.beatToSeconds(px / ppb()) * 10) / 10;
      map.setAttribute("aria-valuemin", "0");
      map.setAttribute("aria-valuemax", String(sec(maxScroll())));
      map.setAttribute("aria-valuenow", String(sec(left)));
      map.setAttribute("aria-valuetext", t("arrange.overview.valueText", { a: sec(left), b: sec(left + visiblePx()) }));
    }
  };

  // the playhead is clock-driven (same source as the arrangement's playhead), so it is set every frame without easing
  let raf = 0;
  let lastHead = -1;
  const frame = () => {
    sync();
    const x = (Math.max(0, audibleBeat(app)) * ppb()) / totalPx();
    if (x !== lastHead) {
      lastHead = x;
      head.style.left = `${Math.min(1, x) * 100}%`;
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  d.add(() => cancelAnimationFrame(raf));
  scroll.addEventListener("scroll", sync, { passive: true });
  d.add(() => scroll.removeEventListener("scroll", sync));

  // ---- pointer: click centres, dragging the window keeps the grab offset
  let drag: { id: number; offset: number } | null = null;
  const scrollToMapX = (x: number) => {
    const w = map.clientWidth;
    if (!w) return;
    scroll.scrollLeft = scrollForLane((x / w) * totalPx());
    sync();
  };
  map.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || drag || !maxScroll()) return;
    e.preventDefault();
    map.focus({ preventScroll: true });
    const b = map.getBoundingClientRect();
    const v = win.getBoundingClientRect();
    const inside = e.clientX >= v.left && e.clientX <= v.right;
    const offset = inside ? e.clientX - v.left : v.width / 2;
    map.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, offset };
    scrollToMapX(e.clientX - b.left - offset);
  });
  map.addEventListener("pointermove", (e) => {
    if (drag?.id === e.pointerId) scrollToMapX(e.clientX - map.getBoundingClientRect().left - drag.offset);
  });
  const finish = (e: PointerEvent) => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    if (map.hasPointerCapture(e.pointerId)) map.releasePointerCapture(e.pointerId);
  };
  map.addEventListener("pointerup", finish);
  map.addEventListener("pointercancel", finish);
  map.addEventListener("lostpointercapture", finish);

  map.addEventListener("keydown", (e) => {
    const page = visiblePx();
    const step: Record<string, number> = { ArrowLeft: -page / 10, ArrowRight: page / 10, PageUp: -page, PageDown: page };
    if (e.key === "Home") scroll.scrollLeft = 0;
    else if (e.key === "End") scroll.scrollLeft = maxScroll();
    else if (Object.hasOwn(step, e.key)) scroll.scrollLeft += step[e.key]!;
    else return;
    e.preventDefault();
    e.stopPropagation(); // arrow keys are shell shortcuts elsewhere
    sync();
  });

  d.add(() => root.remove());
  return () => d.run();
}
