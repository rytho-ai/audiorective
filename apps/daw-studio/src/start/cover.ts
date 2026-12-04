/** Start-screen covers: a mini arrangement map drawn from the song's own clips (never a picture). */
import type { Project } from "@audiorective/daw/project";
import { trackColor } from "../colors";
import { h } from "../dom";
import { t } from "../i18n";
import type { CoverSummary } from "../io/storage";

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The compact summary stored with a project's list entry: track colours, clip start/length, total length and sections. */
export function coverOf(project: Project): CoverSummary {
  const tm = project.tempoMap;
  const tracks: CoverSummary["tracks"] = [];
  let len = 0;
  for (const track of project.tracks) {
    if (track.kind === "bus") continue;
    const clips: Array<[number, number]> = [];
    for (const clip of track.clips) {
      const start = clip.kind === "midi" ? tm.beatToSeconds(clip.time) : clip.time;
      const end = clip.kind === "midi" ? tm.beatToSeconds(clip.time + clip.duration) : clip.time + clip.duration;
      clips.push([r3(start), r3(Math.max(0, end - start))]);
      len = Math.max(len, end);
    }
    tracks.push({ c: trackColor(project, track.id), clips });
  }
  const cover: CoverSummary = { len: r3(len), bar: r3(tm.beatToSeconds(project.meterMap.barToBeat(2)) - tm.beatToSeconds(0)), tracks };
  const markers = [...project.markers].sort((a, b) => a.time - b.time);
  if (markers.length && len > 0) cover.sections = markers.filter((m) => m.time < len).map((m) => [r3(m.time), m.name]);
  return cover;
}

/** A cover element. `summary === undefined` is an entry saved before covers existed (honest placeholder); a null track list is an empty project. */
export function coverEl(summary: CoverSummary | null | undefined, opts: { plus?: boolean; playhead?: boolean } = {}): HTMLElement {
  if (summary === undefined || summary === null) {
    return h(
      "div",
      { class: "cover empty pending", "data-role": "cover", "data-cover": "pending", role: "img", "aria-label": t("start.cover.pending") },
      h("span", {}, t("start.cover.pending")),
    );
  }
  const n = summary.tracks.length;
  if (!n) {
    return h(
      "div",
      { class: "cover empty", "data-role": "cover", "data-cover": "empty", role: "img", "aria-label": t("start.tracks", { n: 0 }) },
      opts.plus ? h("span", { class: "plus", "aria-hidden": "true" }, "+") : null,
      h("span", { class: "mono" }, t("start.tracks", { n: 0 })),
    );
  }
  const len = summary.len > 0 ? summary.len : 1;
  const pc = (x: number) => `${((x / len) * 100).toFixed(3)}%`;
  const hasSections = !!summary.sections?.length;
  const bars = summary.bar > 0 ? len / summary.bar : 0;
  const el = h("div", {
    class: `cover${hasSections ? " hs" : ""}${summary.len <= 0 ? " lanes" : ""}${bars > 0 && bars <= 64 ? "" : " nogrid"}`,
    "data-role": "cover",
    "data-cover": "map",
    "data-tracks": String(n),
    role: "img",
    "aria-label": t("start.cover.label", { n }),
  });
  el.style.setProperty("--n", String(n));
  el.style.setProperty("--bars", String(bars));
  if (hasSections) {
    const secs = summary.sections!;
    el.append(
      h(
        "div",
        { class: "secs" },
        ...secs.map(([s, name], i) => h("span", { style: { left: pc(s), width: pc((secs[i + 1]?.[0] ?? len) - s) } }, name)),
      ),
    );
  }
  const rows = h("div", { class: "rows" });
  for (const track of summary.tracks) {
    const row = h("div", { class: "row" });
    row.style.setProperty("--c", track.c);
    for (const [s, l] of track.clips) row.append(h("i", { style: { left: pc(s), width: `max(2px, calc(${pc(l)} - 1px))`, background: track.c } }));
    rows.append(row);
  }
  el.append(rows);
  if (opts.playhead) el.append(h("b", { class: "ph", "data-role": "playhead" }));
  return el;
}
