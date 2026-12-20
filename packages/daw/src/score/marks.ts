/** The agent-facing operations on marks: `score.setMark` writes one, `score.read` reads the score as text. */
import { defineOperation, type Project } from "../project";
import {
  acceptsGuitarMarks,
  describeMarkData,
  type DynamicsMode,
  INSTRUMENTS,
  isGuitarMark,
  type MarkRegistry,
  readScore,
  validateData,
  withNoteMark,
  withRangeMark,
} from "@audiorective/score";
import { keyExt, marksExt, repeatsExt, spellingExt, voicesExt } from "./extensions";
import { effectiveMarks, instrumentOfClip, measureMapOf, midiClip, readParts, type MidiProjectClip } from "./parts";
import { syncScore, type ScoreEnv } from "./sync";
import type { ScoreOperationOptions } from "./options";

/** What `score.setMark` takes: a note mark names `noteIds`, a range mark names `range`. */
export type SetMarkArgs = {
  /** The mark's ID, such as `staccato`, `dynamic` or `guitar.bend`. */
  mark: string;
  /** For a note mark: the notes to mark. */
  noteIds?: string[];
  /** For a range mark: its first and last note, in one part. */
  range?: {
    /** The first note. */
    from: string;
    /** The last note. */
    to: string;
  };
  /** The mark's data, checked against its schema; omit for a mark without data. */
  data?: Record<string, unknown>;
  /** True to remove the mark instead of setting it. */
  clear?: boolean;
};

/** The clip that holds a note. */
function clipOf(clips: readonly MidiProjectClip[], noteId: string): MidiProjectClip | undefined {
  return clips.find((c) => c.midi.notes.value.some((n) => n.id === noteId));
}

/**
 * The parts that refuse a guitar technique among `clips`, and the parts that accept it, as text for an error; undefined when the mark is not
 * a guitar technique or every clip is a part with a tab staff. Clearing a mark is always allowed (the caller does not ask).
 */
export function guitarMarkRefusal(
  project: Project,
  mark: string,
  clips: readonly MidiProjectClip[],
): { where: string; accepting: string } | undefined {
  if (!isGuitarMark(mark)) return undefined;
  const refused = clips.filter((c) => !acceptsGuitarMarks(instrumentOfClip(project, c.id)));
  if (!refused.length) return undefined;
  const nameOf = (clipId: string) => project.tracks.find((t) => t.clips.some((c) => c.id === clipId))?.name ?? clipId;
  const accepting = readParts(project).filter((p) => acceptsGuitarMarks(p.instrument));
  return {
    where: [...new Set(refused.map((c) => `"${nameOf(c.id)}" (${INSTRUMENTS[instrumentOfClip(project, c.id)].name})`))].join(", "),
    accepting: accepting.length
      ? `Parts that accept it: ${accepting.map((p) => `"${nameOf(p.clipId)}" (clip ${p.clipId}, ${INSTRUMENTS[p.instrument].name})`).join(", ")}.`
      : "No part of this score has a tab staff, so none accepts it.",
  };
}

/** Set or clear a mark, and lay its sound (velocity steps, gain curves) with `syncScore` in the same step, so no separate `syncScore` call is needed. Call inside `project.edit` or an operation, and the mark and its sound are one undo step. Throws a RangeError for anything it cannot place. */
export function setMark(project: Project, clips: readonly MidiProjectClip[], env: ScoreEnv, args: SetMarkArgs): { marked: number } {
  const def = env.registry.get(args.mark);
  if (!def)
    throw new RangeError(
      `Unknown mark "${args.mark}". Known marks: ${env.registry
        .list()
        .map((d) => d.id)
        .join(", ")}.`,
    );
  const data = args.clear ? null : (args.data ?? {});
  if (data) {
    const problem = validateData(def.data, data) ?? def.check?.(data);
    if (problem) {
      const help = describeMarkData(def);
      const shape = def.attachTo === "range" ? { range: { from: "<noteId>", to: "<noteId>" } } : { noteIds: ["<noteId>"] };
      throw new RangeError(
        `Mark "${def.id}": ${problem}. It accepts ${help.accepted}. Example: ${JSON.stringify({ mark: def.id, ...shape, ...(Object.keys(help.example).length ? { data: help.example } : {}) })}.`,
      );
    }
  }
  const cell = project.extension(marksExt);
  let touched: MidiProjectClip[];
  let count: number;
  if (def.attachTo === "note") {
    if (args.range) throw new RangeError(`Mark "${def.id}" attaches to notes: give noteIds, not a range.`);
    if (!args.noteIds?.length) throw new RangeError(`Mark "${def.id}" needs noteIds.`);
    const found = args.noteIds.map((id) => clipOf(clips, id));
    const missing = args.noteIds.filter((_, i) => !found[i]);
    if (missing.length) throw new RangeError(`No such note: ${missing.join(", ")}.`);
    touched = [...new Set(found as MidiProjectClip[])];
    const refusal = args.clear ? undefined : guitarMarkRefusal(project, def.id, touched);
    if (refusal)
      throw new RangeError(
        `Mark "${def.id}" is a guitar technique and only parts with a tab staff (guitars and bass guitar) take it; ${refusal.where} has no tab staff. ${refusal.accepting}`,
      );
    count = args.noteIds.length;
    cell.set(withNoteMark(cell.value, args.noteIds, def.id, data));
  } else {
    if (args.noteIds?.length) throw new RangeError(`Mark "${def.id}" attaches to a range: give range { from, to }, not noteIds.`);
    if (!args.range) throw new RangeError(`Mark "${def.id}" needs a range { from, to }.`);
    const a = clipOf(clips, args.range.from);
    const b = clipOf(clips, args.range.to);
    if (!a || !b) throw new RangeError(`No such note: ${[!a && args.range.from, !b && args.range.to].filter(Boolean).join(", ")}.`);
    if (a !== b) throw new RangeError("A range runs inside one part: both notes must be in the same clip.");
    touched = [a];
    count = 1;
    cell.set(withRangeMark(cell.value, def.id, args.range.from, args.range.to, data));
  }
  syncScore(project, env, touched);
  return { marked: count };
}

/**
 * The operation agents call (MCP `run_operation` or `project.operations.call`) to set or clear a mark.
 * One Undo step under the caller's author; its sound is layered in the same step.
 */
export function setMarkOperation(clipsOf: (project: Project) => MidiProjectClip[], env: () => ScoreEnv, options: ScoreOperationOptions = {}) {
  const known = (registry: MarkRegistry) =>
    registry
      .list()
      .map((d) => d.id)
      .join(", ");
  return defineOperation<SetMarkArgs, { marked: number }>({
    name: "score.setMark",
    description: `Set or clear a mark. A note mark takes noteIds, a range mark takes range { from, to } and sometimes data. Examples: { "mark": "staccato", "noteIds": ["note-3"] } and { "mark": "hairpin", "range": { "from": "note-3", "to": "note-9" }, "data": { "direction": "crescendo" } }. Marks: ${known(env().registry)}. Note IDs follow "@" in score.read.`,
    label: options.label ?? "Mark",
    example: { mark: "hairpin", range: { from: "note-3", to: "note-9" }, data: { direction: "crescendo" } },
    input: {
      type: "object",
      properties: {
        mark: { type: "string", description: "The mark's id, such as staccato, dynamic, hairpin, slur or guitar.bend." },
        noteIds: { type: "array", items: { type: "string" }, description: "For a note mark: the notes to mark." },
        range: {
          type: "object",
          description: "For a range mark: its first and last note, in one part.",
          properties: { from: { type: "string" }, to: { type: "string" } },
          required: ["from", "to"],
        },
        data: {
          type: "object",
          additionalProperties: true,
          description: 'The mark\'s data, for example { level: "mf" } for dynamic. Omit for a mark without data.',
        },
        clear: { type: "boolean", description: "True to remove the mark instead of setting it." },
      },
      required: ["mark"],
    },
    run: (project, args) => setMark(project, clipsOf(project), env(), args),
  });
}

/** Choose how dynamics sound for the whole song (see `DynamicsMode`); `undefined` goes back to the default. Call inside an edit. */
export function setDynamicsMode(project: Project, env: ScoreEnv, mode: DynamicsMode | undefined): void {
  const cell = project.extension(marksExt);
  const settings = { ...cell.value.settings };
  if (mode) settings.dynamicsMode = mode;
  else delete settings.dynamicsMode;
  cell.set({ ...cell.value, settings });
  syncScore(project, env);
}

/** Turn natural vibrato (what instruments play by themselves on long notes) on or off for the whole song. On is the default and is stored as no setting. Call inside an edit. */
export function setNaturalVibrato(project: Project, env: ScoreEnv, on: boolean): void {
  const cell = project.extension(marksExt);
  const settings = { ...cell.value.settings };
  if (on) delete settings.naturalVibrato;
  else settings.naturalVibrato = false;
  cell.set({ ...cell.value, settings });
  syncScore(project, env);
}

/** The read-only operation agents call to read the score as text: one line per measure per part. */
export function readOperation(env: () => ScoreEnv) {
  return defineOperation<{ clipId?: string }, string>({
    name: "score.read",
    description:
      "Read the score as text: one line per measure per part, with notes (F#4 q, chords C4+E4+G4 h, rests r q, ties ~), their marks in braces and note IDs after @ for score.setMark.",
    readOnly: true,
    input: { type: "object", properties: { clipId: { type: "string", description: "Only this part's clip. Omit for the whole score." } } },
    run(project, { clipId }) {
      const voices = project.extension(voicesExt).value;
      const parts = readParts(project).flatMap((p) => {
        const clip = midiClip(project, p.clipId);
        return clip
          ? [
              {
                clipId: p.clipId,
                instrument: p.instrument,
                notes: clip.midi.notes.value.map((n) => {
                  const voice = voices[n.id];
                  return { id: n.id, pitch: n.pitch, start: n.start, duration: n.duration, ...(voice ? { voice } : {}) };
                }),
              },
            ]
          : [];
      });
      if (clipId && !parts.some((p) => p.clipId === clipId)) throw new RangeError(`No part with clip "${clipId}".`);
      return readScore({
        parts,
        map: measureMapOf(project),
        key: project.extension(keyExt).value,
        marks: effectiveMarks(project),
        registry: env().registry,
        ...(env().instrumentName ? { instrumentName: env().instrumentName } : {}),
        spelling: project.extension(spellingExt).value,
        tempo: [{ beat: 0, bpm: project.tempoMap.initialBpm }, ...project.tempoMap.changes],
        repeats: project.extension(repeatsExt).value,
        ...(clipId ? { clipId } : {}),
      });
    },
  });
}
