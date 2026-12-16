/**
 * Putting a warp on an audio clip: the markers of a detected beat grid placed on the song's bars, and the one edit that sets markers and keeps the
 * audio where they say. Pure of the DOM, so the smoke and the tab share it.
 */
import {
  audioClipTimeMap,
  shiftClipWarp,
  warpFromBeats,
  warpSourceToBeat,
  type AudioClip,
  type AudioClipWarp,
  type Project,
  type WarpFromBeatsRefusal,
  type WarpFromBeatsResult,
} from "@audiorective/daw/project";
import { windowSeconds } from "../../clip-units";
import type { BeatGrid } from "./beat-grid";

/** The recording a clip plays from: the original of an offline-stretched clip, else the clip's own window. */
const sourceOf = (clip: AudioClip) => clip.stretch?.source ?? clip;

/** Where, in project beats, the clip plays second `source` of its recording now. */
export function beatOfSource(project: Project, clip: AudioClip, source: number): number {
  if (clip.warp) return warpSourceToBeat(clip.warp, source);
  const origin = sourceOf(clip).sourceOffset;
  return project.tempoMap.secondsToBeat(project.clipTimeSeconds(clip) + audioClipTimeMap(clip).sourceToOutput(source - origin));
}

export type AutoWarp = Readonly<{ warp: AudioClipWarp; startBeat: number; found: WarpFromBeatsResult }>;

/**
 * The warp that puts a clip's beat grid on the song: the markers from `warpFromBeats` (the tempo of the song where the clip sits), moved so the first
 * downbeat (the first beat when the grid has no bars) lands on the nearest bar line of the song, or beat line. `startBeat` is where the clip then starts.
 * `{ refused }` for a grid too weak to trust.
 */
export function planAutoWarp(
  project: Project,
  clip: AudioClip,
  grid: BeatGrid,
  mode: AudioClipWarp["mode"] = "stretch",
): AutoWarp | WarpFromBeatsRefusal {
  const where = beatOfSource(project, clip, grid.downbeats[0] ?? grid.beats[0] ?? 0);
  const tempo = project.tempoMap.bpmAtBeat(Math.max(0, beatOfSource(project, clip, sourceOf(clip).sourceOffset)));
  const found = warpFromBeats(grid.beats, {
    projectTempo: tempo,
    duration: windowSeconds(sourceOf(clip) as AudioClip),
    // markers at both ends of the clip's window: playback is the same, and a saved .dawproject keeps a warp only when its markers cover the clip
    range: [sourceOf(clip).sourceOffset, sourceOf(clip).sourceOffset + windowSeconds(sourceOf(clip) as AudioClip)],
    downbeats: grid.downbeats,
    mode,
  });
  if ("refused" in found) return found;
  const meter = project.meterMap;
  const bars = grid.downbeats.length > 0;
  const lineAt = (beat: number): number => {
    if (!bars) return Math.round(beat);
    const at = meter.beatToBar(beat);
    const next = meter.barToBeat(at.bar + 1);
    return at.beatInBar < (next - at.barStart) / 2 ? at.barStart : next;
  };
  let line = lineAt(Math.max(0, where));
  const offset = sourceOf(clip).sourceOffset;
  let warp = shiftClipWarp(found.warp, line, 0);
  // the clip itself may not start before beat 0: move the grid on a bar (or a beat) at a time
  for (let guard = 0; warpSourceToBeat(warp, offset) < 0 && guard < 256; guard++) {
    line = bars ? meter.barToBeat(meter.beatToBar(line).bar + 1) : line + 1;
    warp = shiftClipWarp(found.warp, line, 0);
  }
  return { warp, startBeat: warpSourceToBeat(warp, offset), found };
}

/**
 * Set a clip's markers (absolute project beats) as part of the caller's edit, and put the clip where they say: `setClipWarp` keeps the clip's start,
 * so the clip is moved to the beat at which its window now starts and nothing else on the timeline moves.
 */
export function putWarp(project: Project, clip: AudioClip, trackId: string, warp: AudioClipWarp): void {
  const next = project.setClipWarp(clip.id, { mode: warp.mode, markers: warp.markers });
  const start = warpSourceToBeat(warp, sourceOf(clip).sourceOffset);
  if (Math.abs(next.time - start) > 1e-9) project.moveClip(clip.id, trackId, start);
}
