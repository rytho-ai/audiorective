import { sessionFor, type Project } from "@audiorective/daw/project";
import { t } from "../../i18n";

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
        const end = cursor + session.sceneBeats(sceneId, { atBeat: cursor });
        const startSeconds = tempo.beatToSeconds(cursor);
        const endSeconds = tempo.beatToSeconds(end);
        for (const track of project.tracks) {
          const slot = { trackId: track.id, sceneId };
          const clip = session.clipAt(slot);
          if (!clip || !(clip.duration > 0)) continue;
          if (clip.kind === "midi") {
            const loop = clip.loop;
            const pass = loop ? Math.min(loop.endBeat - loop.startBeat, clip.duration) : clip.duration;
            for (let at = cursor; at < end - 1e-9; at += pass) {
              let copy = session.copyToArrangement(slot, { atBeat: at });
              if (loop) {
                project.setClipLoop(copy.id, null);
                copy = project.setClipSourceRange(copy.id, { start: loop.startBeat, end: loop.startBeat + pass });
              }
              if (at + pass > end + 1e-9) project.resizeClip(copy.id, { end });
            }
          } else {
            for (let at = startSeconds; at < endSeconds - 1e-9; at += clip.duration) {
              const copy = session.copyToArrangement(slot, { atSeconds: at });
              if (at + clip.duration > endSeconds + 1e-9) project.resizeClip(copy.id, { end: endSeconds });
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
