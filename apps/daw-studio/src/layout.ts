import type { ProjectClip, Project } from "@audiorective/daw/project";
import { t } from "./i18n";
import { inBeats } from "./clip-units";

/** Fixed arrangement geometry shared by the arrange, session and editor views. */
export const HEADER_W = 170;
/** Empty space between the header column and beat 0, so a clip or the playhead at 0 is not flush against the headers (--gutter-w in arrange.css). */
export const GUTTER_W = 12;
/** Where beat 0 sits inside the arrangement scroller. */
export const ORIGIN_W = HEADER_W + GUTTER_W;
export const ROW_H = 52;
export const RULER_H = 22;
export const SECTION_H = 22;
export const TRANSPORT_H = 52;
export const DOCK_H = 300;

/** Snap choices in beats (4/4): 1 bar, 1/2, 1/4, 1/8, 1/16, off. */
export const SNAP_STEPS: ReadonlyArray<{ beats: number; label: string }> = [
  {
    beats: 4,
    get label() {
      return t("layout.snap.bar");
    },
  },
  { beats: 2, label: "1/2" },
  { beats: 1, label: "1/4" },
  { beats: 0.5, label: "1/8" },
  { beats: 0.25, label: "1/16" },
  {
    beats: 0,
    get label() {
      return t("layout.snap.off");
    },
  },
];

export const beatToPx = (beat: number, pxPerBeat: number) => beat * pxPerBeat;
export const pxToBeat = (px: number, pxPerBeat: number) => px / pxPerBeat;

/** Round a beat to the snap grid (snap 0 = unchanged). */
export function snapBeat(beat: number, snap: number): number {
  return snap > 0 ? Math.round(beat / snap) * snap : beat;
}

/** A clip's span on the beat axis, whatever its native unit (audio = seconds, MIDI and warped audio = beats). */
export function clipSpanBeats(project: Project, clip: ProjectClip): { start: number; end: number } {
  if (inBeats(clip)) return { start: clip.time, end: clip.time + clip.duration };
  const map = project.tempoMap;
  return { start: map.secondsToBeat(clip.time), end: map.secondsToBeat(clip.time + clip.duration) };
}

/** Beat axis <-> project seconds (tempo map aware). */
export const beatToSeconds = (project: Project, beat: number) => project.tempoMap.beatToSeconds(beat);
export const secondsToBeat = (project: Project, seconds: number) => project.tempoMap.secondsToBeat(seconds);

/** Beat at the start of a 1-based bar. */
export const barStartBeat = (project: Project, bar: number) => project.meterMap.barToBeat(bar);

/** Empty room kept after the song's last clip: 16 bars (4/4). */
export const TAIL_BEATS = 64;

/**
 * Timeline length in beats: the song end plus 16 bars of room (never under 32 bars), and at least the visible
 * width (`viewportBeats`), so the ruler, grid and lanes always run to the window's right edge. Rounded up to a bar of 4 beats.
 */
export function arrangementBeats(project: Project, durationSeconds: number, viewportBeats = 0): number {
  const content = project.tempoMap.secondsToBeat(durationSeconds);
  const songEnd = Math.ceil((content + TAIL_BEATS) / 4) * 4;
  return Math.max(128, songEnd, Math.ceil(viewportBeats / 4) * 4) + 8;
}
