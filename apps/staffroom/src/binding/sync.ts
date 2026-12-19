/** Applying score's pure rules to the Project. Call these inside the same `project.edit` or operation as the change. */
import type { ExtensionDefinition, Project } from "@audiorective/daw/project";
import { layerClip } from "../score/layers";
import { sweepRecords } from "../score/sweep";
import type { Expression, Technique } from "../score/technique";
import { fretsExt, layersExt, spellingExt, techniquesExt } from "./extensions";
import type { MidiProjectClip } from "./parts";

export const midiClipsOf = (project: Project): MidiProjectClip[] =>
  project.tracks.flatMap((t) => t.clips.filter((c): c is MidiProjectClip => c.kind === "midi"));

/**
 * Write each note of a clip the curve its marks call for, on top of any curve a person or agent drew.
 * Returns the notes it left alone because their curve changed after score wrote it.
 */
export function syncExpressions(
  project: Project,
  clip: MidiProjectClip,
  techniques: Readonly<Record<string, Technique>>,
  beatsPerSecond: number,
): { detached: readonly string[] } {
  const layersCell = project.extension(layersExt);
  const result = layerClip({ clipId: clip.id, notes: clip.midi.notes.value, marks: techniques, layers: layersCell.value, beatsPerSecond });
  if (result.writes.size)
    clip.midi.edit((draft) => {
      for (const n of draft) {
        if (!result.writes.has(n.id!)) continue;
        const e = result.writes.get(n.id!);
        if (e) (n as { expression?: Expression }).expression = e;
        else delete (n as { expression?: Expression }).expression;
      }
    });
  if (result.layers !== layersCell.value) layersCell.set({ ...result.layers });
  return { detached: result.detached };
}

/**
 * Drop mark and layer records whose note no longer exists. A layer record knows its clip, so it also goes
 * when its note moved out of that clip. Mark records carry no clip: they go when no clip has the note.
 */
export function sweepOrphans(project: Project): { dropped: number } {
  const byClip = new Map(midiClipsOf(project).map((c) => [c.id, new Set(c.midi.notes.value.map((n) => n.id))]));
  const anywhere = new Set([...byClip.values()].flatMap((ids) => [...ids]));
  let dropped = 0;
  const sweep = <T>(ext: ExtensionDefinition<Record<string, T>>, alive: (id: string, record: T) => boolean) => {
    const cell = project.extension(ext);
    const swept = sweepRecords(cell.value, alive);
    if (!swept.dropped.length) return;
    cell.set({ ...swept.records });
    dropped += swept.dropped.length;
  };
  sweep(techniquesExt, (id) => anywhere.has(id));
  sweep(fretsExt, (id) => anywhere.has(id));
  sweep(spellingExt, (id) => anywhere.has(id));
  sweep(layersExt, (id, layer) => byClip.get(layer.clipId)?.has(id) ?? false);
  return { dropped };
}

/**
 * Bring the song's derived data in step with its marks: sweep orphan records, then layer the curves of the given
 * clips (every clip when none are given). Returns the notes score left alone because someone else changed their curve.
 */
export function syncScore(
  project: Project,
  beatsPerSecond: number,
  clips: readonly MidiProjectClip[] = midiClipsOf(project),
): { detached: string[] } {
  sweepOrphans(project);
  const techniques = project.extension(techniquesExt).value;
  const detached = clips.flatMap((clip) => syncExpressions(project, clip, techniques, beatsPerSecond).detached);
  return { detached };
}
