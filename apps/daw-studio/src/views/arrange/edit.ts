import { selectionFor } from "@audiorective/daw/selection";
import type { Project, ProjectClip } from "@audiorective/daw/project";
import type { App } from "../../app";
import { clipSpanBeats } from "../../layout";
import { inBeats } from "../../clip-units";
import { confirmDialog } from "../../io/toast";
import { settings } from "../../settings";
import { t } from "../../i18n";

/** Project-time unit of a clip: audio clips use seconds, MIDI clips and warped audio beats. */
export const beatToClipTime = (project: Project, clip: ProjectClip, beat: number): number =>
  inBeats(clip) ? beat : project.tempoMap.beatToSeconds(beat);

export function findClip(project: Project, id: string): { clip: ProjectClip; trackId: string } | undefined {
  for (const t of project.tracks) {
    const clip = t.clips.find((c) => c.id === id);
    if (clip) return { clip, trackId: t.id };
  }
  return undefined;
}

const edit = (app: App, label: string, fn: () => void) => app.project.edit(label, fn, { author: app.author });

/** Selected clip ids, or `fallback` when none are selected. */
export function targetIds(app: App, fallback?: string): string[] {
  const ids = selectionFor(app.project).state.value.clipIds;
  if (fallback && !ids.includes(fallback)) return [fallback];
  return [...ids];
}

/**
 * Split clips at a beat. Each clip is cut only when the beat is strictly inside it.
 * Returns the ids of the clips that exist afterwards (left piece keeps the original id).
 * `onSplit` runs inside the same edit for each cut, with the clip as it was and its two pieces, before any view reads the result.
 */
export function splitAt(
  app: App,
  ids: string[],
  beat: number,
  onSplit?: (before: ProjectClip, pieces: readonly [ProjectClip, ProjectClip]) => void,
): string[] {
  const project = app.project;
  const out: string[] = [];
  edit(app, t("arrange.edit.split"), () => {
    for (const id of ids) {
      const found = findClip(project, id);
      if (!found) continue;
      const { start, end } = clipSpanBeats(project, found.clip);
      if (beat <= start + 1e-6 || beat >= end - 1e-6) {
        out.push(id);
        continue;
      }
      const local = beatToClipTime(project, found.clip, beat) - found.clip.time;
      const [l, r] = project.splitClip(id, local);
      out.push(l.id, r.id);
      onSplit?.(found.clip, [l, r]);
    }
  });
  return out;
}

/**
 * Overwrite a beat range on one track: every other clip there is trimmed, split or removed so nothing sounds under the range.
 * Call inside a `project.edit` so it joins that Undo step. Clips in `keep` are left alone.
 */
export function carve(project: Project, trackId: string, startBeat: number, endBeat: number, keep: readonly string[] = []): void {
  const EPS = 1e-6;
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) return;
  for (const clip of [...track.clips]) {
    if (keep.includes(clip.id)) continue;
    const { start, end } = clipSpanBeats(project, clip);
    if (end <= startBeat + EPS || start >= endBeat - EPS) continue;
    const toClip = (beat: number) => beatToClipTime(project, clip, beat) - clip.time; // offset from the clip's start in its own unit
    let rest: ProjectClip = clip;
    if (start < startBeat - EPS) {
      const [, right] = project.splitClip(rest.id, toClip(startBeat));
      rest = right; // the part from startBeat on
    }
    const restSpan = clipSpanBeats(project, rest);
    if (restSpan.end > endBeat + EPS) {
      const [left] = project.splitClip(rest.id, beatToClipTime(project, rest, endBeat) - rest.time);
      rest = left; // the covered part
    }
    project.removeClip(rest.id);
  }
}

/** Copy clips right after the selection's span (for one clip: right after the original). Returns new ids. */
export function duplicate(app: App, ids: string[], linked: boolean): string[] {
  const project = app.project;
  const found = ids.map((id) => findClip(project, id)).filter((f): f is NonNullable<typeof f> => !!f);
  if (!found.length) return [];
  const spans = found.map((f) => clipSpanBeats(project, f.clip));
  const shift = Math.max(...spans.map((s) => s.end)) - Math.min(...spans.map((s) => s.start));
  const made: string[] = [];
  edit(app, t(linked ? "arrange.edit.duplicateLinked" : "arrange.edit.duplicate"), () => {
    // the copy overwrites whatever it covers on its track (the selection itself stays)
    found.forEach((f, i) => carve(project, f.trackId, spans[i]!.start + shift, spans[i]!.end + shift, ids));
    found.forEach((f, i) => {
      const time = beatToClipTime(project, f.clip, spans[i]!.start + shift);
      const copy = project.duplicateClip(f.clip.id, time, { trackId: f.trackId, linked: linked && f.clip.kind === "midi" });
      made.push(copy.id);
    });
  });
  selectionFor(project).selectClips(made);
  return made;
}

export function remove(app: App, ids: string[]): void {
  if (!ids.length) return;
  edit(app, ids.length > 1 ? t("arrange.edit.deleteMany", { n: ids.length }) : t("arrange.edit.delete"), () => {
    for (const id of ids) app.project.removeClip(id);
  });
}

export function unlink(app: App, ids: string[]): void {
  const project = app.project;
  const linked = ids.filter((id) => project.linkedClips(id).length > 0);
  if (!linked.length) return;
  edit(app, t("arrange.edit.unlink"), () => {
    for (const id of linked) project.makeClipUnique(id);
  });
}

export function rename(app: App, id: string, name: string): void {
  edit(app, t("arrange.edit.rename"), () => app.project.setClipName(id, name));
}

/** Register the arrangement's edit commands (they replace earlier registrations with the same id). */
export function registerEditCommands(app: App): void {
  const c = app.commands;
  const sel = () => selectionFor(app.project);
  c.register(
    "edit.delete",
    () => t("arrange.edit.delete"),
    async () => {
      const ids = [...sel().state.value.clipIds];
      if (!ids.length) return;
      // 設定 > 編輯 > 刪除前確認
      if (
        settings.confirmDelete.value &&
        !(await confirmDialog({
          title: ids.length > 1 ? t("arrange.edit.confirmTitleMany", { n: ids.length }) : t("arrange.edit.confirmTitle"),
          body: t("arrange.edit.confirmBody"),
          okLabel: t("arrange.edit.confirmOk"),
          danger: true,
        }))
      )
        return;
      remove(app, ids);
    },
  );
  c.register(
    "edit.duplicate",
    () => t("arrange.edit.duplicate"),
    () => void duplicate(app, [...sel().state.value.clipIds], false),
  );
  c.register(
    "edit.duplicateLinked",
    () => t("arrange.edit.duplicateLinked"),
    () => void duplicate(app, [...sel().state.value.clipIds], true),
  );
  c.register(
    "edit.unlink",
    () => t("arrange.edit.unlink"),
    () => unlink(app, [...sel().state.value.clipIds]),
  );
  c.register(
    "edit.selectAll",
    () => t("arrange.cmd.selectAll"),
    () => {
      const ids = app.project.tracks.flatMap((t) => t.clips.map((cl) => cl.id));
      sel().selectClips(ids);
    },
  );
  c.register(
    "edit.split",
    () => t("arrange.cmd.splitAtPlayhead"),
    () => {
      const project = app.project;
      const beat = project.tempoMap.secondsToBeat(app.ws.position);
      let ids = [...sel().state.value.clipIds];
      if (!ids.length) {
        // nothing selected: cut every clip under the playhead on the selected track
        const trackId = app.ui.selectedTrackId.value;
        const track = project.tracks.find((t) => t.id === trackId);
        ids = (track?.clips ?? [])
          .filter((cl) => {
            const s = clipSpanBeats(project, cl);
            return beat > s.start + 1e-6 && beat < s.end - 1e-6;
          })
          .map((cl) => cl.id);
      }
      if (!ids.length) return;
      const after = splitAt(app, ids, beat);
      sel().selectClips(after);
    },
  );
  c.bind("Mod+KeyA", "edit.selectAll");
  c.bind("Mod+Shift+KeyD", "edit.duplicateLinked");
}
