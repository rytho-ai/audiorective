/**
 * The MIDI and WAV files of the piece, both made from the playback Project (the written score with its repeats and jumps unrolled), so the
 * files hold what is heard. Loaded the first time one of them is asked for: the audio render belongs to the playback engine, not the first screen.
 *
 * Reads: the playback Project and the Workspace.
 */

import { encodeWavBytes } from "@audiorective/core";
import { exportMidiFile, type Project } from "@audiorective/daw/project";
import { renderMixRange, type Workspace } from "@audiorective/daw/runtime";

/** Seconds kept after the last note so a reverb or a held sample can ring out. */
export const TAIL_SECONDS = 2;

/** The piece as a Standard MIDI File: one track per part, the tempo and meter changes in the first. */
export const midiBytes = (playback: Project): Uint8Array => exportMidiFile(playback);

/** The whole piece rendered offline through `workspace` as a 16-bit stereo WAV file. */
export async function wavBytes(workspace: Workspace, totalBeats: number): Promise<{ bytes: Uint8Array; seconds: number }> {
  const seconds = workspace.project.tempoMap.beatToSeconds(totalBeats) + TAIL_SECONDS;
  const rendered = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0, endSeconds: seconds },
    prerollSeconds: 0,
  });
  if (rendered.status !== "rendered") throw new Error("The score changed while it was being rendered; try again.");
  return { bytes: encodeWavBytes(rendered.audio, { bitDepth: 16 }), seconds: rendered.durationSeconds };
}
