/**
 * What the person has selected, read back as notes, a range and a measure.
 *
 * Reads: `state.selection`, `state.input`, the Project.
 */

import { measureAtBeat, measureAtTick, onStaff, voicesOnStaff } from "@audiorective/score";
import { map, partClip, parts, voicesCell } from "./model";
import { state } from "./state";

/** The selected notes in time order, with the part's clip. */
export function selectedNotes() {
  if (state.selection?.kind !== "notes") return undefined;
  const sel = state.selection;
  const { clip } = partClip(sel.part);
  const notes = clip.midi.notes.value.filter((n) => sel.ids.includes(n.id)).sort((a, b) => a.start - b.start || b.pitch - a.pitch);
  return notes.length ? { sel, notes } : undefined;
}
/** The first and last note of a selection of two or more notes: what a slur or a hairpin runs between. */
export function selectedRange(): { from: string; to: string } | undefined {
  const s = selectedNotes();
  return s && s.notes.length > 1 ? { from: s.notes[0].id, to: s.notes[s.notes.length - 1].id } : undefined;
}

/** The measure the person is working in: the input cursor, or the selected note or rest. */
export function selectedMeasure(): number | undefined {
  if (state.input) return measureAtTick(map(), state.input.pos)?.index;
  if (state.selection?.kind === "rest") return measureAtTick(map(), state.selection.start)?.index;
  if (state.selection?.kind === "notes") {
    if (state.selection.measures) return state.selection.measures[0];
    const first = selectedNotes()?.notes[0];
    return first ? measureAtBeat(map(), first.start)?.index : undefined;
  }
  return undefined;
}

/** The voice (1 or 2) the first of `ids` is written in on its staff: the one chosen for it, else the score's automatic rule. */
export function voiceOfNote(part: number, staff: number, ids: readonly string[]): 1 | 2 {
  const { clip } = partClip(part);
  const instrument = parts()[part].instrument;
  const voices = voicesOnStaff(clip.midi.notes.value, (n) => onStaff(instrument, staff, n.pitch), voicesCell.value);
  return ids.map((id) => voices.get(id)).find((v) => v !== undefined) ?? 1;
}

/** The voice a cursor made from the current selection writes in: a rest's own voice, or the voice of the selected note. */
export function selectionVoice(): 1 | 2 | undefined {
  const sel = state.selection;
  if (sel?.kind === "rest") return sel.voice;
  if (sel?.kind === "notes") return voiceOfNote(sel.part, sel.staff, sel.ids);
  return undefined;
}
