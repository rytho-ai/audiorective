/** Tuning helpers: map a scale step to the 12-TET MIDI pitch plus the cents (`detune`) that reach it. Pure; no DOM or AudioContext. */

/** A scale step as a note: the nearest 12-TET integer `pitch` and the `detune` in cents (-50..50) that lands on the step. */
export type TunedNote = Readonly<{
  /** MIDI note number, the nearest 12-TET semitone to the step. */
  pitch: number;
  /** Cents from `pitch` to the step, -50..50. */
  detune: number;
}>;
/** A tuning: `note(step)` gives the pitch and detune of any whole or fractional step of the scale. */
export type Tuning = Readonly<{
  /** The note for scale `step` (negative steps go below the base). Throws for a step outside MIDI 0-127. */
  note(step: number): TunedNote;
}>;

const TUNING_PREFIX = "Tuning";

function tuned(cents: number, step: number): TunedNote {
  // Round to a hundredth of a cent so a step on a semitone has a detune of exactly 0, not 1e-12.
  const pitch = Math.round(cents / 100);
  const detune = Math.round((cents - pitch * 100) * 100) / 100;
  if (!Number.isFinite(cents) || pitch < 0 || pitch > 127) throw new RangeError(`${TUNING_PREFIX} step ${step} is outside the MIDI range 0-127.`);
  return Object.freeze({ pitch, detune: detune === 0 ? 0 : detune });
}

function basePitch(owner: string, pitch: number | undefined): number {
  const value = pitch ?? 60;
  if (!Number.isFinite(value)) throw new RangeError(`${TUNING_PREFIX} ${owner} base pitch must be a finite MIDI note number.`);
  return value;
}

/**
 * An equal division of the octave: `edoTuning(19)` has 19 steps per octave. `base` is the step that plays at `pitch` (default step 0 at MIDI 60), so `note(base.step)` is `{ pitch: base.pitch, detune: 0 }`.
 * `note(step)` is exact to 0.01 cent.
 */
export function edoTuning(steps: number, options: Readonly<{ base?: Readonly<{ step: number; pitch: number }> }> = {}): Tuning {
  if (!Number.isFinite(steps) || steps <= 0) throw new RangeError(`${TUNING_PREFIX} edoTuning needs a positive number of steps per octave.`);
  const baseStep = options.base?.step ?? 0;
  if (!Number.isFinite(baseStep)) throw new RangeError(`${TUNING_PREFIX} edoTuning base step must be finite.`);
  const root = basePitch("edoTuning", options.base?.pitch);
  return Object.freeze({ note: (step: number) => tuned(root * 100 + ((step - baseStep) * 1200) / steps, step) });
}

/**
 * A scale from frequency ratios above the base: `ratios` are the degrees of one octave from the first (`[1, 9/8, 5/4, 4/3, 3/2, 5/3, 15/8]`), step 0 is the base, step `ratios.length` the octave above
 * and negative steps go below. `base.pitch` is the MIDI note of step 0 (default 60). `note(step)` is exact to 0.01 cent.
 */
export function ratioTuning(ratios: readonly number[], options: Readonly<{ base?: Readonly<{ pitch: number }> }> = {}): Tuning {
  if (!Array.isArray(ratios) || ratios.length === 0 || !ratios.every((r) => Number.isFinite(r) && r > 0 && r < 2))
    throw new RangeError(`${TUNING_PREFIX} ratioTuning needs a list of ratios from the unison up to (not including) the octave.`);
  if (ratios[0] !== 1) throw new RangeError(`${TUNING_PREFIX} ratioTuning needs the first ratio to be 1 (the base).`);
  const root = basePitch("ratioTuning", options.base?.pitch);
  const cents = ratios.map((ratio) => 1200 * Math.log2(ratio));
  return Object.freeze({
    note(step: number) {
      if (!Number.isInteger(step)) throw new RangeError(`${TUNING_PREFIX} ratioTuning steps are whole numbers.`);
      const octave = Math.floor(step / ratios.length);
      const degree = step - octave * ratios.length;
      return tuned(root * 100 + octave * 1200 + cents[degree]!, step);
    },
  });
}
