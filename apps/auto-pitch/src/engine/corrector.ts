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

/** One reading of the dry-input detector: the context time of the audio it describes (`LivePitchReading.time`) and its pitch. */
export interface TimedPitch {
  time: number;
  midi: number | null;
}

/**
 * How far behind "now" (ms) the correction reads the pitch, for a shifter that delays the audio by `latencyMs`: half of that delay minus 10 ms.
 * A reading is already `window / 2 + hop + hand-off` old when it arrives (25 to 35 ms) and a new shift lands on audio around the middle of the
 * shifter's block, so the loop extends the newest reading along its slope to that moment instead of acting on it as is.
 * Measured on vox.mp3 (instant, chromatic), median cents by lag: 40 ms block 0 ms 7.1, 8 to 12 ms 3.8 to 4.2, 20 ms 8.3, 30 ms 18;
 * 80 ms block 20 ms 3.2, 30 ms 2.5, 40 ms 6.7, 50 ms 12.6. Reading the newest reading as it is (no prediction, 30 to 35 ms old) gave 10.7 and 2.7.
 */
export const loopLagMs = (latencyMs: number): number => Math.max(0, latencyMs / 2 - 10);
/** Readings the slope is fitted to, and the most a prediction may move the reading (semitones). */
const SLOPE_READINGS = 6;
const MAX_LEAD_ST = 0.5;

/**
 * The pitch of the voice at context time `tq` (fractional MIDI, null = unvoiced). History is time-ordered. A reading is a step that holds until
 * the next one; when `tq` is past the newest reading the pitch is extended along the least-squares slope of the last few voiced readings.
 */
export function pitchAt(history: readonly TimedPitch[], tq: number): number | null {
  let i = history.length - 1;
  while (i > 0 && history[i]!.time > tq) i--;
  const at = history[i];
  if (!at || at.midi === null) return null;
  if (i < history.length - 1 || tq <= at.time) return at.midi;
  const pts: Array<{ x: number; y: number }> = [];
  for (let j = i; j >= 0 && pts.length < SLOPE_READINGS && history[j]!.midi !== null; j--)
    pts.push({ x: history[j]!.time - at.time, y: history[j]!.midi! });
  if (pts.length < 2) return at.midi;
  const mx = pts.reduce((a, q) => a + q.x, 0) / pts.length;
  const my = pts.reduce((a, q) => a + q.y, 0) / pts.length;
  let num = 0;
  let den = 0;
  for (const q of pts) {
    num += (q.x - mx) * (q.y - my);
    den += (q.x - mx) ** 2;
  }
  const lead = den > 0 ? (num / den) * (tq - at.time) : 0;
  return at.midi + Math.max(-MAX_LEAD_ST, Math.min(MAX_LEAD_ST, lead));
}
