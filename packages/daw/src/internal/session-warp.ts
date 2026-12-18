import { warpBeatToSource, type AudioClipWarp } from "../clip-warp";
import type { AudioClip } from "../model";

/** What the Session plays of a warped slot clip: one steady speed across its window. */
export type SessionWarp = Readonly<{
  /** How the clip follows the tempo: the clip's own warp mode. */
  mode: AudioClipWarp["mode"];
  /** The tempo the recording has at that speed, in beats per minute: the clip's beats over the recording seconds they cover. */
  bpm: number;
  /** The recording second the clip's window starts at. */
  from: number;
  /** The recording second the clip's window ends at. */
  to: number;
}>;

/**
 * The Session plays a warped clip as a launcher buffer clip at one steady speed: the clip's overall source seconds per beat from its start to its end.
 * The markers' own shape (a drummer who speeds up) and the clip's loop are not played there; the Arrangement keeps them.
 */
export function sessionWarp(clip: AudioClip & { warp: AudioClipWarp }): SessionWarp {
  const [start, end] = [clip.time, clip.time + clip.duration];
  const [from, to] = [warpBeatToSource(clip.warp, start), warpBeatToSource(clip.warp, end)];
  return Object.freeze({ mode: clip.warp.mode, bpm: (60 * (end - start)) / (to - from), from, to });
}
