// features/library/api.ts: what the rest of the app (the Console library pane, the Settings → Library tab) calls. The controller is created
// once in `install`; these functions are the whole outside surface, so nobody needs to know how the library is stored.
//
//   clearLibraryAndRestoreDemo()  Settings → Library: the round-start reset (decks must be paused; returns false and says why when not)
//   restoreDemoTracks()           bring back demo tracks the user deleted; returns how many
//   libraryStorage()              files + analyses stored, and the browser's usage / quota estimate
//   formatStorage(info)           "142 MB / 2.1 GB" text for a row
//   queueAnalysisOfAll()          queue every track that has no analysis yet; returns how many
import type { App } from "../../core/app";
import type { AnalysisState } from "../../engine/analysis";
import type { TrackKey } from "../../engine/key";
import { t } from "../../core/i18n";
import { h } from "../../ui/dom";
import { SHORT_IDS, trackTagList, type ShownTag } from "../../engine/tags";
import { gridOf, gridBpm, gridConfidence, scaleGrid, type BeatGrid, type GridConfidence } from "../../engine/grid";
import type { TrackEntry } from "../../state/tracks";
import type { LibraryController, StorageInfo } from "./controller";

let controller: LibraryController | null = null;
export function setLibraryController(c: LibraryController | null) {
  controller = c;
}
/** the controller; the library feature installs it before any view mounts */
export function lib(): LibraryController {
  if (!controller) throw new Error("the library feature is not installed");
  return controller;
}
export const clearLibraryAndRestoreDemo = () => lib().resetToDemo();
export const restoreDemoTracks = () => lib().restoreDemos();
export const libraryStorage = () => lib().storage();
export const queueAnalysisOfAll = () => lib().analyseAll();

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) ((v /= 1024), i++);
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`;
}
export function formatStorage(s: StorageInfo): string {
  return s.quota ? `${formatBytes(s.bytes)} / ${formatBytes(s.quota)}` : formatBytes(s.bytes);
}

// ---------- what a row shows about a track

export interface TrackInfo {
  /** BPM of the grid with the saved ×2 / ÷2 applied; null until analysed */
  bpm: number | null;
  conf: GridConfidence | null;
  grid: BeatGrid | null;
  /** the S-KEY key of the track; null until analysed */
  key: TrackKey | null;
  /** the sound tags that count (best first, generic and faint ones left out); empty until analysed, with tag analysis off, or when the tag model could not run */
  tags: ShownTag[];
}
const fitted = new WeakMap<object, BeatGrid | null>();
/** BPM, grid confidence and key of a track the analyser has seen (the cache), with the track's saved ×2 / ÷2 applied */
export function trackInfo(app: App, e: TrackEntry): TrackInfo {
  const hit = app.beats.cache.get(e.id, app.beats.variant);
  if (!hit) return { bpm: null, conf: null, grid: null, key: null, tags: [] };
  let base = fitted.get(hit.raw as object);
  if (base === undefined) {
    base = gridOf(hit.raw);
    fitted.set(hit.raw as object, base);
  }
  if (!base) return { bpm: null, conf: null, grid: null, key: hit?.key ?? null, tags: trackTagList(hit.tags) };
  const scale = e.fix?.scale ?? 1;
  const g = scale === 1 ? base : scaleGrid(base, scale);
  return { bpm: gridBpm(g), conf: gridConfidence(base), grid: g, key: hit.key ?? null, tags: trackTagList(hit.tags) };
}

/** the one-line analysis status of a row, as data (the view translates it) */
export type RowStatus =
  | { kind: "analyzing"; pct: number }
  | { kind: "queued" }
  | { kind: "failed"; message: string }
  | { kind: "ready" }
  | { kind: "none" };
export function rowStatus(app: App, e: TrackEntry): RowStatus {
  const s: AnalysisState = lib().statusOf(e);
  if (s.kind === "running") return { kind: "analyzing", pct: Math.round(s.fraction * 100) };
  if (s.kind === "queued") return { kind: "queued" };
  if (s.kind === "failed") return { kind: "failed", message: s.message };
  return lib().analysed(e) ? { kind: "ready" } : { kind: "none" };
}

/** the name a tag is shown under: its short name in the active language, or the AudioSet label when it has none */
export const tagName = (tag: ShownTag): string => (SHORT_IDS.includes(tag.id) ? t(`tag.${tag.id}`) : tag.label);

/** the chip a track row shows for one tag: its name, and the score in the tooltip */
export const tagChip = (tag: ShownTag): HTMLElement =>
  h(
    "span",
    { class: "lb-tag", "data-tag": tag.id, title: t("lib.tags.tip", { name: tagName(tag), pct: Math.round(tag.score * 100) }) },
    tagName(tag),
  );
