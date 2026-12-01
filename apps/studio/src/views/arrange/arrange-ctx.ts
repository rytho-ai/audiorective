import type { App } from "../../app";
import type { Project, ProjectTrack } from "@audiorective/daw/project";
import { trackOrderExt } from "./track-order";

/** UI state that must survive a rebuild of the arrangement (zoom, edits and so on rebuild the DOM). */
export interface ArrangeShared {
  /** trackId -> keys of the extra automation lanes the person added with the picker. */
  extraLanes: Map<string, Set<string>>;
  /** Re-run the structural build (used after UI-only state changes). */
  rebuild(): void;
}

/** Handed to every arrange sub-module so they share one geometry. Rebuilt when tracks or zoom change. */
export interface ArrangeView {
  app: App;
  /** Non-bus tracks in lane (display) order. */
  tracks: readonly ProjectTrack[];
  pxPerBeat: number;
  /** Arrangement length in beats. */
  totalBeats: number;
  totalPx: number;
  /** The scrolling element. */
  scroll: HTMLElement;
  shared: ArrangeShared;
  /** clipId -> element (filled by renderClips). */
  clipEls: Map<string, HTMLElement>;
  /** trackId -> lane element (filled by build). */
  laneEls: Map<string, HTMLElement>;
  /**
   * Make sure the timeline runs at least 16 bars past `beat` (grow only, no rebuild). Gestures call it while dragging
   * near the right edge; the next rebuild recomputes the length from the song.
   */
  extend(beat: number): void;
  /** Called by `extend` with the new length in beats (the ruler adds its bar numbers). */
  extenders: Array<(totalBeats: number) => void>;
}

/** Tracks shown as lanes (buses live in the mixer). */
export const laneTracks = (tracks: readonly ProjectTrack[]) => tracks.filter((t) => t.kind !== "bus");

/**
 * Lane tracks in display order. Project has no "move track" method, so the order lives in the
 * `studio.trackOrder` extension; tracks missing from it keep their Project order after the listed ones.
 * Tracked read (project.tracks + the extension).
 */
export function orderedLaneTracks(project: Project): ProjectTrack[] {
  const lanes = laneTracks(project.tracks);
  const order = project.extension(trackOrderExt).value;
  if (!order.length) return [...lanes];
  const rank = new Map(order.map((id, i) => [id, i]));
  const key = (t: ProjectTrack) => rank.get(t.id) ?? order.length + lanes.indexOf(t);
  return [...lanes].sort((a, b) => key(a) - key(b));
}
