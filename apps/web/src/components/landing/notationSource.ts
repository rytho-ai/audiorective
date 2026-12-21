import type { SourceNote } from "@audiorective/score";
import type { DrumVoiceId } from "../../demos/sequencer/audio/drumKit";
import { STEPS_PER_BAR } from "../../demos/sequencer/audio/stepFromPattern";

/** General MIDI drum map: the key each landing voice writes, shared by the score and the .dawproject export. */
export const DRUM_NOTES: Record<DrumVoiceId, number> = { kick: 36, snare: 38, hat: 42, clap: 39 };

/** Beats in one step: a step is a sixteenth note. */
export const BEATS_PER_STEP = 0.25;

export type PatternLane = { id: DrumVoiceId; pattern: readonly boolean[]; muted: boolean };

/**
 * The notes of the landing pattern for the score. A muted voice is left out, like it is in the sound.
 * Pure data, no VexFlow: the drawing code loads separately and later.
 */
export function patternToNotes(lanes: readonly PatternLane[]): { notes: SourceNote[]; bars: number } {
  const length = Math.max(STEPS_PER_BAR, ...lanes.map((lane) => lane.pattern.length));
  const notes: SourceNote[] = [];
  for (const lane of lanes) {
    if (lane.muted) continue;
    lane.pattern.forEach((on, step) => {
      if (on) notes.push({ id: `${lane.id}${step}`, pitch: DRUM_NOTES[lane.id], start: step * BEATS_PER_STEP, duration: BEATS_PER_STEP });
    });
  }
  return { notes, bars: Math.ceil(length / STEPS_PER_BAR) };
}
