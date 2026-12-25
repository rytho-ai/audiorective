/**
 * Showing an agent's edit as it runs along the staff instead of all at once: which beats it touched, and what the staff shows while the
 * writing has reached one of them. Pure functions of plain notes; the song itself already holds the finished edit.
 */
import type { SourceNote } from "@audiorective/score";

const same = (a: SourceNote, b: SourceNote) => a.pitch === b.pitch && a.start === b.start && a.duration === b.duration && a.voice === b.voice;

/** The beats where notes were added, removed or changed, each once, in time order. */
export function changedBeats(before: readonly SourceNote[], after: readonly SourceNote[]): number[] {
  const old = new Map(before.map((n) => [n.id, n]));
  const beats = new Set<number>();
  for (const n of after) {
    const was = old.get(n.id);
    old.delete(n.id);
    if (was && same(was, n)) continue;
    if (was) beats.add(was.start);
    beats.add(n.start);
  }
  for (const gone of old.values()) beats.add(gone.start);
  return [...beats].sort((a, b) => a - b);
}

/** Goes in front of the ID of an old note that still waits when the edit kept that ID and has already written the note at an earlier place. */
export const WAITING = "was:";

/**
 * The staff while the writing has reached `beats[step]`: the new notes up to there, the old ones after. A new note that would run into an old
 * one still waiting to go is drawn short, so the two never share a voice.
 */
export function revealedNotes(before: readonly SourceNote[], after: readonly SourceNote[], beats: readonly number[], step: number): SourceNote[] {
  const edge = beats[step + 1];
  if (edge === undefined) return [...after];
  const waiting = before.filter((n) => n.start >= edge);
  const kept = new Set(after.map((n) => n.id));
  const written = new Set(after.filter((n) => n.start < edge).map((n) => n.id));
  const leaving = waiting.filter((n) => !kept.has(n.id)).map((n) => n.start);
  return [
    ...after
      .filter((n) => n.start < edge)
      .map((n) => {
        const next = Math.min(...leaving.filter((start) => start < n.start + n.duration));
        return Number.isFinite(next) ? { ...n, duration: next - n.start } : n;
      }),
    ...waiting.map((n) => (written.has(n.id) ? { ...n, id: WAITING + n.id } : n)),
  ];
}

/** Milliseconds between two steps: quick for a few notes, and never more than `most` in all. */
export const stepTime = (steps: number, each = 110, most = 3600): number => Math.min(each, most / Math.max(1, steps));
