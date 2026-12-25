import { fingerNotes, type Fret, INSTRUMENTS, type InstrumentId, isTab, type MarksData, type SourceNote } from "@audiorective/score";

/** Where the notes of a part are played on its tab staff: the positions a person chose (`frets`) and the rest around them. Undefined for a part without a tab staff. */
export function tabPlaces(
  instrument: InstrumentId,
  notes: readonly SourceNote[],
  frets: Readonly<Record<string, Fret>>,
  marks: MarksData,
): ReadonlyMap<string, Fret> | undefined {
  const tuning = INSTRUMENTS[instrument].staves.find(isTab)?.tab;
  return tuning && fingerNotes(notes, tuning, { fixed: frets, marks: marks.notes });
}
