/** Live recording policy: notes played at the playhead are written into a looping MidiClip, quantized to the Snap setting.
 * Pure over a clip, so the quantizing and loop wrap are tested without audio or a browser.
 */
import type { MidiClip } from "@audiorective/midi";

export type SnapMode = "off" | "beat" | "downbeat";
/** Beats per bar; the demo's grid is 4/4. */
export const BEATS_PER_BAR = 4;
/** A note with no snap never gets shorter than this many beats. */
const MIN_BEATS = 0.0625;

/** The snap step in beats; 0 means no quantizing. */
export function snapStep(mode: SnapMode): number {
  return mode === "beat" ? 1 : mode === "downbeat" ? BEATS_PER_BAR : 0;
}

/** Round `beat` to the nearest step, then wrap into [0, loop) so a late hit lands at the start of the next pass. */
export function quantizeStart(beat: number, mode: SnapMode, loop: number): number {
  const step = snapStep(mode);
  const snapped = step ? Math.round(beat / step) * step : beat;
  return ((snapped % loop) + loop) % loop;
}

export type PendingNote = Readonly<{ id: string; start: number }>;
/** The notes currently held, keyed by pitch. */
export type PendingNotes = Map<number, PendingNote>;

/** Key down at `beat`: write a one-step note now so it shows in the roll while held. Returns its id. */
export function noteOn(clip: MidiClip, pending: PendingNotes, pitch: number, velocity: number, beat: number, mode: SnapMode, loop: number): string {
  noteOff(clip, pending, pitch, beat, mode, loop);
  const start = quantizeStart(beat, mode, loop);
  const duration = Math.min(snapStep(mode) || MIN_BEATS, loop - start);
  clip.edit((draft) => void draft.push({ pitch, velocity, start, duration }));
  const id = clip.notes.value.filter((note) => note.pitch === pitch && note.start === start).at(-1)!.id;
  pending.set(pitch, { id, start });
  return id;
}

/** Key up at `beat`: stretch the held note to where you let go (snapped), never past the end of the loop. */
export function noteOff(clip: MidiClip, pending: PendingNotes, pitch: number, beat: number, mode: SnapMode, loop: number): void {
  const held = pending.get(pitch);
  if (!held) return;
  pending.delete(pitch);
  const step = snapStep(mode);
  let end = ((beat % loop) + loop) % loop;
  if (end <= held.start) end = loop; // the loop wrapped while the key was down
  if (step) end = Math.max(held.start + step, Math.round(end / step) * step);
  const duration = Math.max(MIN_BEATS, Math.min(end, loop) - held.start);
  clip.edit((draft) => {
    const note = draft.find((value) => value.id === held.id);
    if (note) note.duration = duration;
  });
}

/** Notes whose span covers `beat`: what is sounding at the playhead. */
export function soundingAt(notes: readonly { id: string; pitch: number; start: number; duration: number }[], beat: number) {
  return notes.filter((note) => note.start <= beat && beat < note.start + note.duration);
}
