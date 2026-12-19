/** Where notes sit on an instrument's staves: pure placement rules. */
import { INSTRUMENTS, SPLIT_PITCH, isTab, type InstrumentId } from "./instruments";

/** Does this note belong on the given staff of its part? Only split instruments divide their notes. */
export function onStaff(instrument: InstrumentId, staff: number, pitch: number): boolean {
  const inst = INSTRUMENTS[instrument];
  if (!inst.split) return true;
  return staff === 0 ? pitch >= SPLIT_PITCH : pitch < SPLIT_PITCH;
}

/** A sensible written pitch to start typing on a staff. */
const VOICE_START: Partial<Record<InstrumentId, number>> = { soprano: 72, alto: 64, tenor: 57, bass: 48 };
export function staffMiddle(instrument: InstrumentId, staff: number): number {
  const voice = VOICE_START[instrument];
  if (voice !== undefined) return voice;
  const spec = INSTRUMENTS[instrument].staves[staff];
  if (isTab(spec)) return spec.tab[Math.floor(spec.tab.length / 2)] + INSTRUMENTS[instrument].transpose;
  return spec.clef === "treble" ? 71 : spec.clef === "alto" ? 60 : spec.clef === "percussion" ? 38 : 50;
}
