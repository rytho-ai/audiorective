import type { App } from "../../app";
import type { Project, ProjectTrack } from "@audiorective/daw/project";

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

/** Lane tracks in display order: the order of `project.tracks` without the buses. Tracked read. */
export function orderedLaneTracks(project: Project): ProjectTrack[] {
  return laneTracks(project.tracks);
}

/**
 * Put a lane track at `laneIndex` among the lane tracks (0 is the first lane, counted with the track itself left out), keeping the buses where they are:
 * `project.moveTrack` takes a place in the whole track list, so the lane is put right after the lane that now precedes it (or before the one that follows it).
 * Call inside `project.edit`.
 */
export function moveLaneTrack(project: Project, trackId: string, laneIndex: number): void {
  const rest = project.tracks.filter((track) => track.id !== trackId);
  const lanes = rest.filter((track) => track.kind !== "bus");
  const before = lanes[laneIndex - 1];
  const after = lanes[laneIndex];
  const at = before ? rest.indexOf(before) + 1 : after ? rest.indexOf(after) : rest.length;
  project.moveTrack(trackId, at);
}
