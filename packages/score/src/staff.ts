/** Where notes sit on an instrument's staves: pure placement rules. */
import { INSTRUMENTS, SPLIT_PITCH, isTab, type InstrumentId } from "./instruments";

/** Does this note belong on the given staff of its part? Only split instruments divide their notes. */
export function onStaff(instrument: InstrumentId, staff: number, pitch: number): boolean {
  const inst = INSTRUMENTS[instrument];
  if (!inst.split) return true;
  return staff === 0 ? pitch >= SPLIT_PITCH : pitch < SPLIT_PITCH;
}

/** The editing commands that depend on what the staff is: pitch and spelling, a guitar's techniques, and what a struck drum cannot take. */
export type StaffCommand = "accidental" | "respell" | "pitch" | "technique" | "lyric" | "staccato" | "tenuto" | "slur";
const KIT_REFUSES: ReadonlySet<string> = new Set<StaffCommand>([
  "accidental",
  "respell",
  "pitch",
  "technique",
  "lyric",
  "staccato",
  "tenuto",
  "slur",
]);
/**
 * Whether an editing command (or a mark id) applies to a staff of this instrument. A drum staff has no pitch (the arrows pick a piece), no
 * accidentals, no spelling, no lyrics, and refuses the guitar techniques; staccato would cut a ring short and a tenuto or a slur says
 * nothing about a struck drum. Accents, dynamics, hairpins and chord symbols work on drum hits. The techniques belong to the staves with a tab.
 */
export function commandApplies(instrument: InstrumentId, command: StaffCommand | (string & {})): boolean {
  const inst = INSTRUMENTS[instrument];
  if (command === "technique") return inst.staves.some(isTab);
  return !(inst.kit && KIT_REFUSES.has(command));
}

const VOICE_START: Partial<Record<InstrumentId, number>> = { soprano: 72, alto: 64, tenor: 57, bass: 48 };
/** A sensible written pitch to start typing on a staff of `instrument` (staff 0 is the first). */
export function staffMiddle(instrument: InstrumentId, staff: number): number {
  const voice = VOICE_START[instrument];
  if (voice !== undefined) return voice;
  const spec = INSTRUMENTS[instrument].staves[staff];
  if (isTab(spec)) return spec.tab[Math.floor(spec.tab.length / 2)] + INSTRUMENTS[instrument].transpose;
  return spec.clef === "treble" ? 71 : spec.clef === "alto" ? 60 : spec.clef === "percussion" ? 38 : 50;
}
