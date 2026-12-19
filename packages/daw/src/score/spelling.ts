/** How each note is written (C flat or B, F sharp or G flat): stored in the `score.spelling` extension, changed in one undo step. */
import { defineOperation, type Project } from "../project";
import { asciiName, INSTRUMENTS, resolveSpelling } from "@audiorective/score";
import { keyExt, spellingExt } from "./extensions";
import type { ScoreOperationOptions } from "./options";
import { midiClip, readParts } from "./parts";

/** What `score.setSpelling` takes. */
export type SetSpellingArgs = {
  /** Note ID to spelling: a written name (`"Cb"`, `"B#"`, `"F##"`, with or without the octave), `"sharp"` or `"flat"` for a black key, or `null` to clear the choice. */
  spellings: Record<string, string | null>;
};

/** What `score.setSpelling` answers: the notes changed, each with the name it is now written as. */
export type SetSpellingResult = {
  /** One entry per note given, in the order given. */
  changed: {
    /** The note's ID. */
    id: string;
    /** The note as it is now written, such as `Cb5`. */
    written: string;
  }[];
};

/** The part's written pitch for a sounding pitch: the instrument's transposition added. */
function writtenPitch(project: Project, noteId: string): { written: number } | undefined {
  for (const part of readParts(project)) {
    const clip = midiClip(project, part.clipId);
    const note = clip?.midi.notes.value.find((n) => n.id === noteId);
    if (!note) continue;
    const inst = INSTRUMENTS[part.instrument];
    if (inst.kit) throw new RangeError(`Note "${noteId}" is a drum hit; a drum has no spelling.`);
    return { written: note.pitch + inst.transpose };
  }
  return undefined;
}

/**
 * Choose how notes are written. Call inside `project.edit` or an operation. A name is checked against the note's written
 * pitch (the sounding pitch plus the part's transposition); a RangeError lists the accepted names. Nothing is changed when any entry is refused.
 */
export function setSpelling(project: Project, args: SetSpellingArgs): SetSpellingResult {
  const entries = Object.entries(args.spellings ?? {});
  if (!entries.length) throw new RangeError('Give at least one note: { "spellings": { "<noteId>": "Cb" } } (use null to clear a note).');
  const next = { ...project.extension(spellingExt).value };
  const fifths = project.extension(keyExt).value.fifths;
  const changed: SetSpellingResult["changed"] = [];
  for (const [id, text] of entries) {
    if (text !== null && typeof text !== "string")
      throw new RangeError(`Spelling for "${id}" must be a name string or null, not ${typeof text}; example: { "spellings": { "${id}": "Cb" } }.`);
    const found = writtenPitch(project, id);
    if (!found) throw new RangeError(`No note "${id}". Note IDs follow "@" in score.read; example: { "spellings": { "<noteId>": "Cb" } }.`);
    if (text === null) delete next[id];
    else next[id] = resolveSpelling(found.written, text);
    changed.push({ id, written: asciiName(found.written, next[id], fifths) });
  }
  project.extension(spellingExt).set(next);
  return { changed };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to choose how notes are written. One Undo step under the caller's author. */
export function setSpellingOperation(options: ScoreOperationOptions = {}) {
  return defineOperation<SetSpellingArgs, SetSpellingResult>({
    name: "score.setSpelling",
    description:
      'Choose how notes are written (the sound does not change): { "spellings": { "<noteId>": "Cb" } }. Values: a name such as "Cb", "B#", "E#", "F##" (octave optional), "sharp" or "flat" for a black key, or null to go back to the key\'s spelling. A name must be the note\'s pitch. Note IDs follow "@" in score.read.',
    label: options.label ?? "Spelling",
    example: { spellings: { "note-5": "Cb" } },
    input: {
      type: "object",
      properties: {
        spellings: {
          type: "object",
          description: 'Note ID to spelling, such as { "p0n5": "Cb" }; null clears.',
        },
      },
      required: ["spellings"],
    },
    run: (project, args) => setSpelling(project, args),
  });
}
