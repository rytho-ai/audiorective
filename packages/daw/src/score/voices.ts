/** Which of a staff's two voices each note is written in: stored in the `score.voices` extension, changed in one undo step. */
import { defineOperation, type Project } from "../project";
import { INSTRUMENTS, type Voice } from "@audiorective/score";
import { voicesExt } from "./extensions";
import type { ScoreOperationOptions } from "./options";
import { midiClip, readParts } from "./parts";

/** What `score.setVoice` takes. */
export type SetVoiceArgs = {
  /** Note ID to voice: 1 (stems up), 2 (stems down), or `null` to go back to the automatic rule. */
  voices: Record<string, 1 | 2 | null>;
};

/** What `score.setVoice` answers: the notes changed, each with the voice it is written in now. */
export type SetVoiceResult = {
  /** One entry per note given, in the order given. */
  changed: {
    /** The note's ID. */
    id: string;
    /** The explicit voice, or `"auto"` when the score decides. */
    voice: 1 | 2 | "auto";
  }[];
};

/** Whether a note of the Project is a drum hit, or not found (`undefined`). */
function isDrumNote(project: Project, noteId: string): boolean | undefined {
  for (const part of readParts(project)) {
    const clip = midiClip(project, part.clipId);
    if (clip?.midi.notes.value.some((n) => n.id === noteId)) return !!INSTRUMENTS[part.instrument].kit;
  }
  return undefined;
}

/**
 * Choose the voice notes are written in. Call inside `project.edit` or an operation. Nothing is changed when any entry is refused:
 * a note that does not exist, a drum hit (a drum staff has voices of its own) or a voice other than 1, 2 or null.
 */
export function setVoice(project: Project, args: SetVoiceArgs): SetVoiceResult {
  const entries = Object.entries(args.voices ?? {});
  if (!entries.length) throw new RangeError('Give at least one note: { "voices": { "<noteId>": 2 } } (use null to go back to the automatic voice).');
  const next = { ...project.extension(voicesExt).value };
  const changed: SetVoiceResult["changed"] = [];
  for (const [id, voice] of entries) {
    if (voice !== null && voice !== 1 && voice !== 2)
      throw new RangeError(`Voice for "${id}" must be 1, 2 or null, not ${JSON.stringify(voice)}; example: { "voices": { "${id}": 2 } }.`);
    const drum = isDrumNote(project, id);
    if (drum === undefined) throw new RangeError(`No note "${id}". Note IDs follow "@" in score.read; example: { "voices": { "<noteId>": 2 } }.`);
    if (drum) throw new RangeError(`Note "${id}" is a drum hit; a drum staff has its own voices (hands up, feet down).`);
    if (voice === null) delete next[id];
    else next[id] = voice as Voice;
    changed.push({ id, voice: voice ?? "auto" });
  }
  project.extension(voicesExt).set(next);
  return { changed };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to choose the voice of notes. One Undo step under the caller's author. */
export function setVoiceOperation(options: ScoreOperationOptions = {}) {
  return defineOperation<SetVoiceArgs, SetVoiceResult>({
    name: "score.setVoice",
    description:
      'Choose which voice of its staff a note is written in (the sound does not change): { "voices": { "<noteId>": 2 } }. 1 is the upper voice (stems up), 2 the lower (stems down, for example a held bass under moving notes); null goes back to the automatic voice, which already puts a held note under moving notes in voice 2. Note IDs follow "@" in score.read.',
    label: options.label ?? "Voice",
    example: { voices: { "note-5": 2 } },
    input: {
      type: "object",
      properties: {
        voices: {
          type: "object",
          description: 'Note ID to voice, such as { "p0n5": 2 }; null clears.',
        },
      },
      required: ["voices"],
    },
    run: (project, args) => setVoice(project, args),
  });
}
