import type { PCMData } from "@audiorective/core";
import { RenderControl, renderSnapshotFrames } from "./offline-render";
import type { WorkspaceWarning } from "./workspace-warning";
import { measureLoudness } from "@audiorective/analysis/loudness";
import type { AudioClipWarp } from "./clip-warp";
import { sessionWarp } from "./internal/session-warp";
import { renderSnapshot, type AudioClip, type Project, type ProjectClip } from "./model";
import type { ProjectVersion } from "./project-edits";
import type { Workspace } from "./runtime";
import { sessionFor } from "./session";
import { sessionWindow } from "./session-state";

export type RenderSessionOptions = Readonly<{
  /** Project scene IDs in play order; a scene may repeat (`[b, b, b, b]`, `[a, a, b, c]`). At least one. */
  scenes: readonly string[];
  /** The version to hear. Another current version returns `conflict` without rendering. Omit to render whatever is current. */
  expectedVersion?: ProjectVersion;
  /** Seconds rendered after the last scene so reverbs and delays ring out. Default: 2. */
  tailSeconds?: number;
  /** Cancels the offline render with AbortError; omitted to render until completion. */
  signal?: AbortSignal;
}>;

export type RenderSessionResult = Readonly<
  | {
      /** Outcome tag; rendered carries audio and conflict carries the current version without rendering. */
      status: "rendered";
      /** Project version captured for rendering, or the current version when a conflict prevents rendering. */
      version: ProjectVersion;
      /** Stereo PCM from beat 0 (the first scene's start) to the end of the last scene plus the tail. */
      audio: PCMData;
      /** Rendered duration in seconds including the tail, rounded to sample frames. */
      durationSeconds: number;
      /** Seconds from the start of audio where each requested scene begins, in play order. */
      starts: readonly number[];
      /** Sample peak in dBFS; null for digital silence. */
      peakDbFS: number | null;
      /** BS.1770 gated integrated loudness in LUFS; null below 0.4 seconds or for silence. */
      loudnessLUFS: number | null;
      /** One sentence per custom insert that passed dry in the render (no definition in the Workspace, a failing `create` or load, a lane it cannot follow); empty when every insert played. */
      warnings: readonly string[];
      /** The same warnings as `warnings`, in the same order and count, each with a stable `code` and a `severity` (see `WORKSPACE_WARNING_CODES`). */
      warningEntries: readonly WorkspaceWarning[];
    }
  | {
      /** Outcome tag; rendered carries audio and conflict carries the current version without rendering. */
      status: "conflict";
      /** Project version captured for rendering, or the current version when a conflict prevents rendering. */
      version: ProjectVersion;
      /** Human-readable explanation of the version conflict; no audio was rendered. */
      reason: string;
    }
>;

const EPS = 1e-9;
/** Seconds or beats: a recording is cut to whole frames, so its passes can miss the end of a scene by parts of one. What is left then is not another pass. */
const SLIVER = 1e-3;

/**
 * Render scenes of the Session grid, back to back, offline through the full mix (volume, pan, mute, solo, sends, effects, devices, instruments, master)
 * and measure the result. The Arrangement is not heard, and neither playback nor the song is touched: the render runs on a copy, so no second Project or Workspace is needed. `audio` is stereo PCM from the first scene's start, and `starts` holds the second where each entry of `scenes` begins.
 *
 * Scenes follow the rule of the live `playChain`: each starts where the previous one ends and lasts as long as its longest slot clip (a bar when no slot has a clip),
 * so they sit on bar lines when the clips are whole bars. A clip shorter than the scene repeats until the scene ends, as a launched Session clip loops; an empty slot is silent for that scene.
 * Track volume automation plays against the song's time from 0, as it does under a live chain; the Arrangement's clips are not heard.
 */
export async function renderSession(workspace: Workspace, options: RenderSessionOptions): Promise<RenderSessionResult> {
  const { scenes, expectedVersion, signal } = options;
  const tailSeconds = options.tailSeconds ?? 2;
  if (!Array.isArray(scenes) || scenes.length === 0 || scenes.some((id) => typeof id !== "string"))
    throw new RangeError("renderSession needs scenes: a non-empty list of scene IDs.");
  if (!Number.isFinite(tailSeconds) || tailSeconds < 0) throw new RangeError("renderSession tailSeconds must be finite and non-negative.");
  const control = new RenderControl("renderSession", signal);
  const { checkAbort } = control;
  let snapshot: Project | undefined;
  try {
    checkAbort();
    const live = await workspace.renderCheckpoint();
    checkAbort();
    const version = live.cells.version.value;
    if (expectedVersion !== undefined && version !== expectedVersion)
      return { status: "conflict", version, reason: "The project changed since this version was read." };
    const known = new Set(sessionFor(live).scenes.map((scene) => scene.id));
    const unknown = scenes.find((id) => !known.has(id));
    if (unknown !== undefined) throw new RangeError(`renderSession has no scene with id "${unknown}".`);

    snapshot = renderSnapshot(live);
    for (const track of snapshot.tracks) for (const clip of [...track.clips]) snapshot.removeClip(clip.id);
    // The Arrangement is not heard here, and a generator plays the Arrangement's beats.
    for (const track of snapshot.tracks) if (track.generator) snapshot.setTrackGenerator(track.id, null);
    const grid = sessionFor(snapshot);
    const tempo = snapshot.tempoMap;
    const sampleRate = workspace.context.sampleRate;

    let cursor = 0;
    const starts: number[] = [];
    for (const sceneId of scenes) {
      const startSeconds = tempo.beatToSeconds(cursor);
      starts.push(startSeconds);
      const slots = snapshot.tracks.flatMap((track) => {
        const clip = grid.clipAt({ trackId: track.id, sceneId });
        return clip && clip.duration > 0 ? [{ slot: { trackId: track.id, sceneId }, clip }] : [];
      });
      // One pass of a slot clip in beats: a MIDI loop ends its pass at the loop end; audio lasts its duration at this point of the tempo map.
      const passBeats = (clip: ProjectClip) =>
        clip.kind === "midi" ? sessionWindow(clip).length : tempo.secondsToBeat(startSeconds + clip.duration) - cursor;
      const end = cursor + grid.sceneBeats(sceneId, { atBeat: cursor });
      const endSeconds = tempo.beatToSeconds(end);
      for (const { slot, clip } of slots) {
        if (clip.kind === "midi") {
          const pass = passBeats(clip);
          for (let at = cursor; at < end - SLIVER; at += pass) {
            let copy = grid.copyToArrangement(slot, { atBeat: at });
            if (clip.loop) {
              // The Session plays the loop alone, so the copy is the loop's stretch of content without the lead-in.
              const { from, length } = sessionWindow(clip);
              snapshot.setClipLoop(copy.id, null);
              copy = snapshot.setClipSourceRange(copy.id, { start: from, end: from + length });
            }
            const stop = Math.min(at + pass, end);
            if (Math.abs(copy.time + copy.duration - stop) > EPS) snapshot.resizeClip(copy.id, { end: stop });
          }
        } else if (clip.warp) {
          // A warped clip plays one pass of its duration in beats, at the steady speed the Session plays (`sessionWarp`), whatever its markers and loop say.
          for (let at = cursor; at < end - SLIVER; at += clip.duration) {
            const copy = grid.copyToArrangement(slot, { atBeat: at }) as AudioClip & { warp: AudioClipWarp };
            const { mode, from, to } = sessionWarp(copy);
            if (copy.loop) snapshot.setClipLoop(copy.id, null);
            snapshot.setClipWarp(copy.id, {
              mode,
              markers: [
                { source: from, beat: at },
                { source: to, beat: at + clip.duration },
              ],
            });
            if (at + clip.duration > end + EPS) snapshot.resizeClip(copy.id, { end });
          }
        } else {
          for (let at = startSeconds; at < endSeconds - SLIVER; at += clip.duration) {
            const copy = grid.copyToArrangement(slot, { atSeconds: at });
            const stop = Math.min(at + clip.duration, endSeconds);
            if (copy.time + copy.duration > stop + EPS) snapshot.resizeClip(copy.id, { end: stop });
          }
        }
      }
      cursor = end;
    }

    const totalSeconds = tempo.beatToSeconds(cursor) + tailSeconds;
    const frames = Math.max(1, Math.round(totalSeconds * sampleRate));
    const { channels, warnings, warningEntries } = await renderSnapshotFrames(workspace, snapshot, control, 0, frames);
    const audio = { sampleRate, channels };
    const loudness = measureLoudness(audio);
    return {
      status: "rendered",
      version,
      audio,
      durationSeconds: frames / sampleRate,
      starts,
      peakDbFS: loudness.samplePeakDbFS,
      loudnessLUFS: loudness.integratedLUFS,
      warnings,
      warningEntries,
    };
  } finally {
    control.dispose();
    snapshot?.dispose();
  }
}
