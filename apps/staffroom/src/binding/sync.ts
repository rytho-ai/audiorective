/** Applying score's pure rules to the Project. Call these inside the same `project.edit` or operation as the change. */
import type { ExtensionDefinition, Project } from "@audiorective/daw/project";
import { layerClip } from "../score/layers";
import { sweepMarks, type Expression, type MarkRegistry } from "../score/marks";
import { sweepRecords } from "../score/sweep";
import { fretsExt, layersExt, marksExt, spellingExt } from "./extensions";
import type { MidiProjectClip } from "./parts";

export const midiClipsOf = (project: Project): MidiProjectClip[] =>
  project.tracks.flatMap((t) => t.clips.filter((c): c is MidiProjectClip => c.kind === "midi"));

/** What score needs to turn marks into sound: the marks a song may use and the tempo. */
export type ScoreEnv = Readonly<{ registry: MarkRegistry; beatsPerSecond: number }>;

/**
 * Write each note the curve and velocity its marks call for, on top of any curve or velocity a person or agent set.
 * Returns the notes it left alone because their curve or velocity changed after score wrote it.
 */
export function syncExpressions(project: Project, clip: MidiProjectClip, env: ScoreEnv): { detached: readonly string[] } {
  const layersCell = project.extension(layersExt);
  const result = layerClip({
    clipId: clip.id,
    notes: clip.midi.notes.value,
    marks: project.extension(marksExt).value,
    registry: env.registry,
    layers: layersCell.value,
    beatsPerSecond: env.beatsPerSecond,
  });
  if (result.writes.size || result.velocities.size)
    clip.midi.edit((draft) => {
      for (const n of draft) {
        if (result.writes.has(n.id!)) {
          const e = result.writes.get(n.id!);
          if (e) (n as { expression?: Expression }).expression = e;
          else delete (n as { expression?: Expression }).expression;
        }
        if (result.velocities.has(n.id!)) n.velocity = result.velocities.get(n.id!)!;
      }
    });
  if (result.layers !== layersCell.value) layersCell.set({ ...result.layers });
  return { detached: result.detached };
}

/**
 * Drop mark and layer records whose note no longer exists. A layer record knows its clip, so it also goes
 * when its note moved out of that clip. Mark records carry no clip: a note mark goes when no clip has its
 * note, and a range mark goes when either end is gone.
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
  const marksCell = project.extension(marksExt);
  const swept = sweepMarks(marksCell.value, (id) => anywhere.has(id));
  if (swept.dropped) {
    marksCell.set(swept.marks);
    dropped += swept.dropped;
  }
  sweep(fretsExt, (id) => anywhere.has(id));
  sweep(spellingExt, (id) => anywhere.has(id));
  sweep(layersExt, (id, layer) => byClip.get(layer.clipId)?.has(id) ?? false);
  return { dropped };
}

/**
 * Bring the song's derived data in step with its marks: sweep orphan records, then layer the curves and velocities of the
 * given clips (every clip when none are given). Returns the notes score left alone because someone else changed them.
 */
export function syncScore(project: Project, env: ScoreEnv, clips: readonly MidiProjectClip[] = midiClipsOf(project)): { detached: string[] } {
  sweepOrphans(project);
  const detached = clips.flatMap((clip) => syncExpressions(project, clip, env).detached);
  return { detached };
}
