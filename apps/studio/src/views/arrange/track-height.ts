import { defineExtension } from "@audiorective/daw";
import type { Project } from "@audiorective/daw/project";
import { settings } from "../../settings";

/** Per-track row height in px. App data in the song (saved, undoable inside project.edit); absent = the default row. */
export const trackHeightsExt = defineExtension({
  id: "studio.trackHeights",
  defaultValue: (): Record<string, number> => ({}),
});

export const MIN_ROW_H = 36;
export const MAX_ROW_H = 320;

export const clampRowH = (px: number) => Math.round(Math.min(MAX_ROW_H, Math.max(MIN_ROW_H, px)));

/** The row height of a track nobody resized: 設定 > 編輯 > 預設音軌高度 (tracked read). */
export const defaultRowH = (): number => clampRowH(settings.defaultRowHeight.value);

/** Tracked read. */
export function trackHeight(project: Project, trackId: string): number {
  return project.extension(trackHeightsExt).value[trackId] ?? defaultRowH();
}

/** Set (or, with null, reset) a height; call inside project.edit for one undo step. */
export function setTrackHeight(project: Project, trackId: string, px: number | null): void {
  project.extension(trackHeightsExt).update((m) => {
    if (px === null || px === defaultRowH()) delete m[trackId];
    else m[trackId] = clampRowH(px);
  });
}
