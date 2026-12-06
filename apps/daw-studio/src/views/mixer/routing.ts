import type { Project, ProjectTrack } from "@audiorective/daw/project";
import type { App } from "../../app";
import { MAIN_BUS_ID } from "../devices/effects";

/**
 * Tracked lookup. Direct mixer writes (fader, pan, send) do not republish `project.tracks`;
 * they advance `cells.revision`, so every reader of a mixer value subscribes to it too.
 */
export const trackById = (project: Project, id: string): ProjectTrack | undefined => {
  void project.cells.revision.value;
  return project.tracks.find((t) => t.id === id);
};

/** Tracked: the track's send level into a return bus (0 when it has no send). */
export const sendGain = (project: Project, trackId: string, busId: string): number =>
  trackById(project, trackId)?.routing.sends.find((s) => s.busId === busId)?.gain ?? 0;

/** Direct write of a send level; creates the send when the track has none. */
export function writeSend(project: Project, trackId: string, busId: string, gain: number): void {
  const track = trackById(project, trackId);
  if (!track) return;
  if (track.routing.sends.some((s) => s.busId === busId)) project.setTrackSendGain(trackId, busId, gain);
  else project.setTrackRouting(trackId, { outputBusId: track.routing.outputBusId, sends: [...track.routing.sends, { busId, gain }] });
}

/** The bus a "主輸出" choice means: the main bus when the song has one, else the raw master (null). */
export const mainOutput = (project: Project): string | null => (trackById(project, MAIN_BUS_ID) ? MAIN_BUS_ID : null);

/** One Undo step: route a track's main output to a bus (keeps its sends). */
export function setOutput(app: App, trackId: string, busId: string | null, label: string): void {
  const track = trackById(app.project, trackId);
  if (!track) return;
  app.project.edit(label, () => app.project.setTrackRouting(trackId, { outputBusId: busId, sends: track.routing.sends }), { author: app.author });
}

/** Tracked: the tracks whose main output is this bus. */
export const feeders = (project: Project, busId: string): ProjectTrack[] =>
  project.tracks.filter((t) => t.routing.outputBusId === busId && t.id !== busId);

/** Pan label L/R 0-50. Rounds the value to 0.01 first so float noise from save/open (0.1499999) cannot flip a label (R8 -> R7). */
export const panText = (pan: number) => {
  const hundredths = Math.round(Math.abs(pan) * 100 + 1e-9); // pan in 0.01 steps
  const n = Math.round(hundredths / 2 + 1e-9);
  return hundredths < 1 ? "C" : pan < 0 ? `L${n}` : `R${n}`;
};
