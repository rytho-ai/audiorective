/** Writing a syllable on a note: one verse of the note's `lyric` mark, through `setMark`. */
import type { Project } from "@audiorective/daw/project";
import { LYRIC_MARK, type LyricData, type LyricLine, withLine } from "@audiorective/score";
import { marksExt } from "./extensions";
import { setMark } from "./marks";
import type { MidiProjectClip } from "./parts";
import type { ScoreEnv } from "./sync";

/** A note's lyric as stored, or undefined. */
export const lyricOf = (project: Project, noteId: string): LyricData | undefined =>
  project.extension(marksExt).value.notes[noteId]?.[LYRIC_MARK] as LyricData | undefined;

/**
 * Set (or, with a null line, clear) one verse of a note's lyric and leave the other verses as they are. Call inside
 * `project.edit` or an operation. The mark goes when no verse is left.
 */
export function setLyric(
  project: Project,
  clips: readonly MidiProjectClip[],
  env: ScoreEnv,
  args: { noteId: string; verse: number; line: LyricLine },
): void {
  const next = withLine(lyricOf(project, args.noteId), args.verse, args.line);
  setMark(project, clips, env, {
    mark: LYRIC_MARK,
    noteIds: [args.noteId],
    ...(next ? { data: next as unknown as Record<string, unknown> } : { clear: true }),
  });
}
