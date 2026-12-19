/** Reading the song as parts and measures. */
import type { Project, ProjectClip } from "@audiorective/daw/project";
import type { InstrumentId } from "../score/instruments";
import { BEATS_PER_MEASURE } from "../score/notation";
import { partsExt } from "./extensions";

export type MidiProjectClip = Extract<ProjectClip, { kind: "midi" }>;
export type Part = Readonly<{ trackId: string; clipId: string; instrument: InstrumentId }>;

export const YOU = "you";
export const AGENT = "agent";

export function midiClip(project: Project, clipId: string): MidiProjectClip | undefined {
  for (const track of project.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip && clip.kind === "midi") return clip;
  }
  return undefined;
}

/** The parts in track order, with the instrument the song says each one is. */
export function readParts(project: Project): Part[] {
  const map = project.extension(partsExt).value;
  return project.tracks
    .filter((t) => t.kind === "midi" && t.clips.length)
    .map((t) => ({ trackId: t.id, clipId: t.clips[0].id, instrument: map[t.id] ?? "piano" }));
}

export function measureCount(project: Project, parts: readonly Part[]): number {
  const clip = parts.length ? midiClip(project, parts[0].clipId) : undefined;
  return clip ? Math.max(1, Math.round(clip.duration / BEATS_PER_MEASURE)) : 8;
}
