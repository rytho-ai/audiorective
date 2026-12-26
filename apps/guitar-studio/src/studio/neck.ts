/** Where the strings and frets of the studio guitar are, in the guitar group's own units (the polished face looks to +z). */
export const NUT_X = -10.25;
export const SCALE_LENGTH = 11.45;
export const BRIDGE_X = 1.2;
/** The height of the strings above the face. */
export const STRING_Z = 0.49;
/** Metres in one unit: the scale length is then 648 mm. */
export const UNIT = 0.0566;
export const fretX = (n: number) => NUT_X + SCALE_LENGTH * (1 - Math.pow(2, -n / 12));
/** String 0 is the low E, on top: the player is left handed. */
export const stringY = (s: number) => 3.795 - s * 0.151;
/** Just behind the fret, where a finger presses. */
export const behind = (fret: number) => fretX(fret) - 0.3 * (fretX(fret) - fretX(fret - 1));
