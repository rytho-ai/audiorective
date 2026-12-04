import { defineExtension } from "@audiorective/daw";
import type { Project } from "@audiorective/daw/project";

/** Track colours live in the song as an extension (the DAWproject model has no colour). */
export const trackColorsExt = defineExtension({
  id: "studio.trackColors",
  defaultValue: (): Record<string, string> => ({}),
});

/** Palette used for new tracks and as the demo's identity colours. */
export const PALETTE = {
  blue: "#2e6bff",
  green: "#1fb978",
  amber: "#ffb224",
  orange: "#ff5a36",
  pink: "#e64fb0",
  purple: "#9156f0",
  cyan: "#1ab5d8",
  red: "#f0495a",
  grey: "#8a8a96",
} as const;

export const FALLBACK_TRACK_COLOR = "#8a8a96";

/** Tracked read: the colour of a track (identity only, never state). */
export function trackColor(project: Project, trackId: string): string {
  return project.extension(trackColorsExt).value[trackId] ?? FALLBACK_TRACK_COLOR;
}

/** One undoable step when called inside project.edit, a plain song change otherwise. */
export function setTrackColor(project: Project, trackId: string, color: string): void {
  project.extension(trackColorsExt).update((m) => {
    m[trackId] = color;
  });
}

/** "#rrggbb" -> "rgba(r,g,b,a)" */
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
