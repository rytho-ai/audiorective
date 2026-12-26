import { sessionFor, type Project } from "@audiorective/daw/project";
import { t } from "../../i18n";

/** Beats or seconds: a recording ends on a whole frame, so its passes can miss the end of a scene by parts of one. What is left then is not another pass. */
const SLIVER = 1e-3;

/**
 * Lay `sceneIds` on the timeline back to back from `startBeat`, as the Session plays them; returns the beat where the last scene ends.
 * This is the "Capture a clip-grid performance into the arrangement" recipe of the DAW docs, one Undo step.
 */
export function captureScenes(
  project: Project,
  sceneIds: readonly string[],
  startBeat = 0,
  label = t("session.capture.undo"),
  author?: string,
): number {
  const session = sessionFor(project);
  const tempo = project.tempoMap;
  let cursor = startBeat;
  project.edit(
    label,
    () => {
      for (const sceneId of sceneIds) {
        // Audio that is a part of a frame too long must not push the next scene off its bar line.
        const last = cursor + session.sceneBeats(sceneId, { atBeat: cursor });
        const line = project.meterMap.ceilToBar(Math.max(0, last - SLIVER));
        const end = Math.abs(line - last) < SLIVER ? line : last;
        for (const track of project.tracks) {
          const slot = { trackId: track.id, sceneId };
          const clip = session.clipAt(slot);
          if (!clip || !(clip.duration > 0)) continue;
          if (clip.kind === "midi") {
            const loop = clip.loop;
            const pass = loop ? Math.min(loop.endBeat - loop.startBeat, clip.duration) : clip.duration;
            for (let at = cursor; at < end - SLIVER; at += pass) {
              let copy = session.copyToArrangement(slot, { atBeat: at });
              if (loop) {
                project.setClipLoop(copy.id, null);
                copy = project.setClipSourceRange(copy.id, { start: loop.startBeat, end: loop.startBeat + pass });
              }
              if (at + pass > end + 1e-9) project.resizeClip(copy.id, { end });
            }
          } else {
            // a warped clip's place and length are beats; any other recording's are seconds
            const [from, to] = clip.warp ? [cursor, end] : [tempo.beatToSeconds(cursor), tempo.beatToSeconds(end)];
            for (let at = from; at < to - SLIVER; at += clip.duration) {
              const copy = session.copyToArrangement(slot, clip.warp ? { atBeat: at } : { atSeconds: at });
              if (at + clip.duration > to + SLIVER) project.resizeClip(copy.id, { end: to });
            }
          }
        }
        cursor = end;
      }
    },
    author ? { author } : undefined,
  );
  return cursor;
}
