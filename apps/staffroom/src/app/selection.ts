/**
 * What the person has selected, read back as notes, a range and a measure.
 *
 * Reads: `state.selection`, `state.input`, the Project.
 */

import { measureAtBeat, measureAtTick } from "@audiorective/score";
import { map, partClip } from "./model";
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
    const first = selectedNotes()?.notes[0];
    return first ? measureAtBeat(map(), first.start)?.index : undefined;
  }
  return undefined;
}
