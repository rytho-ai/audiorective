/** Applying score's pure rules to the Project. Call these inside the same `project.edit` or operation as the change. */
import type { ExtensionDefinition, Project } from "../project";
import {
  curveHash,
  type Expression,
  fitToDuration,
  type InstrumentId,
  INSTRUMENTS,
  layerClip,
  type MarkRegistry,
  sweepMarks,
  sweepRecords,
} from "@audiorective/score";
import { fretsExt, layersExt, marksExt, spellingExt, voicesExt } from "./extensions";
import { effectiveMarks, readParts, type MidiProjectClip } from "./parts";

/** Every MIDI clip of the Project, in track order. */
export const midiClipsOf = (project: Project): MidiProjectClip[] =>
  project.tracks.flatMap((t) => t.clips.filter((c): c is MidiProjectClip => c.kind === "midi"));

/**
 * What score needs to turn marks into sound: the marks a song may use and the tempo. `instrumentName` is the name an app shows for an
 * instrument (the part names a MusicXML import creates and the `Part` lines of `score.read`); without it the English names of `INSTRUMENTS` are used.
 */
export type ScoreEnv = Readonly<{
  /** The marks the song may use. */
  registry: MarkRegistry;
  /** The tempo in beats per second (`bpm / 60`), for marks that sound in time. */
  beatsPerSecond: number;
  /** The name to show for an instrument; default: its English name in `INSTRUMENTS`. */
  instrumentName?: (id: InstrumentId) => string;
}>;

/** The vibrato the clip's instrument plays by itself on long notes, unless the song turned natural vibrato off. */
export function vibratoOf(project: Project, clip: MidiProjectClip) {
  if (project.extension(marksExt).value.settings.naturalVibrato === false) return undefined;
  const instrument = readParts(project).find((p) => p.clipId === clip.id)?.instrument;
  return instrument ? INSTRUMENTS[instrument].vibrato : undefined;
}

/**
 * Write each note the curve and velocity its marks call for, on top of any curve or velocity a person or agent set.
 * Returns the notes it left alone because their curve or velocity changed after score wrote it.
 */
export function syncExpressions(project: Project, clip: MidiProjectClip, env: ScoreEnv): { detached: readonly string[] } {
  const layersCell = project.extension(layersExt);
  const vibrato = vibratoOf(project, clip);
  const result = layerClip({
    clipId: clip.id,
    notes: clip.midi.notes.value,
    marks: effectiveMarks(project),
    ...(vibrato ? { vibrato } : {}),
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
 * Change a clip's notes (`change` edits the draft) so that no curve outlasts its note, and bring the sound in step. A curve may not run past
 * its note, so before `change` the curves score wrote are handed back (what is left is a curve someone drew, if any); afterwards what the
 * change shortened is cut and score lays its curves over the notes as they now are. Use it for every edit that can shorten a note;
 * call inside `project.edit`.
 */
export function editNotes(
  project: Project,
  clip: MidiProjectClip,
  env: ScoreEnv,
  change: (draft: Parameters<Parameters<MidiProjectClip["midi"]["edit"]>[0]>[0]) => void,
): void {
  const layersCell = project.extension(layersExt);
  const layers = layersCell.value;
  const released = new Set<string>();
  clip.midi.edit((draft) => {
    for (const n of draft) {
      const record = layers[n.id!];
      if (record?.clipId !== clip.id || !record.curve || curveHash(n.expression) !== record.curve.wrote) continue;
      if (record.curve.manual) n.expression = record.curve.manual as typeof n.expression;
      else delete n.expression;
      released.add(n.id!);
    }
    change(draft);
    for (const n of draft) if (n.expression) n.expression = fitToDuration(n.expression, n.duration) as typeof n.expression;
  });
  if (released.size) {
    const next = { ...layers };
    for (const id of released) {
      const { curve: _curve, ...rest } = next[id];
      if (rest.velocity) next[id] = rest;
      else delete next[id];
    }
    layersCell.set(next);
  }
  syncScore(project, env, [clip]);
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
  sweep(voicesExt, (id) => anywhere.has(id));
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
