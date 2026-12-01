import { h } from "../../dom";
import type { ArrangeView } from "./arrange-ctx";

/** 段落 lane: one box per marker, running to the next marker (or the end). Returns dispose. */
export function renderSections(host: HTMLElement, view: ArrangeView): () => void {
  const { app, pxPerBeat, totalBeats } = view;
  const project = app.project;
  const lane = h("div", { class: "arr-sections", style: { width: "var(--lane-w)", height: "22px" } });
  const markers = project.markers; // tracked read (project seconds)
  markers.forEach((m, i) => {
    const start = project.tempoMap.secondsToBeat(m.time);
    const end = i + 1 < markers.length ? project.tempoMap.secondsToBeat(markers[i + 1]!.time) : totalBeats;
    lane.append(
      h(
        "div",
        {
          class: "arr-section",
          "data-marker": m.name,
          style: { left: `${start * pxPerBeat}px`, width: `${Math.max(2, (end - start) * pxPerBeat - 1)}px` },
        },
        m.name,
      ),
    );
  });
  host.append(lane);
  return () => lane.remove();
}
