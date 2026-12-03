import type { Project } from "@audiorective/daw/project";

/** Tempo changes after beat 0 (the start tempo is `project.bpm`). Not tracked: call from handlers. */
export function laterTempoChanges(project: Project): Array<{ beat: number; bpm: number }> {
  return project.overview().tempoChanges.map((c) => ({ beat: c.beat, bpm: c.bpm }));
}

/** Time-signature changes after beat 0 (the start signature is `project.signature`). */
export function laterSignatureChanges(project: Project): Array<{ beat: number; numerator: number; denominator: number }> {
  return project.overview().signatureChanges.map((c) => ({ beat: c.beat, numerator: c.numerator, denominator: c.denominator }));
}

/** Set the tempo that is in force at `beat`, keeping every other tempo change. One call, no history entry unless inside project.edit. */
export function setTempoAtBeat(project: Project, beat: number, bpm: number): void {
  const later = laterTempoChanges(project);
  const active = [...later].reverse().find((c) => c.beat <= beat + 1e-9);
  if (active) project.setTempoChanges(later.map((c) => (c === active ? { beat: c.beat, bpm } : c)));
  else project.setTempoChanges([{ beat: 0, bpm }, ...later]);
}

/** Replace the starting time signature, keeping later changes. */
export function setSignature(project: Project, numerator: number, denominator: number): void {
  project.setTimeSignatureChanges([{ beat: 0, numerator, denominator }, ...laterSignatureChanges(project)]);
}

/** Position counters. beat/sixteenth are 1-based like the reference (19.3.1). */
export function barCounter(project: Project, seconds: number): string {
  const beat = Math.max(0, project.tempoMap.secondsToBeat(seconds));
  const { bar, beatInBar } = project.meterMap.beatToBar(beat);
  const b = Math.floor(beatInBar + 1e-9);
  const sixteenth = Math.floor((beatInBar - b) * 4 + 1e-9);
  return `${bar}.${b + 1}.${sixteenth + 1}`;
}

export function timeCounter(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(1).padStart(4, "0")}`;
}

/** A drum-kit track: a saved sampler whose zones each answer to exactly one key. */
export function isDrumTrack(track: { sampler: { zones: ReadonlyArray<{ lowNote: number; highNote: number }> } | null }): boolean {
  const zones = track.sampler?.zones;
  return !!zones && zones.length > 0 && zones.every((z) => z.lowNote === z.highNote);
}
