import { h } from "../../dom";
import type { ArrangeView } from "./arrange-ctx";
import { audibleBeat } from "../../audible-position";
import { ORIGIN_W } from "../../layout";

/** White playhead line; follows workspace.position every frame, pages the scroller when ui.follow. Returns dispose. */
export function renderPlayhead(host: HTMLElement, view: ArrangeView): () => void {
  const { app, pxPerBeat } = view;
  const line = h("div", { class: "arr-playhead", "data-role": "playhead" });
  const wrap = h("div", { class: "arr-playhead-wrap" }, line);
  host.append(wrap);
  // the ruler and the sections lane paint over the top of the line: they carry their own pieces of it (the ruler's ends in a triangle head)
  const stubs = [host.querySelector<HTMLElement>(".arr-ruler"), host.querySelector<HTMLElement>(".arr-sections")].flatMap((lane, i) =>
    lane
      ? [lane.appendChild(h("div", { class: `arr-playhead${i === 0 ? " in-ruler" : ""}`, "data-role": i === 0 ? "ruler-head" : "section-head" }))]
      : [],
  );
  let raf = 0;
  let lastX = -1;
  const frame = () => {
    const x = audibleBeat(app) * pxPerBeat;
    if (x !== lastX) {
      line.style.transform = `translateX(${x}px)`;
      for (const stub of stubs) stub.style.transform = `translateX(${x}px)`;
      lastX = x;
      if (app.ui.follow.value && app.ws.transport.state.value === "playing") {
        const s = view.scroll;
        const visibleW = s.clientWidth - ORIGIN_W;
        if (x < s.scrollLeft || x > s.scrollLeft + visibleW - 24) s.scrollLeft = Math.max(0, x - 40);
      }
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(raf);
    wrap.remove();
    for (const stub of stubs) stub.remove();
  };
}

export { disposer } from "../../dom";
