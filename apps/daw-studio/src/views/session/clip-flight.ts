import { h } from "../../dom";
import { animate, DUR, reduced, spawn } from "../../motion";
import type { App } from "../../app";
import { clipSpanBeats, HEADER_W, RULER_H, SECTION_H } from "../../layout";
import { orderedLaneTracks } from "../arrange/arrange-ctx";
import type { TimelineSpan } from "./from-timeline";

/** The part of a timeline clip that goes into one scene, where it was on screen. */
interface Leaving {
  trackId: string;
  scene: number;
  box: { x: number; y: number; w: number; h: number };
}

const MAX_FLIGHTS = 80;
/** The last clip leaves this much after the first (ms), so the eye can follow the rows. */
const SPREAD = 160;

/** Remember where the clips of the spans are on screen, before the view changes. Clips scrolled out of sight are left out. */
export function clipsLeaving(app: App, spans: readonly TimelineSpan[]): Leaving[] {
  const scroll = document.querySelector<HTMLElement>('[data-role="arrange-scroll"]');
  if (!scroll || reduced()) return [];
  const pxPerBeat = app.ui.pxPerBeat.value;
  const box = scroll.getBoundingClientRect();
  // the track headers and the ruler stay in place over what scrolls under them
  const frame = { left: box.left + HEADER_W, right: box.right, top: box.top + RULER_H + SECTION_H, bottom: box.bottom };
  const out: Leaving[] = [];
  for (const track of orderedLaneTracks(app.project)) {
    const row = scroll.querySelector<HTMLElement>(`.arr-lane[data-track-id="${track.id}"]:not(.auto-lane)`);
    if (!row) continue;
    const lane = row.getBoundingClientRect();
    for (const clip of track.clips) {
      const el = row.querySelector<HTMLElement>(`.arr-clip[data-clip-id="${clip.id}"]`);
      if (!el) continue;
      const own = el.getBoundingClientRect();
      const { start, end } = clipSpanBeats(app.project, clip);
      for (const [scene, span] of spans.entries()) {
        const left = Math.max(frame.left, lane.left + Math.max(start, span.startBeat) * pxPerBeat);
        const right = Math.min(frame.right, lane.left + Math.min(end, span.endBeat) * pxPerBeat);
        if (right - left < 2 || own.bottom < frame.top || own.top > frame.bottom) continue;
        out.push({
          trackId: track.id,
          scene,
          box: { x: left, y: own.top, w: right - left, h: own.height },
        });
      }
    }
  }
  return out.slice(0, MAX_FLIGHTS);
}

/** Fly the remembered clips into the slots of the new scenes: each slot grows out of the clip it came from; one no clip flies to grows in place. Call right after the Session view is mounted. */
export function clipsLanding(leaving: readonly Leaving[], sceneIds: readonly string[]): void {
  const session = document.querySelector<HTMLElement>(".session");
  if (!session || reduced()) return;
  session.querySelector(`.scene-head[data-scene="${sceneIds[0]}"]`)?.scrollIntoView({ block: "nearest" });
  // The view slides in while the clips fly: measured from the view itself, a slot is where it comes to rest.
  const now = session.getBoundingClientRect();
  const rest = session.parentElement!.getBoundingClientRect();
  const layer = h("div", { class: "clip-flight", "aria-hidden": "true" });
  const flown = new Map<Element, number>();
  leaving.forEach(({ trackId, scene, box }, i) => {
    const slot = session.querySelector<HTMLElement>(`.slot[data-track="${trackId}"][data-scene="${sceneIds[scene]}"]`);
    if (!slot) return;
    const at = slot.getBoundingClientRect();
    const [x, y] = [at.left - now.left + rest.left, at.top - now.top + rest.top];
    const delay = leaving.length > 1 ? (SPREAD * i) / (leaving.length - 1) : 0;
    const ghost = slot.cloneNode(true) as HTMLElement;
    for (const name of Object.keys(ghost.dataset)) delete ghost.dataset[name];
    Object.assign(ghost.style, { left: `${x}px`, top: `${y}px`, width: `${at.width}px`, height: `${at.height}px` });
    layer.append(ghost);
    const from = `translate(${box.x - x}px, ${box.y - y}px) scale(${box.w / at.width}, ${box.h / at.height})`;
    animate(ghost, [{ transform: from }, { transform: "none" }], DUR.flight, { delay, fill: "both" });
    animate(ghost, [{ opacity: 1 }, { opacity: 0 }], DUR.pop, { delay: delay + DUR.flight, fill: "forwards" });
    flown.set(slot, Math.max(flown.get(slot) ?? 0, delay + DUR.flight));
  });
  document.body.append(layer);
  setTimeout(() => layer.remove(), SPREAD + DUR.flight + DUR.pop);
  for (const id of sceneIds)
    for (const el of Array.from(session.querySelectorAll(`.slot[data-clip][data-scene="${id}"]`))) {
      const delay = flown.get(el);
      if (delay === undefined) spawn(el, DUR.flight);
      else animate(el, [{ opacity: 0 }, { opacity: 1 }], DUR.pop, { delay });
    }
}
