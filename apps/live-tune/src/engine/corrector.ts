// The correction law (pure, no audio): from a detected pitch to the semitone shift the pitch shifter should apply.
import type { Scale } from "../shell/types";
import { nearestScaleNote } from "./pitch-math";

/** After this long without a voiced reading the shift relaxes back to 0 (a new phrase starts from the dry pitch). */
const RELAX_AFTER_SEC = 0.15;
const RELAX_TAU_SEC = 0.08;

/**
 * Glides the shift in semitones. `speedMs` is the time the correction takes to cover ~95 % of the gap to the scale note
 * (time constant = speedMs / 3); 0 means instant: the shift is the exact distance to the note on every reading.
 * The glide is on the shift, not on the note: a vibrato around a note still passes through at slow speeds.
 */
export class ShiftGlide {
  /** Semitones currently applied. */
  shift = 0;
  private unvoicedFor = 0;

  update(dtSec: number, detectedMidi: number | null, key: number, scale: Scale, speedMs: number): { shift: number; target: number | null } {
    if (detectedMidi === null) {
      this.unvoicedFor += dtSec;
      if (this.unvoicedFor > RELAX_AFTER_SEC) this.shift += (0 - this.shift) * (1 - Math.exp(-dtSec / RELAX_TAU_SEC));
      return { shift: this.shift, target: null };
    }
    this.unvoicedFor = 0;
    const note = nearestScaleNote(detectedMidi, key, scale);
    const want = note - detectedMidi;
    if (speedMs <= 0) this.shift = want;
    else this.shift += (want - this.shift) * (1 - Math.exp(-dtSec / (speedMs / 3000)));
    return { shift: this.shift, target: note };
  }
}
