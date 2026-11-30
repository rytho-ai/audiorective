// Copied from the "Tune notes outside twelve-tone equal temperament" recipe in docs/midi.md. Keep the two in step: the tests below are what tell that the recipe code is right.
export type TunedNote = { pitch: number; detune: number };

/** The nearest semitone and the remaining cents of a pitch given in cents above MIDI 0. */
export function centsToNote(cents: number): TunedNote {
  // Round to a hundredth of a cent so a step on a semitone has a detune of exactly 0, not 1e-12.
  const pitch = Math.round(cents / 100);
  const detune = Math.round((cents - pitch * 100) * 100) / 100;
  if (!Number.isFinite(cents) || pitch < 0 || pitch > 127) throw new RangeError(`Step is outside the MIDI range 0-127: ${cents} cents.`);
  return { pitch, detune: detune === 0 ? 0 : detune };
}

/** Step `step` of an equal division of the octave into `steps`, with `base.step` at MIDI `base.pitch`. */
export function edoNote(steps: number, step: number, base = { step: 0, pitch: 60 }): TunedNote {
  return centsToNote(base.pitch * 100 + ((step - base.step) * 1200) / steps);
}

/** Degree `step` of a just-intonation scale: `ratios` are the degrees of one octave from the unison (`[1, 9 / 8, 5 / 4, …]`), step 0 sits at `basePitch`, step `ratios.length` is the octave above. */
export function justNote(ratios: readonly number[], step: number, basePitch = 60): TunedNote {
  const octave = Math.floor(step / ratios.length);
  const degree = step - octave * ratios.length;
  return centsToNote(basePitch * 100 + octave * 1200 + 1200 * Math.log2(ratios[degree]!));
}
